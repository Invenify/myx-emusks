import getCycleTLS from "./cycletls.js";
import v1_1Api from "./static/v1.1.js";

export default async function v1_1(queryName, { params, body, headers } = {}) {
  let entry = v1_1Api[queryName];
  if (!entry) {
    throw new Error(`v1.1 endpoint ${queryName} not found`);
  }

  const [method, baseUrl] = entry;

  let finalUrl = baseUrl;

  // --- Query string pour GET (inchangé) ---
  if (params && Object.keys(params).length) {
    const searchParams = new URLSearchParams(params);
    const separator = baseUrl.includes("?") ? "&" : "?";
    finalUrl = `${baseUrl}${separator}${searchParams.toString()}`;
  }

  const url = new URL(finalUrl);
  const pathname = url.pathname;

  // --- 🔧 CORRECTION : Gestion du Content-Type et du body ---
  let contentType = "application/json";
  let finalBody = body;

  // Pour POST/PUT/PATCH : encoder en form-urlencoded comme Twitter l'attend
  if (["POST", "PUT", "PATCH"].includes(method.toUpperCase())) {
    // Merge params + body si les deux sont fournis (comme array_merge en PHP)
    const mergedBody = params && body
        ? { ...params, ...body }
        : (params || body);

    if (mergedBody && typeof mergedBody === "object" && !(mergedBody instanceof URLSearchParams)) {
      // 🔑 Encoder en form-urlencoded (équivalent de http_build_query en PHP)
      finalBody = new URLSearchParams(mergedBody).toString();
      contentType = "application/x-www-form-urlencoded";
    }
    // Si body est déjà une string, on le garde tel quel
  }
  // --- Fin correction ---

  const requestHeaders = {
    accept: "*/*",
    "accept-language": "en-US,en;q=0.9",
    authorization: `Bearer ${this.auth.client.bearer}`,
    "content-type": contentType,  // 🔧 Dynamique au lieu de hardcoded JSON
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

  return await cycleTLS(
      finalUrl,
      {
        headers: requestHeaders,
        userAgent: this.auth.client.fingerprints.userAgent,
        ja3: this.auth.client.fingerprints.ja3,
        ja4r: this.auth.client.fingerprints.ja4r,
        body: finalBody,  // 🔧 Body correctement encodé
        proxy: this.proxy || undefined,
        referrer: "https://x.com/",
      },
      method,
  );
}