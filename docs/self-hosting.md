# Self-host Nessie

[Install with Claude or Codex](https://nessie.works/docs/installation#install-with-agent)
for a server with single sign-on, or use the local steps below on one machine.
[Nessie Computer](https://nessie.works/docs/executor-setup) connects a machine
to an existing installation. See the [Nessie Source License](https://nessie.works/licence)
for terms of use.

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

The web app and owner setup start without a model provider. By default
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

### Set up the addresses

Replace `example.com` throughout. Use a domain you control and check existing
DNS records and proxy routes before replacing anything. The names below point
to the HTTPS reverse proxy. Give the fixed names their own routes and
certificates ahead of the organisation wildcard.

| Address | Destination |
| --- | --- |
| `example.com` | Nessie Admin, including the shared `/login` callback |
| `app.example.com` | The same Admin build for clients using the app host |
| `api.example.com` | Nessie API, including WebSockets, the signed config and JWKS |
| `auth.example.com` | Your [UnlikeOtherAuthenticator](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator) instance, including its Admin UI |
| `*.example.com` | Nessie Admin for organisation subdomains |

Use `NESSIE_TEAM_HOST_BASE_DOMAIN=example.com`. A team is the first path
segment, as in `https://acme.example.com/design/channels`. UOA resolves
the organisation and team. DNS alone grants no access. With on-demand TLS,
gate certificate requests through the private proxy integration described in
[Team hosts](standards/team-hosts.md#the-edge-dns-is-free-certificates-are-automatic).
Keep the shared `NESSIE_TLS_CHECK_KEY` in the `X-Nessie-TLS-Check-Key` header.

### Connect UnlikeOtherAuthenticator (UOA)

1. Use Docker with Buildx and Compose v2. Build UOA from its Dockerfile.
   Give it a separate PostgreSQL database with
   [runtime and migration roles](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/blob/main/docs/Requirements/row-level-security.md)
   (`DATABASE_URL` and `DATABASE_ADMIN_URL`). The first migration that
   creates those roles needs a database administrator. Keep the application
   role unprivileged.
2. Set `PUBLIC_BASE_URL=https://auth.example.com`. Restrict the initial admin
   to your address with `ADMIN_BOOTSTRAP_EMAILS` before exposing the service.
   Set up mail for email verification and integration approval. Generate
   independent `SHARED_SECRET` and `ADMIN_ACCESS_TOKEN_SECRET` values.
   For local storage, set `ENTERPRISE_SSO_CUSTODY_PROVIDER=local`. Keep
   `ENTERPRISE_SSO_KEYRING` in your secret store with a `current` key ID
   and a `keys` map of IDs to independent, base64-encoded 32-byte keys.
   Back it up separately from the database.
3. Sign the [Admin configuration](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/blob/main/API/src/services/admin-auth-config.service.ts)
   with a dedicated RSA key and a unique key ID. Use `auth.example.com`
   for both domain and audience, `https://auth.example.com/admin/auth/callback`
   for the redirect and `email_password` for sign-in. Include the language,
   [UI theme](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/blob/main/API/tests/helpers/test-config.ts),
   `allow_registration=false` and `2fa_enabled=true`. Put the RS256 token
   in `ADMIN_CONFIG_JWT`, its public key set in `CONFIG_JWKS_JSON` and set
   `CONFIG_JWKS_URL=https://auth.example.com/.well-known/jwks.json`.
4. Check `https://auth.example.com/health`. The allowlist does not create
   an account. Register the initial admin and verify the email using
   [UOA’s registration flow](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/blob/main/API/src/routes/root/schema.auth.ts).
   Use the first-party config at `https://auth.example.com/internal/admin/config`,
   the Admin callback, state and S256 PKCE. Keep the verification link and
   password private. Sign in at `/admin/` and open **Integration requests**.

### Start Nessie and approve sign-in

1. Build Nessie Admin with `VITE_API_BASE_URL=https://api.example.com`.
   In a deployment copy of [Admin’s nginx configuration](../infrastructure/docker/admin-nginx.conf),
   replace the Nessie Cloud origins in the Content Security Policy with
   your own, including both `https://api.example.com` and `wss://api.example.com`.
   Mount the file at `/etc/nginx/conf.d/default.conf`. The build argument
   alone does not update this policy. Keep the other restrictions in place.
   Set the API and worker origins using the [configuration example](https://nessie.works/docs/installation#enterprise-single-sign-on).
   Check the [server configuration](deployment/configuration.md) for required
   secrets, trusted proxy settings and the private worker-to-API connection.
   Use your own domains and keys throughout. The production Compose file
   contains Nessie Cloud addresses and cannot be used unchanged.
2. Build `infrastructure/docker/Dockerfile.app` from the Nessie root for both
   the API and worker. Set `NESSIE_DEEPSIGNAL_MCP_ENABLED=false` on both and
   leave `DEEPSIGNAL_MCP_APP_KEY` unset. This keeps DeepSignal disconnected
   while Nessie publishes the signed configuration UOA needs for approval.
   Mount [the UOA provider configuration](../infrastructure/compose/nessie.config.json)
   at `NESSIE_CONFIG_PATH` before starting Nessie. Run database migrations,
   app sync and policy reconciliation against the Nessie database. Keep
   credentials in the server's secret store. Verify that a disposable object
   can be written, read and removed in your S3 bucket. Any compatible
   service can provide the bucket if the example MinIO images are unavailable.
   Configure the same [model provider](#connect-services) on both processes.
   The worker needs the provider settings at startup. For Ollama on a private
   Compose network, use the service address (for example,
   `http://ollama:11434/v1`) and the Ollama settings in
   [the local installer](../scripts/self-host.sh). Use a real provider key
   for a remote service. Test inference separately once the models are ready.
   With UOA enabled, skip the local owner setup. UOA manages people,
   organisations and teams.
3. Follow [SSO onboarding](deployment/sso.md#one-time-onboarding-required-before-first-login-works)
   with your own signing key, unique key ID and contact email. Check that
   `UOA_DOMAIN` matches the host of both `UOA_CONFIG_URL` and `UOA_JWKS_URL`.
   From UOA, both addresses must resolve to public IPs and serve HTTPS with
   a trusted certificate. A private DNS record or a Docker service name
   will prevent onboarding. Use UOA’s `POST /config/validate` with the
   config URL before requesting approval. Start sign-in at
   `https://example.com/login`, approve the request in your UOA Admin
   and store the issued `UOA_CLIENT_SECRET` privately. Reload the API and
   worker with the updated settings.
4. Check `https://api.example.com/api/health/ready` and confirm the worker
   is running. Test sign-in, the return to your organisation and team, and
   signing out. A successful health check alone does not verify SSO.
   To connect DeepSignal later, remove the switch and supply its dedicated
   app key to both processes after UOA approval.
