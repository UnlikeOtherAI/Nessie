# syntax=docker/dockerfile:1.7
# Single backend image for both the API and the worker.
#
# Why one image for both: the workspace is tightly interlinked (`@nessie/api`
# depends on `@nessie/worker`, both depend on the shared `packages/*` and on the
# Prisma client generated from `api/prisma/schema.prisma`). Building the whole
# workspace once and selecting the entrypoint per container is simpler and more
# reliable than maintaining two partial-copy builds that each have to re-derive
# the Prisma client. The API runs `api/dist/index.js`; the worker container
# overrides the command to run `worker/dist/index.js`.
FROM node:22-slim

WORKDIR /app

# openssl + ca-certificates: Prisma's query engine needs libssl to load, and the
# slim base omits it (otherwise Prisma warns and falls back to the wrong engine).
# git fetches the pinned private Deep.Agent package through a
# BuildKit secret that never enters an image layer.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates git \
  && rm -rf /var/lib/apt/lists/*

RUN corepack enable

# Full workspace: a frozen install validates every workspace member, so all
# package manifests must be present. The root .dockerignore trims node_modules,
# build output, git, screenshots, and other non-build cruft from the context.
# This includes packages/error-reporting (manifest and source), which Turbo
# builds before the API and worker.
COPY . .

RUN --mount=type=secret,id=deep_agent_read_token,required=true \
  DEEP_AGENT_READ_TOKEN="$(cat /run/secrets/deep_agent_read_token)" \
  scripts/with-deep-agent-token.sh pnpm install --frozen-lockfile \
    --filter='!@nessie/mobile' --filter='!@nessie/desktop' --filter='!@nessie/gateway'

# Generate the Prisma client into node_modules before building any package that
# imports it (@nessie/db → @prisma/client).
RUN pnpm --filter @nessie/api exec prisma generate --schema prisma/schema.prisma

# Keep container builds lint-gated for the package graph this image ships, then
# build the shared packages, worker, and API in dependency order.
# Capped at four concurrent tasks, as in CI: each package that loads the
# generated Prisma types peaks around 2.2 GB, and Turbo's default
# concurrency ran the hosted image builder out of memory.
ENV TURBO_CONCURRENCY=4
RUN pnpm exec turbo run lint --filter=@nessie/api --filter=@nessie/worker \
  && pnpm exec turbo run build --filter=@nessie/api --filter=@nessie/worker

ENV NODE_ENV=production

EXPOSE 5554

CMD ["node", "api/dist/index.js"]
