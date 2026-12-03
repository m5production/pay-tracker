# syntax=docker/dockerfile:1

FROM node:26.13.1-bookworm-slim@sha256:0042e17d232a87a2cd485be1da7900fca4d10a4ad11b29e9285da1d2e54798c9 AS base
WORKDIR /workspace
RUN npm install --global pnpm@12.23.0

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/package.json
COPY packages/contracts/package.json packages/contracts/package.json
RUN pnpm install --filter @pay-tracker/web... --frozen-lockfile
COPY tsconfig.base.json ./
COPY packages/contracts packages/contracts
COPY apps/web/tsconfig.json apps/web/
COPY apps/web/index.html apps/web/vite.config.ts apps/web/vitest.setup.ts apps/web/
COPY apps/web/bundle-budget.json apps/web/
COPY apps/web/scripts apps/web/scripts
COPY apps/web/src apps/web/src
RUN pnpm --filter @pay-tracker/web build

FROM nginx:1.29-alpine@sha256:5616878291a2eed594aee8db4dade5878cf7edcb475e59193904b198d9b830de AS runtime
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /workspace/apps/web/dist /usr/share/nginx/html
EXPOSE 80
