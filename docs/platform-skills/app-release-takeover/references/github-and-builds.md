# GitHub, builds and coding sessions

Research checked 15 November 2026. Verify provider capabilities before use.

## Repository and release

Keep the established branch/version strategy. For a simple app without parallel
supported lines, a protected main branch and an exact release tag may suffice.
A short release branch is useful when stabilisation must continue independently
of new development. Do not impose GitFlow or create a branch per scheduled wake.
Read applicable repository rules before editing, merging or publishing.

Collect merged changes between the actual previous release and candidate;
include cherry-picks and exclude unreleased work. Draft notes using the existing
convention. GitHub's [generated release notes](https://docs.github.com/en/repositories/releasing-projects-on-github/automatically-generated-release-notes)
and `.github/release.yml` can group PRs, but generated text still needs the
public-copy review. PR labels are evidence, not a privacy classification.

Prepare a draft release on the exact verified commit/tag, attach the complete
asset set, inspect downloaded hashes, then publish under the saved authority.
GitHub [immutable releases](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases)
lock tags and assets after publication and provide release attestations; title
and notes remain editable. Check whether this setting is enabled and whether
the repository wants it before changing it. Never overwrite a released binary
or move a published tag. A corrected binary needs a new release identity.
See [release management](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository).

For retries, look up the exact tag/release, asset names and hashes, workflow
attempts and provider receipts first. Do not rely on a mutable `latest` pointer
to choose a candidate. A successful API response alone is not proof that the
correct release and bytes are publicly downloadable.

## Builds and implementation

Use the user's authorised machines and existing release tooling. Apple builds
need a suitable Mac; choose other hosts by their actual toolchains, signing
custody, availability and workload. Do not embed the developer's own hostnames
or signing accounts into a reusable procedure. Check capacity and free disk.
Keep builds outside other agents' worktrees and persistent user state outside
disposable checkouts. Preserve established app identity and signing keys.

Discover the available Claude/Codex session interface, provider and model.
Start or resume a session only through its supported operations and grants.
Each brief states the app/repository, exact starting revision, dedicated
worktree, owned change, release-policy constraints, required tests and manual
flows, expected artifact paths/hashes, PR destination and return conditions.
Never include raw credentials or authorise broader publication by implication.
Review returned commits and evidence before integrating them. A session being
finished is not proof that its tests or store submission succeeded.

Keep build, signing and publication logically distinct. Record unsigned source
provenance and signed artifact hashes. Test installation and upgrade using the
exact signed candidate wherever possible; if the store re-signs or transforms
it, verify its corresponding test-track build and record that distinction.
Promote tested artifacts instead of silently rebuilding different bytes.

Where GitHub Actions is used, apply its [secure-use guidance](https://docs.github.com/en/actions/reference/security/secure-use):
least-privilege tokens, reviewed immutable dependencies, protected signing
environments and short-lived identity where supported. Do not expose release
credentials to untrusted PR code or run such code on signing hosts. Preserve
required reviews; autonomous mode never disables repository protection.

Serialize publication per app/channel using the existing release system.
GitHub [concurrency](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#concurrency)
is not a general FIFO queue; inspect its current semantics before adopting it.
Do not cancel an in-flight publication merely because a new request arrived.
Unknown external effects must be reconciled before the next attempt.
