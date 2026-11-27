#!/bin/sh
# Point d'entree du worker : installe la version d'emusks demandee au demarrage,
# puis baisse de privileges vers l'utilisateur node (gosu, signaux transmis).
#
# EMUSKS_VERSION vide  -> version figee au build (aucun install runtime).
# EMUSKS_VERSION=<semver> -> npm install emusks@<semver>.
# EMUSKS_VERSION=latest   -> npm install emusks@latest (verif live optionnelle).
set -eu

if [ -n "${EMUSKS_VERSION:-}" ]; then
  echo "[myx-emusks] installation de emusks@${EMUSKS_VERSION}"
  if ! npm install --no-save --no-package-lock --no-audit --no-fund "emusks@${EMUSKS_VERSION}"; then
    echo "[myx-emusks] ECHEC de l'installation de emusks@${EMUSKS_VERSION}" >&2
    exit 1
  fi
  # npm tourne en root : les fichiers ecrits doivent rester lisibles par node.
  chown -R node:node /app/node_modules
fi

exec gosu node "$@"
