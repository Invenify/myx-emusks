# Déploiement Runtipi (Phase 2 du plan MyX)

Objectif : worker sur le VPS Runtipi, **zéro port entrant**, joignable
uniquement en HTTPS via `myx.nexio.ovh`, secrets dans `app.env` Runtipi.
Le tunnel Cloudflare est géré **nativement par Runtipi** (app Cloudflare
Tunnel) : ce déploiement ne contient que le worker.

## 1. Construction automatique de l'image (GitHub Actions)

Le workflow `.github/workflows/docker.yml` :

- fait tourner `npm ci && npm test` à chaque build,
- construit l'image multi-arch (amd64 + arm64) depuis le `Dockerfile` à la racine,
- publie sur `ghcr.io/invenify/myx-emusks` : tag git `vX.Y.Z` → image `:X.Y.Z`
  et `:X.Y`, push sur `main` → image `:edge`.

```bash
cd /home/hugo/Projets/myx-emusks
git tag v2.0.2 && git push origin main v2.0.2   # déclenche le build
```

L'image référencée par le compose ci-dessous doit être mise à jour à chaque
release (`ghcr.io/invenify/myx-emusks:X.Y.Z`).

## 2. Sur le VPS : app personnalisée Runtipi

1. **Runtipi → My Apps → Custom App** : créer une app `myx`.
2. Coller le contenu de `runtipi/docker-compose.yml` de ce dossier. App
   **custom** ⇒ syntaxe docker compose standard `${VAR}` (les `${{VAR}}` à
   double accolades sont réservées aux apps du store et font échouer le
   `up`). Le worker est déclaré `is_main` sur le port interne 3000.
3. **Ne pas activer « expose »** (ni domaine public ni LAN) : le worker reste
   joignable uniquement depuis le réseau interne Runtipi, c'est le tunnel qui
   fait le 443.
4. Définir les variables dans l'`app.env` de l'app (voir les chemins dans les
   logs Runtipi, par ex. `/app-data/_user/myx/app.env`) :

```bash
# Générer un token long : openssl rand -hex 32
# Laravel (MyX) recevra exactement la même valeur dans son .env.
WORKER_TOKEN=<token long aléatoire>

# Sticky sessions op.wtf : {account} est remplacé par le label du compte X
# envoyé par Laravel (champ "account" de /v1/call), sinon par une clé dérivée
# du token. Les identifiants op.wtf restent uniquement dans ce fichier.
WORKER_PROXY_TEMPLATE=http://ultra-fr-sid-{account}-ttl-24h:op-xxxxxx@proxy.op.wtf:58996

WORKER_SESSION_MAX=50
WORKER_SESSION_IDLE_MINUTES=30
WORKER_SESSION_TTL_MINUTES=180

# Version d'emusks installee au demarrage (vide = version de l'image).
# En production, epingler une version exacte (ex. 2.3.21) : l'install runtime
# contourne le sha512 du lockfile. "latest" est reserve aux tests/convenance.
EMUSKS_VERSION=
# Verification live du registry npm (minutes). 0 = desactivee. Ne s'active que
# si EMUSKS_VERSION=latest. Une version plus recente -> exit 42 ; Runtipi
# (restart: unless-stopped) relance le conteneur pour installer la mise a jour.
EMUSKS_UPDATE_CHECK_MINUTES=0
```

> **Mode `EMUSKS_VERSION`** : par defaut (vide), l'image sert la version figee
> au build avec l'integrite du lockfile. Definir la variable installe la
> version demandee au demarrage (`npm install`), en fail-fast si le registry
> est injoignable ou la version inexistante. Recommande en prod : une version
> exacte, pas `latest`.

Les identifiants op.wtf (user:pass de la passerelle sticky) ne vivent **que**
dans ce fichier, jamais dans Laravel (qui n'envoie qu'un label de compte non
sensible), jamais dans Git.

## 3. Tunnel Cloudflare `myx.nexio.ovh` (natif Runtipi)

Le tunnel est géré par l'app **Cloudflare Tunnel** de Runtipi (déjà installée
et configurée sur ton Runtipi) :

1. Dans l'ingress du tunnel (dashboard Zero Trust ou config de l'app Runtipi),
   ajouter le public hostname `myx.nexio.ovh`
   → service `http://myx-emusks:3000` (nom du service dans le compose ; en cas
   de doute sur le nom réseau réel : `docker ps --format '{{.Names}}'`).
2. Aucun port du VPS n'est publié : pare-feu inchangé. Le tunnel se rétablit
   seul au redémarrage (Redémarrage de l'app Cloudflare Tunnel).

## 4. Vérification des critères d'acceptation Phase 2

```bash
# Depuis l'extérieur du VPS (depuis o2switch / poste) :
curl -s https://myx.nexio.ovh/health

# 401 sans bearer :
curl -s -o /dev/null -w '%{http_code}\n' https://myx.nexio.ovh/v1/sessions

# 200 + payload normalisé avec bearer :
curl -s https://myx.nexio.ovh/v1/sessions -H 'Authorization: Bearer $WORKER_TOKEN'
```

- Worker joignable en 443 avec Bearer : voir ci-dessus.
- Aucun port VPS exposé : `docker ps` ne montre aucun `0.0.0.0:xxxx` pour
  le worker.
- Tunnel auto-rétabli au redémarrage : `sudo reboot` puis re-tester `/health`.
