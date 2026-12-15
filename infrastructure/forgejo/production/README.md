# Restore automatic production deployment

The build-1 publisher reads Nessie's Git history, Forgejo 15's SQLite database
and artifact store. It publishes the three verified images and a signed source
bundle to the Forgejo registry. The production host pulls the bundle with a
read-only registry account. Jobs started by a pull request have access to
neither host's deployment credentials.

## Build-1

1. Restore the CI runner and the merge queue from the
   [Forgejo guide](../../../docs/standards/forgejo.md#restoring-the-ci-runner).
   The publisher ships the images a merge queue candidate's run saved, once
   `main` has moved to that commit. Check that the `nessie-ci@` timers and
   `nessie-merge-queue.timer` are enabled.
2. Install Node, Python 3.11 or newer, Docker, OpenSSL, GNU tar and Skopeo.
   Under `/opt/nessie-promotion`, preserve the repository paths of
   `infrastructure/forgejo/production/{publish.py,reuse_cache.py,gate.mjs}` and
   `scripts/{deploy-gate.mjs,deploy-gate-request.mjs}`. Keep the tree root-owned.
3. Restore `/var/lib/nessie-production-publisher` with mode 0700. It holds
   the last `published` commit and the RSA `signing.pem` private key.
   On first installation, initialize `published` from the matching SHA tags
   of the running API, worker, admin and web containers. Generate a 3072-bit
   RSA key with `openssl genpkey` under umask 077 and export its public key
   with `openssl pkey -pubout`. Verify the public key fingerprint on both hosts.
   Ensure `/var/cache/nessie-forgejo/verified-production-images` is root-owned
   with mode `0755` (`install -d -o 0 -g 0 -m 0755`); `publish.py` stages up to
   three unexpired verified `publish-images.yml` `refs/heads/main` archives per
   image there with mode `0644`, and CI runner slots mount it read-only at
   `/cache/nessie-ci-verified-images:ro`. Never store reusable images inside the
   runner-writable `/var/cache/nessie-forgejo/local` directory.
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

## Reading the production receipt

Before moving protected `main`, the queue runs `main-rollout-complete.py <current-main-sha>` on build-1. A zero exit status means production has recorded that exact commit and its CI run after checking the running images and public endpoints. A failed rollout, malformed receipt or unavailable host leaves the next merge waiting. The publisher and production timers can finish or retry the current revision while CI checks the next candidate.

On build-1 install the executable at `/opt/nessie-promotion/infrastructure/forgejo/production/main-rollout-complete.py`. Keep these files under the root-only `/var/lib/nessie-production-publisher` directory:

- `rollout-baseline` records the main commit present when this rule was enabled. Set it once at first installation. Preserve it in backups and across restarts and updates. It lets the first queued merge proceed from the pre-existing main.
- `rollout-reader` is a dedicated Ed25519 private key created on build-1 with mode 0600. Install only its public key on production.
- `rollout-host` contains the production SSH hostname or IP. `rollout-known-hosts` pins the matching SSH host key obtained through a trusted production administration session.

On production use the dedicated `nessie-rollout-reader` system account. Keep its home and SSH configuration root-owned. In its authorized key, set `from` to build-1's source IP, use `restrict`, and force the command `/usr/bin/sudo -n -- /usr/bin/cat /var/lib/nessie-deployment/forgejo-deployed.json`. Give the reader exactly that passwordless cat invocation in sudoers. The reader needs no registry, signing or deployment credentials.

To diagnose a waiting merge, run the helper on build-1 with the actual main SHA, then inspect the publisher and consumer journals above. Restore receipt access or correct the failing rollout. Keep the recorded baseline and production receipt intact.
