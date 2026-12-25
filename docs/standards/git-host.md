# Git host: GitHub

Nessie's `origin` is <https://github.com/UnlikeOtherAI/Nessie>. build1, which ran
Forgejo, the merge queue, CI and automatic deploys, went offline and was replaced
as the Git host on 25 December 2026.

## Remotes

```sh
git remote set-url origin https://github.com/UnlikeOtherAI/Nessie.git
git config --local --unset-all remote.origin.pushurl
git remote -v
```

The SSH form `git@github.com:UnlikeOtherAI/Nessie.git` works too. Remove any push
URL that points at `195.242.153.21` or `build1.unlikeotherai.com`: with one left
in place, `git push` reports failure even when GitHub accepted the push. Check
`nessie-computer` clones for the same leftover.

## Branches that started on build1

The GitHub repository is public. Its `main` was rebuilt from a scrubbed copy and
has no common ancestor with build1's `main`. It contains everything merged on
build1 up to pull request 289.

Never push a build1-based branch to GitHub, and never merge or rebase the two
histories together. Either one publishes files that were removed on purpose:
`web/.env.production`, `docs/evidence/`, `docs/deployment/agent-mail-aws.md`, and
production traces in `docs/testing/`.

Check which history a branch is on before you push:

```sh
git fetch origin main
git merge-base HEAD origin/main
```

A commit hash means the branch is safe to push. No output means it is on the
build1 history. Move the work by cherry-picking only its own commits:

```sh
git switch -c <new-branch> origin/main
git cherry-pick <first-commit>^..<last-commit>
git diff --stat origin/main...HEAD
```

Read the file list from the last command and confirm none of the removed files
came back.

## Pull requests and checks

Open pull requests with `gh pr create --repo UnlikeOtherAI/Nessie --base main`.
Do not merge your own pull request.

The CI and Deploy workflows on GitHub are disabled, so pull requests get no check
results. Run the checks through Builderella and record them on the pull request.
