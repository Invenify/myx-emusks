// Verification de mise a jour d'emusks (mode EMUSKS_VERSION=latest).
// Aucun acces X : interroge uniquement le registry npm. Une version plus
// recente confirmee -> exit 42 ; docker (restart: unless-stopped) relance le
// conteneur et l'entrypoint reinstalle `latest`. Toute erreur reseau est un
// simple warn (pas de sortie, pas de boucle).

import { installedVersion } from "./server.js";

const REGISTRY_URL = "https://registry.npmjs.org/emusks/latest";

function segments(version) {
  return String(version).trim().replace(/^v/, "").split(".");
}

function isComparable(version) {
  return /^v?\d+(\.\d+)*$/.test(String(version).trim());
}

/** Compare deux versions numeriques segment par segment. */
export function compareSemver(a, b) {
  const pa = segments(a);
  const pb = segments(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const na = Number.parseInt(pa[i] ?? "0", 10);
    const nb = Number.parseInt(pb[i] ?? "0", 10);
    if (!Number.isFinite(na) || !Number.isFinite(nb)) return NaN;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

/** true si `latest` est strictement plus recente que `installed`. */
export function needsUpdate(latest, installed) {
  if (!isComparable(latest) || !isComparable(installed)) return false;
  return compareSemver(latest, installed) > 0;
}

async function fetchLatestFromRegistry() {
  const response = await fetch(REGISTRY_URL, {
    headers: { accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`registry npm HTTP ${response.status}`);
  }
  const body = await response.json();
  const version = body?.version;
  if (!isComparable(version)) {
    throw new Error("version emusks illisible dans le registry");
  }
  return String(version);
}

/**
 * Demarre la verif periodique. Le timer est `unref()` pour ne pas maintenir le
 * process en vie a lui seul.
 */
export function startUpdateCheck({
  intervalMinutes,
  fetchLatest = fetchLatestFromRegistry,
  installed = () => installedVersion("emusks"),
} = {}) {
  const minutes = Number(intervalMinutes);
  if (!Number.isFinite(minutes) || minutes <= 0) {
    throw new Error("intervalMinutes doit etre > 0");
  }

  const timer = setInterval(async () => {
    try {
      const latest = await fetchLatest();
      const current = installed();
      if (needsUpdate(latest, current)) {
        console.error(
          `[myx-emusks] emusks ${latest} disponible (installe ${current}) : redemarrage pour mise a jour`,
        );
        process.exit(42);
      }
    } catch (err) {
      console.warn(`[myx-emusks] verification de mise a jour emusks impossible : ${err?.message || err}`);
    }
  }, minutes * 60_000);

  timer.unref();
  return timer;
}
