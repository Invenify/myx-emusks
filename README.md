# myx-emusks — worker X (Phase 1 MyX)

> **v2.2.0** : pilotage de la version d'emusks (`EMUSKS_VERSION`, vérif live +
> auto-redémarrage), en plus de l'identité XChat (PIN) — `/v1/xchat/identity`
> — et de la **découverte anonyme** par jetons invités — `/v1/guest/call`.

Access point HTTP unique entre Laravel (MyX) et X, via **emusks** (paquet npm
officiel, aucune copie locale, aucune modification).

- **emusks épinglé au build** (`2.3.20`, `package-lock.json` vérifie via sha512 :
  `sha512-2ZWGvBR2FpRm2+JErIqLTQV8i1FVGPR/NdA6A9RdrLA9nZoPHUm/cydqzz+oUZdKc/rn5KXFO8WLHRVvXjgOwg==`).
  La version est pilotable au démarrage via `EMUSKS_VERSION` (voir
  « Version d'emusks (runtime) ») ; par défaut, aucun install runtime et
  l'intégrité du lockfile est conservée.
- **Pool de sessions** réutilisables par `auth_token` (LRU + TTL/idle). Depuis **v2.0.8**, la clé inclut aussi l'identité client (voir `client`).
- **Identité client optionnelle par appel** (v2.0.8) : `client` sur `/v1/call` (`web`, `android`, `iphone`, `ipad`, `mac`, `tweetdeck`), sinon `WORKER_EMUSKS_CLIENT` (web).
- **Proxy sticky** par compte X : `WORKER_PROXY_TEMPLATE` (format op.wtf,
  offre Ultra `ultra-fr-sid-{account}-ttl-24h`, `{account}` = label de compte)
  ou liste `WORKER_PROXIES` — fourni uniquement par l'env du worker, jamais
  via l'API (champ `proxy` → 400).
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
| POST | `/v1/xchat/identity` | Bearer | créer / charger / restaurer l'identité XChat |
| GET | `/v1/xchat/identity?auth_token=…` | Bearer | état de l'identité (métadonnées seules) |
| DELETE | `/v1/xchat/identity?auth_token=…` | Bearer | oublier l'identité en mémoire |
| POST | `/v1/guest/call` | Bearer | lecture publique via le pool de jetons invités |
| GET | `/v1/guest/status` | Bearer | état du pool (aucun jeton exposé) |
| DELETE | `/v1/guest/status` | Bearer | réactiver un pool neuf |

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
about|tweets`, `timelines.home|homeLatest`, `lists.timeline`, `trends.available|explore`,
`notifications.timeline|badge|devicePosts`,
`account.viewer|rateLimitStatus|settings|badgeCounts|underTheHood`,
`delegates.accounts|members`, `syndication.getTweet`,
`communities.publicTimeline`, `dms.inbox|conversation|search`,
`xchat.profile|conversations|inbox|requests|canMessage|publicKey|publicKeys|
isOnXChat|permissions|read|events|fingerprint|media`.

Écriture : `tweets.create|createThread|createNote|remove|like|unlike|retweet|
unretweet|vote`, `users.follow|unfollow`, `dms.send|markRead|accept`,
`xchat.message|markRead|acceptRequest|declineRequest|react`,
`users.updateProfile|updateProfileImage|updateProfileBanner|removeProfileBanner`,
`account.updateSettings`, `media.create|createMetadata`.

`account.sessions`, `account.deactivate`, `account.logout`, le login/mot de passe/2FA
et `client.setActingAs` restent **hors whitelist** : une session ne doit jamais
agir pour un autre compte ni révoquer des sessions.

## Découverte anonyme — jetons invités

Un jeton invité est ce que x.com utilise quand personne n'est connecté. Il
n'ouvre que la lecture **publique** et il est lié à l'IP qui l'a activé : un
pool sur Tor (un circuit par jeton) répartit la charge et évite de consommer un
compte du parc pour de la simple récolte.

`POST /v1/guest/call`

```json
{ "domain": "users", "method": "tweets", "args": ["42", { "count": 40 }] }
```

Méthodes autorisées (liste fermée) : `users.get|getByUsername|tweets|highlights`,
`tweets.get|getMany|similar`, `communities.get|about`, `trends.available`,
`jetfuel.topPosts`, `syndication.getTweet|profile|profileById`.
`search.*`, `lists.*`, `tweets.detail`, `users.about|followers` restent refusés
(compte requis) — un 403 explicite le dit.

Le pool est réactivé une seule fois quand tous les jetons sont épuisés (429/401/
code 88/239), jamais en boucle. Les jetons ne sortent **jamais** du worker :
`GET /v1/guest/status` ne renvoie que le nombre de jetons, le transport
(`direct`/`proxy`/`tor`), l'âge du pool et la dernière erreur.

Variables : `WORKER_GUEST_ENABLED`, `WORKER_GUEST_POOL_SIZE`,
`WORKER_GUEST_TOR` (`1` = `socks5h://127.0.0.1:9050`), `WORKER_GUEST_PROXY`,
`WORKER_GUEST_TOKENS` (JSON ou liste séparée par des virgules, pour réutiliser
des jetons sauvegardés).

## XChat — identité de chiffrement

`POST /v1/xchat/identity`

```json
{
  "auth_token": "<token X du compte>",
  "account": "montwitter",
  "client": "web",
  "mode": "ensure",
  "pin": "2468"
}
```

Modes :

- `ensure` (défaut) — charge l'identité connue du worker ; sinon tente
  `recover(pin)` ; sans PIN et sans identité → `XCHAT_IDENTITY_MISSING` ;
- `create` — crée l'identité si absente (PIN 4–12 chiffres obligatoire,
  sauvegarde Juicebox comme l'app X) ; idempotent ;
- `recover` — force la restauration depuis le PIN (après redémarrage).

Réponse (jamais de clé privée, jamais de PIN) :

```json
{
  "success": true,
  "data": {
    "present": true,
    "userId": "42",
    "version": "100",
    "registrationMethod": "CustomPin",
    "pinBacked": true,
    "created": true,
    "recovered": false
  }
}
```

Erreurs métier : HTTP 200 + `success:false`, `error.code` parmi
`XCHAT_IDENTITY_MISSING`, `XCHAT_PIN_REQUIRED`, `XCHAT_RECOVER_FAILED`,
`XCHAT_CREATE_INCOMPLETE`, `XCHAT_UNSUPPORTED`. Les erreurs de session X
remontent comme sur `/v1/call` (`stage: session_bootstrap`, `error.kind`).

Après un redémarrage du worker, l'identité en mémoire est perdue : Laravel
renvoie le PIN (`mode: "recover"`), le worker restaure les clés depuis les
realms Juicebox. Le PIN ne doit donc jamais être perdu côté MyX.

Tout le reste (login, mot de passe, 2FA, déactivation, logout, sessions…) → 403.

## Configuration

Voir `.env.example`. Variables clés :

- `WORKER_TOKEN` — obligatoire, aucun défaut.
- `WORKER_PROXIES` — proxys sticky op.wtf, un par ligne/virgule.
- `WORKER_SESSION_MAX`, `WORKER_SESSION_IDLE_MINUTES`, `WORKER_SESSION_TTL_MINUTES`.
- `WORKER_EMUSKS_CLIENT` — `web` par défaut.
- `WORKER_ALLOWED_CLIENTS` — liste des clients autorisés par le champ `client` (défaut `web,android,iphone,ipad,mac,tweetdeck`).
- `WORKER_XCHAT_ENABLED` — `1` (défaut) autorise `/v1/xchat/identity`, `0` renvoie 403.
- `WORKER_GUEST_ENABLED` — `1` (défaut) autorise `/v1/guest/call`, `0` renvoie 403.
- `WORKER_GUEST_POOL_SIZE` — jetons activés au démarrage (défaut 4, 0–50).
- `WORKER_GUEST_TOR` — `1` pour un circuit Tor par jeton, ou une URL SOCKS.
- `WORKER_GUEST_PROXY` — proxy unique pour tout le pool (si pas de Tor).
- `WORKER_GUEST_TOKENS` — jetons sauvegardés (JSON `createGuestToken` ou CSV).
- `EMUSKS_VERSION` — version d'emusks installée au démarrage (vide = version de
  l'image, `<semver>` = version exacte, `latest` = dernière publiée).
- `EMUSKS_UPDATE_CHECK_MINUTES` — vérification live du registry npm (0 =
  désactivée, ne s'active qu'avec `EMUSKS_VERSION=latest`).

## Version d'emusks (runtime)

L'image embarque une version d'emusks figée au build (`2.3.20`, lockfile
sha512 vérifié). Le script `docker-entrypoint.sh` permet de la piloter sans
reconstruire l'image :

| `EMUSKS_VERSION` | Effet |
|---|---|
| vide (défaut) | version du build, **aucun install runtime** (lockfile intact) |
| `<semver>` (ex. `2.4.0`) | `npm install emusks@<semver>` au démarrage, pas de vérif live |
| `latest` | `npm install emusks@latest` + vérif live possible |

En mode `latest` **et** `EMUSKS_UPDATE_CHECK_MINUTES>0`, le worker interroge
périodiquement `https://registry.npmjs.org/emusks/latest`. Si une version
strictement plus récente est publiée, il journalise puis `exit 42` ; Docker
(`restart: unless-stopped`) relance le conteneur et l'entrypoint réinstalle
`latest`. Une erreur réseau ne provoque qu'un `warn` (pas de sortie).

- **Fail-fast** : si l'install demandée échoue (version inexistante, registry
  injoignable), l'entrypoint log l'erreur et sort en non-zéro ; Docker/Runtipi
  retente. Suppose donc un registry joignable au démarrage.
- **Intégrité** : dès que `EMUSKS_VERSION` est défini, l'install runtime
  contourne le sha512 épinglé du lockfile (`--no-save --no-package-lock`).
- **Production** : épingler une version exacte. `latest` est un mode de
  convenance/test — une release emusks cassée s'installerait au redémarrage
  (crash-loop possible).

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
