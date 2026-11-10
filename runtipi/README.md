# Déploiement Runtipi (Phase 2 du plan MyX)

Objectif : worker + cloudflared sur le VPS Runtipi, **zéro port entrant**,
joignable uniquement en HTTPS via `myx.nexio.ovh`, secrets dans `app.env` Runtipi.

## 1. Construction automatique de l'image (GitHub Actions)

Le workflow `.github/workflows/docker.yml` :

- fait tourner `npm ci && npm test` à chaque build,
- construit l'image multi-arch (amd64 + arm64) depuis le `Dockerfile` à la racine,
- publie sur `ghcr.io/invenify/myx-emusks` : tag git `v2.0.0` → image `:2.0.0`
  et `:2.0`, push sur `main` → image `:edge`.

L'image est publique par défaut sur GHCR ; si le repo est privé, elle l'est
aussi et il faut un "deploy token" côté Runtipi (voir plus bas).

```bash
cd /home/hugo/Projets/myx-emusks
git tag v2.0.0 && git push origin v2.0.0   # déclenche le build
```

## 2. Sur le VPS : app personnalisée Runtipi

1. **Runtipi → My Apps → Custom App** : créer une app `myx-emusks`
   (sans port exposé).
2. Coller le contenu de `runtipi/docker-compose.yml` de ce dossier dans le
   champ compose (le fichier référence `ghcr.io/invenify/myx-emusks:2.0.1`).
3. Définir les variables dans `app.env` de l'app :

```bash
# Générer un token long : openssl rand -hex 32
# Laravel (MyX) recevra exactement la même valeur dans son .env.
WORKER_TOKEN=<token long aléatoire>
WORKER_PROXIES=http://user:pass@proxy1.op.wtf:8080
WORKER_SESSION_MAX=50
WORKER_SESSION_IDLE_MINUTES=30
WORKER_SESSION_TTL_MINUTES=180
TUNNEL_TOKEN=<token du tunnel Cloudflare Zero Trust>
```

Les proxys op.wtf (un par compte X, sticky) ne vivent **que** dans ce fichier,
jamais dans Laravel, jamais dans Git.

## 3. Tunnel Cloudflare (<code>myx.nexio.ovh</code>)

1. **Cloudflare Zero Trust → Networks → Tunnels** : créer un tunnel
   (Cloudflared), copier le token dans `TUNNEL_TOKEN`.
2. Public hostname : `myx.nexio.ovh` (DNS du domaine `nexio.ovh` dans Cloudflare)
   → service `http://myx-emusks:3000` (le réseau interne compose
   `myx-couple` résout ce nom depuis le conteneur cloudflared).
3. En marge : aucun port du VPS n'est publié ; `csf`/pare-feu VPS inchangé.

Le tunnel se rétablit seul au redémarrage : les deux services sont `restart:
unless-stopped` et cloudflared re-signe sa connexion.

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
  `myx-emusks`.
- Tunnel auto-rétabli au redémarrage : `sudo reboot` puis re-tester `/health`.
