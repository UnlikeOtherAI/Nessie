# Self-host Nessie

[Check the licence](licensing.md) before installing. The complete platform
has no licence limits on features, users or agents. Hosting and provider
charges are separate. [Nessie Cloud](https://nessie.works/#pricing) runs the
infrastructure for you. [Nessie Computer](https://nessie.works/docs/executor-setup)
connects a machine to an existing installation.

## Before you start

For a local installation use Linux or macOS with Bash, Git, curl, Node.js 24,
pnpm 10.22.0 and a running Docker engine with Compose v2 supporting
`up --wait`. Leave ports 5454 and 5455 free. Run as the same non-root user
each time. Use a fresh checkout and a shell without deployment credentials.

**Source builds require read access to two private GitHub repositories.**
The worker uses packages from `UnlikeOtherAI/deep.agent` and
`UnlikeOtherAI/remember.ninja`. Your Git client must be able to fetch both.
If you lack access, [ask about installation access](mailto:hello@nessie.works?subject=Nessie%20self-hosting%20access)
before starting. The application licence does not confer access to other
repositories. Never put a token in a clone URL, a settings file in this
checkout or a support message.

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
   the one-time setup link. Create the owner account. Never share the link
   or this log. If the link expires, restart the app to get a fresh one.
3. Open [Nessie](http://localhost:5455) on the same machine. Configure
   [your models](https://nessie.works/docs/local-models) and connect the
   services you need. A successful readiness check does not verify any
   external provider.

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
service credentials required by the [configuration reference](deployment/configuration.md).
Plan for identity, inference, backups and upgrades before inviting a team.

The [Nessie Cloud runbook](deployment.md) documents our particular hosting
environment. Its production Compose file assumes pre-existing networks,
private build access and provisioned external services. Do not run it as a
generic installer. [Contact us about deployment](mailto:hello@nessie.works?subject=Nessie%20deployment)
or [request an annual commercial licence](mailto:hello@nessie.works?subject=Nessie%20commercial%20licence).
