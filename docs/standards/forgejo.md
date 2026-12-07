# Forgejo: pull requests, checks and deploys

Since 6 December 2026, pull requests open, get reviewed and merge on Forgejo at
<https://build1.unlikeotherai.com>, not on GitHub. The `UnlikeOtherAI` GitHub
organisation dropped to the free plan during a payment dispute and GitHub
Actions stopped starting any job, including jobs for self-hosted runners. Every
repository workflow is disabled.

GitHub still receives every push as a second copy. When the new
`UnlikeOtherAIUK` GitHub organisation exists, that copy moves there.

## Remotes

Set `origin` to fetch from build1. Push branches to build1 first and to
the GitHub mirror second. Each developer registers their own public SSH key on
build1 and checks the Forgejo username in the SSH greeting. Use your configured
SSH alias if your computer has keys for multiple Forgejo accounts.

```sh
git remote set-url origin ssh://git@195.242.153.21:2222/UnlikeOtherAI/Nessie.git
git config --local --replace-all remote.origin.pushurl "$(git remote get-url origin)"
git remote set-url --add --push origin git@github.com:UnlikeOtherAI/Nessie.git
git remote -v
```

Use your existing authenticated GitHub URL if the mirror uses HTTPS.

`nessie-computer` uses the same layout with its own repository path. When either
host refuses a push, `git push` exits non-zero even if the other host accepted
it. Read both results before you retry.

## Pull requests with `fj`

Use `fj` with the explicit host and repository. Check which Forgejo account
your CLI uses before opening or merging a pull request.

```sh
fj -H build1.unlikeotherai.com pr create -r UnlikeOtherAI/Nessie \
  --base main --head <branch> --body-file <file> "<title>"
fj -H build1.unlikeotherai.com pr view UnlikeOtherAI/Nessie#<n>
fj -H build1.unlikeotherai.com pr view UnlikeOtherAI/Nessie#<n> comments
fj -H build1.unlikeotherai.com pr merge UnlikeOtherAI/Nessie#<n> -M merge -d
```

The `gh pr` commands and T3's GitHub pull request tools do not apply to these
pull requests. Put the Forgejo link in your handoff instead.

A merge on Forgejo exists only on Forgejo until someone pushes it. After you
merge, copy `main` to GitHub:

```sh
git fetch origin refs/heads/main
git push git@github.com:UnlikeOtherAI/Nessie.git FETCH_HEAD:refs/heads/main
```

## Checks

No GitHub check runs or reports. Run the focused checks for your change through
Bella, as [testing](testing.md#verification-scope) describes, and list what ran
and what did not in the pull request. Nothing blocks a merge automatically, so
a pull request is ready only when its description shows its verification.

## Deploying production

The Deploy workflow cannot run. build-1 builds the three production images and
the production host pulls them from Forgejo's container registry:

1. On build-1, update `/srv/build/nessie` to the `main` commit and run
   `/srv/build/build-images.sh`. It pushes
   `build1.unlikeotherai.com/unlikeotherai/nessie-{app,admin,web}:<sha>`. The
   private Git dependencies read through a GitHub token staged in
   `/run/nessie-build`, which a reboot clears.
2. Sync a clean checkout of the same commit to `/srv/nessie` on the production
   host, with the excludes in `.github/workflows/deploy.yml`.
3. On the host, sign Docker in to `build1.unlikeotherai.com` with the read-only
   registry token, then run
   `NESSIE_IMAGE_REPO=build1.unlikeotherai.com/unlikeotherai/nessie NESSIE_IMAGE_TAG=<sha> bash /var/lib/nessie-deployment/promote-compatible-v2.sh /srv/nessie`.
   Sign Docker out afterwards.

The host keeps its secrets in its own `.env`. The promotion is still the
health-gated rollout in [redeploying](../deployment/redeploying.md), including
its migration drain and public endpoint gate.
