# Restore automatic production deployment

The build-1 publisher reads Nessie's Git history, Forgejo 15's SQLite database
and artifact store. It publishes the three verified images and a signed source
bundle to the Forgejo registry. The production host pulls the bundle with a
read-only registry account. Jobs started by a pull request have access to
neither host's deployment credentials.

## Build-1

1. Restore the Linux runner from the [Forgejo guide](../../../docs/standards/forgejo.md#restoring-the-linux-runner).
   Register a second repository-scoped runner named `build1-nessie-main-ci`
   with the same label and store its own token and UUID under
   `/srv/forgejo/nessie-pr-runner/main/`. Install `nessie-main-ci.service`
   and `nessie-main-ci.timer` and enable the timer.
2. Install Node, Python 3.11 or newer, Docker, OpenSSL, GNU tar and Skopeo.
   Under `/opt/nessie-promotion`, preserve the repository paths of
   `infrastructure/forgejo/production/{publish.py,gate.mjs}` and
   `scripts/{deploy-gate.mjs,deploy-gate-request.mjs}`. Keep the tree root-owned.
3. Restore `/var/lib/nessie-production-publisher` with mode 0700. It holds
   the last `published` commit and the RSA `signing.pem` private key.
   On first installation, initialize `published` from the matching SHA tags
   of the running API, worker, admin and web containers. Generate a 3072-bit
   RSA key with `openssl genpkey` under umask 077 and export its public key
   with `openssl pkey -pubout`. Verify the public key fingerprint on both hosts.
4. Configure the publisher's Docker credentials for package writes on build1.
   Install `nessie-publish-main.{service,timer}` under `/etc/systemd/system`,
   run `systemctl daemon-reload` and `systemctl enable --now nessie-publish-main.timer`.
   Its journal gives the gate decision and CI run for each publication.
5. In the repository's Forgejo Actions settings, disable the archived
   `deploy.yml` workflow so new merges have a single deployment owner.
   Keep `ci.yml` enabled. Earlier runs retain their original records.

## Production

1. Install `consume.py` under `/opt/nessie-promotion`. The host needs Python
   3.12 or newer, OpenSSL, Docker Compose, rsync and the existing protected
   compatibility guard. Install the reviewed `infrastructure/compose/promote-compatible.sh`
   once as `/var/lib/nessie-deployment/promote-compatible-v3.sh`, mode 0700.
2. Place the publisher public key in `forgejo-publisher.pub` and the existing
   read-only registry token in `forgejo-registry-pull-token` in that protected
   state directory. Give the token mode 0600. The service creates a temporary
   Docker login for each check.
3. Install `nessie-deploy-main.{service,timer}` under `/etc/systemd/system`,
   run `systemctl daemon-reload` and `systemctl enable --now nessie-deploy-main.timer`.
   Inspect `journalctl -u nessie-deploy-main.service` for the rollout result.
   Interrupted deployments retain `forgejo-pending.json` so the next poll can
   recover a partially updated set of replicas. `forgejo-deployed.json` records
   the successful run and commit.
