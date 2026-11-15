// Cle de pool/session derivee du auth_token et de l'identite client.
//
// Module separe pour que `sessions.js` et `identity.js` partagent la
// meme cle sans import circulaire. La cle ne contient jamais le token :
// c'est un SHA-256 tronque, utilise pour nommer la session, le proxy
// sticky et l'identite XChat en memoire.

import { createHash } from "node:crypto";
import config from "./config.js";

export function keyFor(authToken, client = config.emusksClient) {
  // Le client fait partie de la cle : deux identites differentes pour
  // le meme auth_token ne doivent jamais partager une session.
  return createHash("sha256").update(`${authToken}\u0000${client}`).digest("hex").slice(0, 16);
}
