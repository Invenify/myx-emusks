// Identites XChat (chiffrement de bout en bout) gardees en memoire par
// session de compte.
//
// Pourquoi ce module :
// - `xchat.message` exige deux keypairs P-256 charges dans le client
//   emusks. Sans identite, seuls les DM legacy fonctionnent ;
// - les cles privees ne doivent JAMAIS sortir du worker (ni vers
//   Laravel, ni dans un log, ni dans une reponse HTTP) ;
// - les sessions du pool sont en memoire : un redemarrage du worker
//   perd les cles. Laravel conserve donc seulement le PIN et le worker
//   restaure l'identite avec `xchat.recover(pin)` (sauvegarde Juicebox,
//   comme l'app officielle).
//
// Le PIN n'est jamais journalise et n'est jamais renvoye.

import { keyFor } from "./keys.js";

const identities = new Map(); // key -> identite emusks (avec cles privees)

function identityKey(authToken, clientName) {
  return keyFor(authToken, clientName);
}

function identityError(message, code = "XCHAT_IDENTITY_ERROR", status = 409) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  return err;
}

export function peek(authToken, clientName) {
  return identities.get(identityKey(authToken, clientName)) || null;
}

export function hasIdentity(authToken, clientName) {
  return identities.has(identityKey(authToken, clientName));
}

export function forget(authToken, clientName) {
  return identities.delete(identityKey(authToken, clientName));
}

export function dropAll() {
  identities.clear();
}

/**
 * Metadonnees publiques uniquement : aucune cle privee, aucun PIN.
 */
export function describe(identity) {
  if (!identity) return { present: false };
  return {
    present: true,
    userId: String(identity.userId ?? ""),
    version: String(identity.version ?? ""),
    registrationMethod: identity.registrationMethod ?? null,
    pinBacked: identity.pinBacked === true,
  };
}

async function load(client, identity) {
  if (!client?.xchat?.loadIdentity) {
    throw identityError("client emusks sans support XChat", "XCHAT_UNSUPPORTED", 501);
  }
  await client.xchat.loadIdentity(identity);
}

/**
 * Garantit qu'une identite est chargee dans le client.
 *
 * modes :
 * - `ensure`  : charge l'identite memorisee, sinon tente `recover(pin)` ;
 * - `create`  : cree une identite si absente (PIN obligatoire) ;
 * - `recover` : force la restauration depuis le PIN (cold start).
 *
 * @returns {Promise<{identity: object, created: boolean, recovered: boolean}>}
 */
export async function ensure(client, { authToken, clientName, mode = "ensure", pin } = {}) {
  const key = identityKey(authToken, clientName);
  const existing = identities.get(key) || null;
  const normalizedMode = String(mode || "ensure");

  if (!["ensure", "create", "recover"].includes(normalizedMode)) {
    throw identityError("mode invalide (ensure, create, recover)", "XCHAT_MODE_INVALID", 400);
  }

  if (normalizedMode === "create") {
    if (existing) {
      await load(client, existing);
      return { identity: existing, created: false, recovered: false };
    }
    if (!pin) {
      throw identityError("PIN requis pour creer une identite XChat.", "XCHAT_PIN_REQUIRED", 400);
    }
    const created = await client.xchat.createIdentity({ pin: String(pin) });
    if (!created || !created.identityPrivateJwk) {
      throw identityError(
        "creation d'identite XChat incomplete (aucune cle privee rendue)",
        "XCHAT_CREATE_INCOMPLETE",
        502,
      );
    }
    identities.set(key, created);
    return { identity: created, created: true, recovered: false };
  }

  if (normalizedMode === "recover") {
    if (!pin) {
      throw identityError("PIN requis pour restaurer l'identite XChat.", "XCHAT_PIN_REQUIRED", 400);
    }
    const recovered = await client.xchat.recover(String(pin));
    const identity = recovered?.identity;
    if (!identity || !identity.identityPrivateJwk) {
      throw identityError(
        "restauration d'identite XChat impossible (PIN invalide ou sauvegarde absente)",
        "XCHAT_RECOVER_FAILED",
        409,
      );
    }
    identities.set(key, identity);
    return { identity, created: false, recovered: true };
  }

  // ensure
  if (existing) {
    await load(client, existing);
    return { identity: existing, created: false, recovered: false };
  }

  if (pin) {
    const recovered = await client.xchat.recover(String(pin));
    const identity = recovered?.identity;
    if (!identity || !identity.identityPrivateJwk) {
      throw identityError(
        "restauration d'identite XChat impossible (PIN invalide ou sauvegarde absente)",
        "XCHAT_RECOVER_FAILED",
        409,
      );
    }
    identities.set(key, identity);
    return { identity, created: false, recovered: true };
  }

  throw identityError(
    "aucune identite XChat en memoire : fournir le PIN pour la restaurer",
    "XCHAT_IDENTITY_MISSING",
    409,
  );
}
