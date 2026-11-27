# Worker myx-emusks - Phase 1 du plan MyX
# Build multi-stage : les devDependencies (aucune ici) et le lockfile restent
# dans l'etape de build ; l'image finale ne contient que le necessaire.
FROM node:22-slim AS build
WORKDIR /app
ENV NODE_ENV=development

COPY package.json package-lock.json ./
# npm ci respecte le lockfile et verifie l'integrity sha512 d'emusks@2.3.20.
RUN npm ci

# Point d'entree prepare pour patch-package (bug residuel emusks) : le patch
# isole serait applique ici, uniquement au build.
# COPY patches/ ./patches/
# RUN npx patch-package

COPY src/ ./src/

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
# Le binaire Go de cycletls verifie les certificats TLS contre le pool de CA
# SYSTEME. L'image slim n'embarque PAS ca-certificates : toute requete https
# echoue en x509 "unknown authority" (remonte par cycletls en statut 495).
# Ce paquet est indispensable au worker.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates gosu \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/src ./src
COPY docker-entrypoint.sh ./docker-entrypoint.sh
RUN chmod +x /app/docker-entrypoint.sh

# cycletls embarque un binaire Go : le worker tourne en utilisateur non root.
# L'entrypoint demarre en root (install runtime d'emusks si EMUSKS_VERSION est
# defini) puis baisse de privileges vers node via gosu.
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/app/docker-entrypoint.sh"]
CMD ["node", "src/index.js"]
