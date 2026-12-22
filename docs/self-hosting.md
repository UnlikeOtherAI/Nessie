# Self-host Nessie

[Check the licence](licensing.md) before installing. The complete platform
has no licence limits on features, users or agents. Hosting and provider
charges are separate. [Nessie Cloud](https://nessie.works/#pricing) runs the
infrastructure for you. [Nessie Computer](https://nessie.works/docs/executor-setup)
connects a machine to an existing installation.

The optional Remember service stores learned memories. Without it, Nessie
still saves explicit personal preferences locally. To connect a service,
configure `NESSIE_REMEMBER_URL`, `NESSIE_REMEMBER_SECRET` and
`NESSIE_API_PUBLIC_URL` as described in [Pairing](standards/agent-memories.md#pairing).
The installer includes the client only.

## Before you start

For a local installation use Linux or macOS with Bash, Git, curl, Node.js 24,
pnpm 10.22.0 and a running Docker engine with Compose v2 supporting
`up --wait`. Leave ports 5454 and 5455 free, or set
`NESSIE_API_PORT` and `NESSIE_ADMIN_PORT` to two available ports and use
the printed address. Run as the same non-root user each time. Use a fresh checkout and a shell without deployment credentials.

The installer downloads pinned public packages over HTTPS, including
[Deep Agent](https://github.com/UnlikeOtherAI/deep.agent) and the
[Remember client](https://github.com/UnlikeOtherAI/remember.ninja-learning).
You do not need GitHub credentials or a Remember account.

## Install and start

```sh
git clone --recurse-submodules https://github.com/UnlikeOtherAI/Nessie.git Nessie
cd Nessie
bash scripts/self-host.sh
```

The script installs the locked packages, generates the database client,
builds the app, starts PostgreSQL 17 with pgvector, runs migrations, syncs
the app catalogue and reconciles policies. It runs the API with its embedded
worker and serves the admin app on loopback. Leave the terminal open.

1. Wait for the ready message. In a second terminal, run
   `curl -fsS http://localhost:5455/api/health/ready`. Expect HTTP 200
   and `"ready":true`. This checks the API and database through the web app.
2. On first start, open `~/.nessie/self-host/api.log` privately and follow
   the one-time setup link. Create the owner account with your own email
   address and a unique password. Never share the link or this log. If the
   link expires, restart the app to get a fresh one.
3. Open [Nessie](http://localhost:5455) on the same machine. Configure
   [your models](https://nessie.works/docs/local-models) and connect the
   services you need. A successful readiness check does not verify any
   external provider.

## Connect services

The web app and owner setup start without a paid AI account. By default
the local install uses [Ollama’s OpenAI-compatible API](https://docs.ollama.com/api/openai-compatibility)
on this machine at `http://127.0.0.1:11434/v1`. To use that endpoint,
[install and start Ollama](https://ollama.com/download) and pull the chat
and embedding models in another terminal.

```sh
ollama pull qwen3:8b
ollama pull mxbai-embed-large
```

The installer does not download models. The readiness endpoint checks the
app and database only. To use another [model provider](https://nessie.works/docs/installation#inference),
set `NESSIE_MODEL_PROVIDER`, `NESSIE_MODEL_BASE_URL`, `NESSIE_MODEL_NAME`
and `NESSIE_MODEL_API_KEY` for the API and worker. Configure embeddings
with a model that returns 1,024 dimensions.

Some features require services you supply, regardless of your licence.

To store secrets, configure Infisical with `INFISICAL_API_URL`,
`INFISICAL_PROJECT_ID` and `INFISICAL_SERVICE_TOKEN_FILE`. Personal model
subscriptions use a separate vault project and identity with
`NESSIE_SUBSCRIPTION_VAULT_API_URL`, `NESSIE_SUBSCRIPTION_VAULT_PROJECT_ID`
and `NESSIE_SUBSCRIPTION_VAULT_TOKEN`. Supply service credentials to the
runtime through your deployment's secret manager. Keep them out of source
control, client builds and build logs.

## Stop, restart and back up

Press Ctrl+C in the first terminal to stop the app. Run
`bash scripts/self-host.sh` from the checkout to start it again. The database
uses a separate Docker volume. Back up the database and the entire
`~/.nessie/self-host` directory together before updating. The directory holds
uploaded files and the keys needed to read protected data. Store those backups
privately. Removing the volume or losing the keys can make data unrecoverable.

## Hosting for a team

This quick start uses `NESSIE_MODE=local`. Keep it on loopback. A network
deployment uses `NESSIE_MODE=selfHosted`, separate API and worker processes,
protected PostgreSQL, S3-compatible storage, HTTPS, explicit API and admin
origins, a CORS allowlist, persistent signing and encryption keys, and the
service credentials required by the [configuration reference](https://nessie.works/docs/installation#configuration).
Plan for identity, inference, backups and upgrades before inviting a team.

The [deployment guide](https://nessie.works/docs/installation#domain-and-tls)
covers domains, TLS and health checks. [Contact us about deployment](mailto:hello@nessie.works?subject=Nessie%20deployment)
or [request an annual commercial licence](mailto:hello@nessie.works?subject=Nessie%20commercial%20licence).
