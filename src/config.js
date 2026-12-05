// Configuration du worker : tout vient de variables d'environnement.
// Un seul role pour WORKER_TOKEN : authentification Bearer de Laravel vers le worker.
// Les proxys sont TOUJOURS fournis ici (cote worker), jamais depuis Laravel.

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`variable d'environnement manquante : ${name}`);
  }
  return value;
}

const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || "development",

  // Token d'acces obligatoire (Bearer). Aucune valeur par defaut en production.
  workerToken: process.env.WORKER_TOKEN || null,

  // Pool de sessions X reutilisables.
  sessionMax: Number(process.env.WORKER_SESSION_MAX || 50),
  sessionIdleMinutes: Number(process.env.WORKER_SESSION_IDLE_MINUTES || 30),
  sessionTtlMinutes: Number(process.env.WORKER_SESSION_TTL_MINUTES || 180),

  // Proxys residientiels sticky, au choix :
  //
  // 1) WORKER_PROXY_TEMPLATE (recommande, format op.wtf) : gabarit avec le
  //    marqueur {account}, remplace par le label du compte X (champ
  //    optionnel "account" de /v1/call) ou par une cle derivee du token.
  //    Ex. : http://ultra-fr-sid-{account}-ttl-24h:op-xxxxxx@proxy.op.wtf:58996
  //    Le template a priorite sur la liste.
  //
  // 2) WORKER_PROXIES : liste d'URL completes (une par ligne/virgule),
  //    assignation par « moins charge », figee par compte.
  proxyTemplate: process.env.WORKER_PROXY_TEMPLATE || null,
  proxies: (process.env.WORKER_PROXIES || "")
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean),

  // Identite client emusks (web par defaut).
  emusksClient: process.env.WORKER_EMUSKS_CLIENT || "web",

  // Version d'emusks installee au demarrage par docker-entrypoint.sh.
  // Vide = version figee au build ; "latest" = derniere publiee.
  emusksVersion: process.env.EMUSKS_VERSION || "",
  // Verif live du registry (minutes) : activee seulement si EMUSKS_VERSION=latest.
  emusksUpdateCheckMinutes: Number.parseInt(process.env.EMUSKS_UPDATE_CHECK_MINUTES || "0", 10) || 0,

  // XChat (chiffrement de bout en bout) : l'endpoint dedie
  // /v1/xchat/identity peut creer/restaurer une identite. Desactivable
  // (WORKER_XCHAT_ENABLED=0) pour un worker strictement DM legacy.
  xchatEnabled: process.env.WORKER_XCHAT_ENABLED !== "0",

  // Decouverte anonyme : jetons invites (guest tokens) x.com.
  // Chaque jeton a son propre quota et est lie a l'IP qui l'a active :
  // un pool sur Tor (un circuit par jeton) repartit la charge.
  guestEnabled: process.env.WORKER_GUEST_ENABLED !== "0",
  guestPoolSize: Math.min(50, Math.max(0, Number.parseInt(process.env.WORKER_GUEST_POOL_SIZE || "4", 10) || 0)),
  // "1" => socks5h://127.0.0.1:9050 ; une URL socks5h/http est acceptee.
  guestTor: process.env.WORKER_GUEST_TOR || "",
  guestProxy: process.env.WORKER_GUEST_PROXY || "",
  guestTokens: (() => {
    const raw = (process.env.WORKER_GUEST_TOKENS || "").trim();
    if (!raw) return [];
    try {
      const parsed = raw.startsWith("[") ? JSON.parse(raw) : raw.split(",").map((value) => value.trim()).filter(Boolean);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  })(),

  // Clients autorises pour le champ optionnel "client" de /v1/call.
  // Permet de donner une identite mobile a certains comptes sans
  // changer le defaut global. "android"/"iphone" sont des identites
  // d'APP : a n'utiliser que si le compte est vraiment mobile.
  allowedClients: (process.env.WORKER_ALLOWED_CLIENTS || "web,android,iphone,ipad,mac,tweetdeck")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
};

export function assertConfig() {
  if (config.nodeEnv === "production") required("WORKER_TOKEN");
  if (!config.workerToken) {
    throw new Error("WORKER_TOKEN manquant : le worker refuse de demarrer sans token.");
  }
}

export default config;
