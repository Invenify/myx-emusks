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
  //    Ex. : http://res-fr-sid-{account}:op-xxxxxx@proxy.op.wtf:58996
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
