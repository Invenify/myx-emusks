# myx-emusks — worker X (Phase 1 MyX)

Access point HTTP unique entre Laravel (MyX) et X, via **emusks 2.3.20 épinglé**
(paquet npm officiel, aucune copie locale, aucune modification).

- **emusks `2.3.20` exact** (`package-lock.json` vérifie via sha512 :
  `sha512-2ZWGvBR2FpRm2+JErIqLTQV8i1FVGPR/NdA6A9RdrLA9nZoPHUm/cydqzz+oUZdKc/rn5KXFO8WLHRVvXjgOwg==`).
- **Pool de sessions** réutilisables par `auth_token` (LRU + TTL/idle). Depuis **v2.0.8**, la clé inclut aussi l'identité client (voir `client`).
- **Identité client optionnelle par appel** (v2.0.8) : `client` sur `/v1/call` (`web`, `android`, `iphone`, `ipad`, `mac`, `tweetdeck`), sinon `WORKER_EMUSKS_CLIENT` (web).
- **Proxy sticky** par compte X : `WORKER_PROXY_TEMPLATE` (format op.wtf,
  `{account}` = label de compte) ou liste `WORKER_PROXIES` — fourni
  uniquement par l'env du worker, jamais via l'API (champ `proxy` → 400).
- **Whitelist read/write** stricte : toute action absente → HTTP 403.
- **Bearer `WORKER_TOKEN`** obligatoire sur `/v1/*`.
- **Adaptateur de réponse** : normalisation de tous les retours emusks en
  `{ success, endpoint, status, headers, rate_limit, data | error, flags, timestamp }`,
  avec `x-rate-limit-*` propagés en en-têtes et dans le corps, sur les
  réussites **et** les erreurs. Détection de défi captcha → `flags.challenge`.
- **Dockerfile multi-stage**, tourne en utilisateur non root.

## Endpoints

| Méthode | Chemin | Auth | Rôle |
|---|---|---|---|
| GET | `/health` | public | supervision (Uptime Kuma) |
| POST | `/v1/call` | Bearer | exécuter `domain.method(args)` whitelisté |
| GET | `/v1/sessions` | Bearer | état du pool (aucun token exposé) |
| DELETE | `/v1/sessions` | Bearer | vider le pool (re-login forcé) |

### POST /v1/call

```json
{
  "auth_token": "<token X du compte>",
  "account": "montwitter",
  "client": "web",
  "domain": "search",
  "method": "tweets",
  "args": [{ "q": "concours lang:fr", "limit": 20 }]
}
```

Champs :

- `auth_token` (requis) — token de session X du compte.
- `account` (optionnel) — **label court non sensible** `[a-zA-Z0-9-]` identifiant
  le compte ; sert uniquement à nommer la sticky session op.wtf
  (`WORKER_PROXY_TEMPLATE`, `{account}` remplacé par ce label ; sans label, une
  clé est dérivée du token). Aucune URL de proxy ne transite jamais ici :
  un champ `proxy` est rejeté en 400.
- `client` (optionnel) — identité emusks à utiliser pour cette session :
  `web` (défaut), `android`, `iphone`, `ipad`, `mac`, `tweetdeck`. La valeur est
  validée contre `WORKER_ALLOWED_CLIENTS` (400 sinon). Changer de client crée
  une **nouvelle session** (la clé de pool inclut le client) ; le compte doit
  rester cohérent (ne pas mélanger une identité mobile et un profil desktop).

Réponse (succès et erreur, même forme) :

```json
{
  "success": true,
  "endpoint": "search.tweets",
  "status": 200,
  "headers": { "x-rate-limit-remaining": "49" },
  "rate_limit": { "limit": 50, "remaining": 49, "reset": 1731360000 },
  "data": { "...": "JSON emusks déjà parsé" },
  "flags": { "challenge": false, "rate_limited": false },
  "timestamp": "2026-11-10T20:00:00.000Z"
}
```

En cas d'erreur emusks : `success: false`,
`error: { message, errors?, code?, kind?, stage? }`, et
`flags.challenge = true` correspond au gel demandé par le plan
(`x_captcha_challenge`). L'API répond HTTP 200 avec `success:false` pour les
erreurs métier X (rate limit, captcha, suspension) : Laravel décide selon le
corps normalisé. Seuls 400/401/403/404 signalent des problèmes d'appel du worker
lui-même.

Pour un échec de création/réutilisation de session, le worker ajoute
`stage: "session_bootstrap"` et `error.kind` :
`"proxy"` (407/408/502/503/504, timeout, tunnel), `"session"` (page de login,
401/403), `"token"` (jeton invalide), `"challenge"`, `"rate_limit"`,
`"account"` ou `"worker"`. Le `status` reprend le code réel du bootstrap
(0, 401, 403, 407, 408, 502…) au lieu du 502 générique. Cela permet à MyX de
distinguer un proxy défaillant d'un compte ou d'un jeton X.

## Whitelist

Lecture : `search.*` (tweets/users/latest/media/typeahead), `tweets.get|getMany|
detail|likers|retweeters`, `users.get|getByUsername|getMany|followers|following|
about|tweets`, `timelines.home`, `trends.available|explore`,
`notifications.timeline|badge`, `account.viewer|rateLimitStatus|settings|badgeCounts`,
`dms.inbox|conversation|search`, `xchat.profile|conversations|inbox|requests|canMessage`.

Écriture : `tweets.create|createThread|remove|like|unlike|retweet|unretweet`,
`users.follow|unfollow`, `dms.send|markRead|accept`, `xchat.message|markRead|
acceptRequest`, `users.updateProfile|updateProfileImage|updateProfileBanner|
removeProfileBanner`, `account.updateSettings`, `media.create|createMetadata`.

Tout le reste (login, mot de passe, 2FA, déactivation, logout, sessions…) → 403.

## Configuration

Voir `.env.example`. Variables clés :

- `WORKER_TOKEN` — obligatoire, aucun défaut.
- `WORKER_PROXIES` — proxys sticky op.wtf, un par ligne/virgule.
- `WORKER_SESSION_MAX`, `WORKER_SESSION_IDLE_MINUTES`, `WORKER_SESSION_TTL_MINUTES`.
- `WORKER_EMUSKS_CLIENT` — `web` par défaut.
- `WORKER_ALLOWED_CLIENTS` — liste des clients autorisés par le champ `client` (défaut `web,android,iphone,ipad,mac,tweetdeck`).

## Développement et tests

```bash
npm ci
npm test                 # node:test : adapter, whitelist, pool, routes
npm run dev              # node --watch, charge .env s'il existe
```

Les tests ne touchent jamais le réseau : ils injectent un faux client emusks.

## Bug résiduel emusks

Aucun fork. Si un correctif devient indispensable, l'écrire sous forme de patch
`patch-package` isolé dans `patches/` et appliqué au build Docker (voir le
commentaire dédié dans le `Dockerfile`).

## Déploiement

- CI : `.github/workflows/docker.yml` construit et publie
  `ghcr.io/invenify/myx-emusks` (tests inclus) à chaque tag `vX.Y.Z`.
- Runtipi + cloudflared : voir `runtipi/README.md` (Phase 2 du plan MyX,
  zéro port entrant, secrets dans `app.env` Runtipi).
