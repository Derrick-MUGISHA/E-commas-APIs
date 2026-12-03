# syntax=docker/dockerfile:1

# ---------- deps: install production dependencies and generate the Prisma client ----------
FROM node:22-slim AS deps
WORKDIR /app
# Prisma's query engine needs OpenSSL
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
COPY prisma ./prisma/
# postinstall runs `prisma generate`
RUN npm ci --omit=dev && npm cache clean --force

# ---------- runtime ----------
FROM node:22-slim AS runtime
WORKDIR /app
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    PORT=3000

COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node . .
RUN chmod +x docker-entrypoint.sh

LABEL maintainer="Derrick MUGISHA" \
      description="E-comus e-commerce REST API (Express, Prisma, PostgreSQL)" \
      repository="https://github.com/Derrick-MUGISHA/E-commas-APIs" \
      version="2.0.0"

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Entrypoint applies migrations, then execs node (PID 1 receives SIGTERM for graceful shutdown)
ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["node", "server.js"]
