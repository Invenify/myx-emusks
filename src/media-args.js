// Arguments média acceptés depuis MyX.
//
// emusks attend un Buffer / Uint8Array / chemin de fichier pour
// `media.create`. Le worker et Laravel ne partagent pas de système de
// fichiers : MyX envoie donc `{ base64, mediaType, type, alt_text }`
// en JSON. Cette fonction le convertit en Buffer + options avant
// d'appeler emusks. Les autres appels sont inchangés.

export function decodeMediaArgs(domain, method, args) {
  const copy = Array.isArray(args) ? [...args] : [];

  if (domain !== "media" || method !== "create") return copy;

  const source = copy[0];

  if (
    !source ||
    typeof source !== "object" ||
    Array.isArray(source) ||
    typeof source.base64 !== "string"
  ) {
    return copy;
  }

  const { base64, mediaType, type, alt_text, ...rest } = source;
  const opts = { ...(copy[1] && typeof copy[1] === "object" ? copy[1] : {}), ...rest };

  if (mediaType) opts.mediaType = mediaType;
  if (type) opts.type = type;
  if (alt_text) opts.alt_text = alt_text;

  copy[0] = Buffer.from(base64, "base64");
  copy[1] = opts;

  return copy;
}
