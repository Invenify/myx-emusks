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

  // Proxys residientiels sticky : une URL par ligne ou separees par des virgules.
  // Assignation deterministe (hash du auth_token) -> un compte X sort toujours
  // par la meme IP.
  proxies: (process.env.WORKER_PROXIES || "")
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean),

  // Identite client emusks (web par defaut).
  emusksClient: process.env.WORKER_EMUSKS_CLIENT || "web",
};

export function assertConfig() {
  if (config.nodeEnv === "production") required("WORKER_TOKEN");
  if (!config.workerToken) {
    throw new Error("WORKER_TOKEN manquant : le worker refuse de demarrer sans token.");
  }
}

export default config;
