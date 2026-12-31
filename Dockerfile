# Identra: API and admin UI in one image.
# Build: docker build -t identra .
# Run:   docker run -p 3000:3000 -e DATABASE_URL=... -e AUTH_METHODS=basic,oauth2 -e ADMIN_PASSWORD=... identra

FROM node:24-slim AS build
# Prisma's migration engine needs OpenSSL.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/prisma.config.ts server/
COPY server/prisma server/prisma
COPY web/package.json web/
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY --from=build /app/package.json /app/package-lock.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/server/package.json /app/server/prisma.config.ts server/
COPY --from=build /app/server/prisma server/prisma
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/web/dist web/dist
USER node
WORKDIR /app/server
EXPOSE 3000
# Apply pending migrations, then start. The Prisma CLI is a runtime dependency for this reason.
CMD ["sh", "-c", "npx prisma migrate deploy && exec node dist/index.js"]
