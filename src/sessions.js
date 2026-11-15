// Pool de sessions emusks reutilisables, une par auth_token X.
// - Assignation de proxy STICKY : sha256(auth_token) % proxies.length, decide
//   uniquement par le worker (env WORKER_PROXIES), jamais par la requete.
// - Chaque session serialise ses appels (mutex simple) pour que la meta
//   onResponse captee corresponde sans ambiguite a l'appel en cours.
// - Les auth_token ne sortent jamais des logs : on n'affiche que key().

import Emusks from "emusks";
import config from "./config.js";
import { keyFor } from "./keys.js";
import * as identityStore from "./identity.js";

export { keyFor };

const sessions = new Map(); // key -> entry
const assignments = new Map(); // key -> index proxy, figee pour toujours

// Proxy sticky et deterministe : chaque compte X garde pour toujours la meme
// adresse. Deux modes (voir config.js) :
// - WORKER_PROXY_TEMPLATE : l'URL est construite avec {account} = label du
//   compte fourni par Laravel (champ non sensible "account") ou cle derivee
//   du token. Format op.wtf : une sticky session par username.
// - WORKER_PROXIES : liste fixe, assignation par « moins charge », memorisee
//   meme apres expiration de session.
export function proxyFor(authToken, account) {
  if (config.proxyTemplate) {
    const label = account || `myx-${keyFor(authToken).slice(0, 8)}`;
    return config.proxyTemplate.replaceAll("{account}", label);
  }
  if (config.proxies.length === 0) return undefined;
  const key = keyFor(authToken);
  const assigned = assignments.get(key);
  if (assigned != null) return config.proxies[assigned];
  const counts = new Array(config.proxies.length).fill(0);
  for (const index of assignments.values()) counts[index] += 1;
  let best = 0;
  for (let i = 1; i < counts.length; i += 1) {
    if (counts[i] < counts[best]) best = i;
  }
  assignments.set(key, best);
  return config.proxies[best];
}

// Injecteur de dependances pour les tests : un faux Emusks evite tout acces
// reseau lors des tests du pool.
export let sessionFactory = () => new Emusks();
export function setSessionFactory(fn) {
  sessionFactory = fn;
}

function now() {
  return Date.now();
}

function expired(entry) {
  const age = now() - entry.createdAt;
  const idle = now() - entry.lastUsed;
  return age > config.sessionTtlMinutes * 60_000 || idle > config.sessionIdleMinutes * 60_000;
}

function evictIfFull() {
  if (sessions.size < config.sessionMax) return;
  let oldest = null;
  for (const entry of sessions.values()) {
    if (entry.creating) continue;
    if (!oldest || entry.lastUsed < oldest.lastUsed) oldest = entry;
  }
  if (oldest) sessions.delete(oldest.key);
}

function sweep() {
  for (const [key, entry] of sessions) {
    if (entry.creating) continue;
    if (expired(entry)) sessions.delete(key);
  }
}

function classifySessionFailure(err, status) {
  const message = String(err?.message ?? "").toLowerCase();
  if (/invalid auth token/.test(message)) return "token";
  if (/failed to log in/.test(message)) return "session";
  if (
    [0, 407, 408, 502, 503, 504].includes(status) ||
    /proxy|curl error|tunnel|network|timeout|timed out|econn|socket|not connected|not open/.test(message)
  ) return "proxy";
  if (status === 429) return "rate_limit";
  if (/suspend|locked/.test(message)) return "account";
  if (/challenge|captcha|arkos/.test(message)) return "challenge";
  if (status === 401 || status === 403) return "session";
  if (status >= 500) return "worker";
  if (/auth|login|session|authenticate/.test(message)) return "session";
  return "unknown";
}

