import getCycleTLS from "./cycletls.js";
import v1_1Api from "./static/v1.1.js";

// --- UTILITAIRE : Extraire les headers de rate limit ---
function extractRateLimitHeaders(headers) {
  // CycleTLS retourne les headers en lowercase
  const h = headers || {};

  const limit = parseInt(h['x-rate-limit-limit'] || h['x-app-limit-limit'] || '0', 10);
  const remaining = parseInt(h['x-rate-limit-remaining'] || h['x-app-limit-remaining'] || '0', 10);
  const reset = parseInt(h['x-rate-limit-reset'] || '0', 10);
  const retryAfter = parseInt(h['retry-after'] || '0', 10);

  return {
    limit,
    remaining,
    reset,
    retryAfter,
    hasLimits: limit > 0 || remaining > 0 || reset > 0,
  };
}

export default async function v1_1(queryName, { params, body, headers } = {}) {
  let entry = v1_1Api[queryName];
  if (!entry) {
    throw new Error(`v1.1 endpoint ${queryName} not found`);
  }

  const [method, baseUrl] = entry;

  let finalUrl = baseUrl;

  // Query string pour GET
  if (params && Object.keys(params).length) {
    const searchParams = new URLSearchParams(params);
    const separator = baseUrl.includes("?") ? "&" : "?";
    finalUrl = `${baseUrl}${separator}${searchParams.toString()}`;
  }

  const url = new URL(finalUrl);
  const pathname = url.pathname;

  // --- Gestion du Content-Type et du body ---
  let contentType = "application/json";
  let finalBody = body;

  // Pour POST/PUT/PATCH : encoder en form-urlencoded comme Twitter l'attend
  if (["POST", "PUT", "PATCH"].includes(method.toUpperCase())) {
    const mergedBody = params && body
        ? { ...params, ...body }
        : (params || body);

    if (mergedBody && typeof mergedBody === "object" && !(mergedBody instanceof URLSearchParams)) {
      finalBody = new URLSearchParams(mergedBody).toString();
      contentType = "application/x-www-form-urlencoded";
    }
  }

  const requestHeaders = {
    accept: "*/*",
    "accept-language": "en-US,en;q=0.9",
    authorization: `Bearer ${this.auth.client.bearer}`,
    "content-type": contentType,
    "x-csrf-token": this.auth.csrfToken,
    "x-twitter-active-user": "yes",
    "x-twitter-auth-type": "OAuth2Session",
    "x-twitter-client-language": "en",
    "x-client-transaction-id": await this.auth.generateTransactionId(
        method.toUpperCase(),
        pathname,
    ),
    priority: "u=1, i",
    "sec-ch-ua": '"Not(A:Brand";v="8", "Chromium";v="144"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"macOS"',
    "sec-fetch-dest": "empty",
    "sec-fetch-mode": "cors",
    "sec-fetch-site": "same-origin",
    "sec-gpc": "1",
    cookie:
        this.auth.client.headers.cookie + (this.elevatedCookies ? `; ${this.elevatedCookies}` : ""),
    ...headers,
  };

  const cycleTLS = await getCycleTLS();

  const response = await cycleTLS(
      finalUrl,
      {
        headers: requestHeaders,
        userAgent: this.auth.client.fingerprints.userAgent,
        ja3: this.auth.client.fingerprints.ja3,
        ja4r: this.auth.client.fingerprints.ja4r,
        body: finalBody,
        proxy: this.proxy || undefined,
        referrer: "https://x.com/",
      },
      method,
  );

  // 🔑 EXTRAIRE LES RATE LIMITS
  const rateLimits = extractRateLimitHeaders(response.headers);

  // Retourner un objet enrichi compatible Laravel
  return {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
    body: response.body,
    json: async () => {
      try {
        return JSON.parse(response.body);
      } catch {
        return { raw: response.body };
      }
    },
    rate_limit: rateLimits,
    endpoint: queryName,
    timestamp: new Date().toISOString(),
  };
}