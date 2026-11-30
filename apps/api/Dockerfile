# syntax=docker/dockerfile:1

FROM node:26.13.1-bookworm-slim AS base
WORKDIR /workspace
RUN npm install --global pnpm@12.23.0

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY packages/contracts/package.json packages/contracts/package.json
RUN pnpm install --filter @pay-tracker/api... --frozen-lockfile
COPY tsconfig.base.json ./
COPY apps/api/tsconfig.json apps/api/tsconfig.build.json apps/api/
COPY apps/api/prisma.config.ts apps/api/prisma.config.ts
COPY apps/api/prisma apps/api/prisma
COPY apps/api/src apps/api/src
RUN pnpm --filter @pay-tracker/api build
RUN pnpm deploy --filter @pay-tracker/api --prod /deploy/api

FROM node:26.13.1-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /deploy/api/package.json ./package.json
COPY --from=build /deploy/api/node_modules ./node_modules
COPY --from=build /workspace/apps/api/dist ./dist
USER node
EXPOSE 8000
CMD ["node", "dist/main.js"]
