# Build context: repository root (see docker-compose.yml).
# One image, four commands: migrate, api, worker, and start.sh (migrate + api).
FROM node:22-alpine AS base
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/engine/package.json packages/engine/
COPY apps/server/package.json apps/server/
RUN pnpm install --frozen-lockfile --filter "@anw/server..."
COPY packages/engine packages/engine
COPY apps/server apps/server
RUN pnpm --filter @anw/server build \
 && pnpm --filter @anw/server deploy --prod --legacy /out

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/package.json ./package.json
COPY --from=build /repo/apps/server/dist ./dist
COPY --from=build /repo/apps/server/drizzle ./drizzle
COPY --chmod=755 apps/server/start.sh ./start.sh
USER node
EXPOSE 4000
CMD ["node", "dist/api.js"]
