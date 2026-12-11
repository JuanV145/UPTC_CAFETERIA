# Etapa 1: compilar la app (Vite genera archivos estáticos en /app/dist)
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# Etapa 2: el BFF sirve la app y maneja la sesión (sin dependencias: solo Node)
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production STATIC_DIR=/app/dist PORT=8787
COPY --from=build /app/dist ./dist
COPY bff/server.mjs ./bff/server.mjs
USER node
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8787/health || exit 1
# OIDC_CLIENT_SECRET, PUBLIC_ORIGIN, OIDC_ISSUER y API_BASE llegan como variables de entorno (ver bff/.env.example)
CMD ["node", "bff/server.mjs"]
