# syntax=docker/dockerfile:1.10
# Single backend image for both the API and the worker.
#
# Why one image for both: the workspace is tightly interlinked (`@nessie/api`
# depends on `@nessie/worker`, both depend on the shared `packages/*` and on the
# Prisma client generated from `api/prisma/schema.prisma`). Building the whole
# workspace once and selecting the entrypoint per container is simpler and more
# reliable than maintaining two partial-copy builds that each have to re-derive
# the Prisma client. The API runs `api/dist/index.js`; the worker container
# overrides the command to run `worker/dist/index.js`.
# Kreuzberg's Linux native reader requires glibc >= 2.39 and GCC 13's C++ ABI.
# Keep the Debian release explicit; Node 22's default slim is still Bookworm.
FROM node:22-trixie-slim

WORKDIR /app

# openssl + ca-certificates: Prisma's query engine needs libssl to load, and the
# slim base omits it (otherwise Prisma warns and falls back to the wrong engine).
# git fetches the pinned private Deep.Agent and remember.ninja packages through
# BuildKit secrets that never enter an image layer.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates git libarchive-tools \
  && rm -rf /var/lib/apt/lists/*

RUN corepack enable

# Copy ONLY lockfile, workspace manifests, and dependency patches first so
# BuildKit caches `pnpm install` (~6-7m) across every normal source-only commit.
COPY --parents \
  pnpm-lock.yaml \
  package.json \
  pnpm-workspace.yaml \
  scripts/with-private-package-tokens.sh \
  api/package.json \
  admin/package.json \
  web/package.json \
  worker/package.json \
  cli/package.json \
  mobile/package.json \
  native/dictation-mobile/package.json \
  desktop/package.json \
  gateway/package.json \
  executor/package.json \
  executor/packages/*/package.json \
  executor/tray-windows/package.json \
  packages/*/package.json \
  api/patches/ \
  mobile/patches/ \
  packages/wireframes/patches/ \
  packages/knowledge/patches/ \
  ./

RUN --mount=type=secret,id=deep_agent_read_token,required=true \
  --mount=type=secret,id=remember_read_token,required=true \
  --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
  DEEP_AGENT_READ_TOKEN="$(cat /run/secrets/deep_agent_read_token)" \
  REMEMBER_READ_TOKEN="$(cat /run/secrets/remember_read_token)" \
  scripts/with-private-package-tokens.sh pnpm install --frozen-lockfile --store-dir=/root/.local/share/pnpm/store \
    --filter='!@nessie/mobile' --filter='!@nessie/desktop' --filter='!@nessie/gateway'

# Copy only the Prisma schema before generating the client so BuildKit caches
# `prisma generate` (~2m) whenever schema.prisma is unchanged.
COPY api/prisma/ api/prisma/
RUN pnpm --filter @nessie/api exec prisma generate --schema prisma/schema.prisma

# Now copy the full workspace source (trimmed by .dockerignore) for Turbo build.
COPY . .

# Keep container builds lint-gated for the package graph this image ships, then
# build the shared packages, worker, and API in dependency order.
# One concurrent compiler by default, as in CI: a cold Prisma-loading tsc peaks
# around 5.3 GB on the 7.9 GB hosted runner, so two together are killed. A
# build host with more memory raises it with --build-arg TURBO_CONCURRENCY=<n>;
# build-1 (12 cores, 60 GiB) passes 6.
ARG TURBO_CONCURRENCY=1
ENV TURBO_CONCURRENCY=$TURBO_CONCURRENCY

# CI points these at the Turbo cache its other jobs share, so a package one of
# them has already linted or compiled from the same inputs is restored instead
# of compiled again: the 36 builds here were 20 of this image's 26 minutes
# (docs/standards/testing.md → "Turbo's cache in CI"). Turbo's task hashes are
# the same inside this build as on the runner, and a package whose files
# differ in this context misses and is built here. Without them — a local
# build, Deploy's legacy path, CI's nightly run — everything is built here.
ARG TURBO_API=""
ARG TURBO_TEAM=""
ARG SKIP_DOCKER_LINT=false
RUN --mount=type=secret,id=turbo_token \
  if [ -n "$TURBO_API" ] && [ -s /run/secrets/turbo_token ]; then \
    export TURBO_TOKEN="$(cat /run/secrets/turbo_token)"; \
  else \
    unset TURBO_API TURBO_TEAM; \
  fi \
  && ([ "$SKIP_DOCKER_LINT" = "true" ] || pnpm exec turbo run lint --filter=@nessie/api --filter=@nessie/worker) \
  && pnpm exec turbo run build --filter=@nessie/api --filter=@nessie/worker

# What the two containers start. A build restored from the cache must have
# put its output back, not only reported a hit.
RUN test -s api/dist/index.js && test -s worker/dist/index.js \
  && test -s packages/website-chat/dist/chat.js \
  && node scripts/check-document-readers.mjs

ENV NODE_ENV=production
LABEL works.nessie.server-codex-retired="1" works.nessie.uoa-authority="1"

EXPOSE 5554

CMD ["node", "--import", "./api/dist/instrument.js", "api/dist/index.js"]
