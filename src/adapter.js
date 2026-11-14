// Couche d'adaptation : normalise toute reponse emusks (succes ou erreur) en
// un objet unique { success, endpoint, status, rate_limit, data|error, flags,
// timestamp }. Emusks 2.3.20 renvoie soit un JSON deja parse (helpers graphql),
// soit une enveloppe { status, headers, json(), text() } (helpers v1.1), soit
// leve une Error augmente de { status, errors, rateLimit, body }. Les en-tetes
// x-rate-limit-* sont captes via le hook onResponse et restitues que la
// requete ait reussi OU echoue (exigence du plan, section 3).

const CAPTCHA_PATTERN = /captcha|arkose|funcaptcha|challenge/i;

function pickHeader(headers, name) {
  if (!headers || typeof headers !== "object") return undefined;
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (String(key).toLowerCase() === lower) {
      return Array.isArray(value) ? String(value[0]) : String(value);
    }
  }
  return undefined;
}

export function rateLimitFromHeaders(headers) {
  const num = (value) => {
    if (value == null) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  };
  const limit = pickHeader(headers, "x-rate-limit-limit");
  const remaining = pickHeader(headers, "x-rate-limit-remaining");
  const reset = pickHeader(headers, "x-rate-limit-reset");
  if (limit == null && remaining == null && reset == null) return null;
  return {
    limit: num(limit),
    remaining: num(remaining),
    reset: num(reset),
  };
}

function envelopeLike(result) {
  return (
    result &&
    typeof result === "object" &&
    typeof result.json === "function" &&
    typeof result.status === "number"
  );
}

async function dataFrom(result) {
  if (envelopeLike(result)) {
    const json = await result.json().catch(() => null);
    return json !== null ? json : await result.text().catch(() => null);
  }
  if (result && typeof result.json === "function") {
    return await result.json().catch(() => null);
  }
  return result === undefined ? null : result;
}

function looksLikeChallenge(status, err, data) {
  if (status === 403 || status === 428) {
    const messages = [];
    if (err?.message) messages.push(String(err.message));
    if (Array.isArray(err?.errors)) {
      for (const e of err.errors) {
        if (e?.message) messages.push(String(e.message));
      }
    }
    if (data && typeof data === "object") {
      if (Array.isArray(data.errors)) {
        for (const e of data.errors) {
          if (e?.message) messages.push(String(e.message));
        }
      }
    }
    return messages.some((m) => CAPTCHA_PATTERN.test(m));
  }
  return false;
}

// Equivalent json() de l'ancienne enveloppe v1, expose pour rester conforme
// au contrat {status, headers, data, json(), rate_limit, endpoint, timestamp}.
export function normalizeSuccess({ endpoint, result, meta }) {
  const headers = envelopeLike(result) ? result.headers ?? {} : meta?.headers ?? {};
  const status = envelopeLike(result) ? result.status : meta?.status ?? 200;
  const rateLimit =
    rateLimitFromHeaders(headers) ??
    meta?.rateLimit ??
    null;
  return {
    success: true,
    endpoint,
    status,
    headers: sanitizeHeaders(headers),
    rate_limit: rateLimit,
    data: null, // remplit de maniere asynchrone par buildSuccess()
    timestamp: new Date().toISOString(),
  };
}

function sanitizeHeaders(headers) {
  if (!headers || typeof headers !== "object") return {};
  const out = {};
  const keep = ["x-rate-limit-limit", "x-rate-limit-remaining", "x-rate-limit-reset", "content-type"];
  for (const [key, value] of Object.entries(headers)) {
    if (keep.includes(String(key).toLowerCase())) {
      out[key] = Array.isArray(value) ? value[0] : value;
    }
  }
  return out;
}

export async function buildSuccess({ endpoint, result, meta }) {
  const envelope = normalizeSuccess({ endpoint, result, meta });
  const data = await dataFrom(result);
  const challenge = looksLikeChallenge(envelope.status, null, data);
  return {
    ...envelope,
    data: data === undefined ? null : data,
    flags: {
      challenge,
      rate_limited: envelope.status === 429,
    },
  };
}

export function buildError({ endpoint, err, meta }) {
  const headers = meta?.headers ?? {};
  const status = err?.status ?? meta?.status ?? null;
  const rateLimit =
    err?.rateLimit && err.rateLimit.limit != null
      ? err.rateLimit
      : rateLimitFromHeaders(headers);
  const message = String(err?.message || "erreur emusks inconnue");
  const challenge = looksLikeChallenge(status, err, null);
  return {
    success: false,
    endpoint,
    status,
    headers: sanitizeHeaders(headers),
    rate_limit: rateLimit,
    error: {
      message: message.slice(0, 500),
      ...(Array.isArray(err?.errors) && err.errors.length ? { errors: err.errors } : {}),
      ...(err?.code != null ? { code: err.code } : {}),
      ...(err?.kind != null ? { kind: err.kind } : {}),
      ...(err?.stage != null ? { stage: err.stage } : {}),
    },
    flags: {
      // Le plan exige un flag x_captcha_challenge (gel automatique cote Laravel).
      challenge: challenge || err?.x_captcha_challenge === true || err?.flag === "x_captcha_challenge",
      rate_limited: status === 429 || rateLimit?.remaining === 0,
      session: err?.stage === "session_bootstrap",
    },
    timestamp: new Date().toISOString(),
  };
}

// En-tetes x-rate-limit-* propages sur la reponse HTTP du worker, succes
// comme erreur, pour que Laravel chronometre ses fenetres sans parse de corps.
export function rateLimitHttpHeaders(payload) {
  const headers = {};
  const rl = payload?.rate_limit;
  if (rl) {
    if (rl.limit != null) headers["x-rate-limit-limit"] = String(rl.limit);
    if (rl.remaining != null) headers["x-rate-limit-remaining"] = String(rl.remaining);
    if (rl.reset != null) headers["x-rate-limit-reset"] = String(rl.reset);
  }
  if (payload?.flags?.challenge) headers["x-captcha-challenge"] = "1";
  return headers;
}