async function createSession(authToken, account, clientName) {
  const identity = clientName || config.emusksClient;
  const key = keyFor(authToken, identity);
  const proxy = proxyFor(authToken, account);
  const client = sessionFactory();
  try {
    await client.login({ auth_token: authToken, client: identity, proxy });
  } catch (err) {
    const bootstrap = /session bootstrap failed\s*:\s*(\d+)/i.exec(String(err?.message ?? ""));
    if (bootstrap) err.status = Number(bootstrap[1]);
    err.stage = "session_bootstrap";
    err.kind = classifySessionFailure(err, Number(err?.status ?? 0));
    err.status = err.status ?? 502;
    err.message = `login session X echoue (${key}) : ${String(err.message).slice(0, 200)}`;
    throw err;
  }

  // Identite XChat deja connue du worker (meme processus) : on la
  // recharge pour que les methodes xchat.* fonctionnent des la premiere
  // requete. Apres un redemarrage, Laravel fournit le PIN et le worker
  // passe par `xchat.recover`. Un echec ici ne tue pas la session :
  // les DM legacy et le reste du compte restent utilisables.
  const storedIdentity = identityStore.peek(authToken, identity);
  if (storedIdentity && client?.xchat?.loadIdentity) {
    try {
      await client.xchat.loadIdentity(storedIdentity);
    } catch {
      // identite illisible (mise a jour emusks) : recover au prochain appel
    }
  }

  return {
    key,
    proxy,
    clientName: identity,
    client,
    createdAt: now(),
    lastUsed: now(),
    tail: Promise.resolve(), // mutex par session
  };
}

export async function acquire(authToken, account, clientName) {
  sweep();
  const key = keyFor(authToken, clientName);
  const existing = sessions.get(key);
  if (existing && !expired(existing)) {
    existing.lastUsed = now();
    return existing;
  }
  sessions.delete(key);
  evictIfFull();
  const entry = { key, creating: true };
  sessions.set(key, entry);
  try {
    const created = await createSession(authToken, account, clientName);
    Object.assign(entry, created, { creating: false });
    entry.tail = Promise.resolve();
    return entry;
  } catch (err) {
    sessions.delete(key);
    throw err;
  }
}

// Execute fn en exclusion mutuelle sur une session deja acquise et
// capture la derniere meta onResponse declenchee par cet appel precis.
export async function run(entry, fn) {
  const task = entry.tail.then(async () => {
    let meta = null;
    entry.client.onResponse = (info) => {
      meta = { status: info?.status, headers: info?.headers ?? {} };
    };
    entry.lastUsed = now();
    try {
      const result = await fn(entry.client);
      return { result, meta };
    } catch (err) {
      if (meta) err.meta = meta;
      throw err;
    } finally {
      entry.client.onResponse = null;
    }
  });
  entry.tail = task.catch(() => {});
  return task;
}

export async function withSession(authToken, fn, account, clientName) {
  const entry = await acquire(authToken, account, clientName);
  return run(entry, fn);
}

export async function drop(authToken, clientName) {
  const key = keyFor(authToken, clientName);
  const entry = sessions.get(key);
  sessions.delete(key);
  return entry != null;
}

export function dropAll() {
  sessions.clear();
}

// Etiquette sure pour l'URL d'un proxy : on expose la session sticky
// (username) et la passerelle, JAMAIS le mot de passe op.wtf.
export function proxyLabel(proxyUrl) {
  if (proxyUrl == null) return null;
  try {
    const u = new URL(proxyUrl);
    return `${u.username || "(anon)"}@${u.host}`;
  } catch {
    return "(invalide)";
  }
}

// Mode de proxy actif : "template" (recommande op.wtf), "list" ou "none".
// Expose SANS secret : le compte de proxys listes ou la presence du gabarit.
export function proxyMode() {
  if (config.proxyTemplate) return "template";
  if (config.proxies.length > 0) return "list";
  return "none";
}

export function stats() {
  return {
    active: sessions.size,
    max: config.sessionMax,
    proxy_mode: proxyMode(),
    proxies: config.proxies.length,
    sessions: [...sessions.values()].map((e) => ({
      key: e.key,
      proxy: proxyLabel(e.proxy),
      age_minutes: Math.round((now() - e.createdAt) / 60_000),
      idle_minutes: Math.round((now() - e.lastUsed) / 60_000),
    })),
  };
}

export { Emusks };
