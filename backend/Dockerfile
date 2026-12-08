# BestHire API - production image

FROM node:22-alpine AS build
WORKDIR /app

# All deps: dev deps are needed for tsc and the prisma CLI.
# The package postinstall hook runs `prisma generate`, so the schema must be
# copied before npm ci.
COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci

# Generate the Prisma client for this platform (alpine/musl), then compile.
RUN npx prisma generate

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-alpine AS runtime
WORKDIR /app

# Fly routes to this port; config.ts already defaults HOST to 0.0.0.0.
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080

COPY package.json package-lock.json ./
# node_modules from the build stage already contains the generated Prisma
# client and the prisma CLI that `prisma migrate deploy` needs at release time.
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma

EXPOSE 8080
USER node

CMD ["node", "dist/server.js"]
