# MCP del dueño. Se construye con la RAÍZ del repo como contexto (usa lib/):
#   docker build -f mcp/Dockerfile -t mcp-cobros .
# El .dockerignore de la raíz excluye mcp/; este usa mcp/Dockerfile.dockerignore.
FROM node:24-alpine AS build
WORKDIR /repo/mcp
COPY mcp/package.json mcp/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY lib /repo/lib
COPY mcp/build.mjs mcp/tsconfig.json ./
COPY mcp/src ./src
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080 MCP_DATA_DIR=/data NODE_OPTIONS=--disable-warning=ExperimentalWarning
COPY mcp/package.json mcp/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /repo/mcp/dist ./dist
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/salud || exit 1
CMD ["node", "dist/index.js"]
