# Choosing and establishing a process

Use the simplest process that meets the user's actual app, team, risk and
distribution needs. These are recommendations to assess, not mandatory
changes to every repository. Research date: 15 November 2026; verify live
provider requirements before setup.

## Proposal

Recommend one source-of-truth repository and a repeatable build with pinned
dependencies/toolchains, protected main, required checks and a version source.
Keep release branches only when stabilisation or multiple supported lines
justify them. Establish unique platform build numbers as well as a readable
marketing version. Propose a hotfix path and artifact retention.

Choose GitHub Actions, authorised local machines or their combination based
on existing tooling, cost, private dependency access and signing custody.
GitHub availability does not require moving builds away from the user's
computers. A GitHub connector may lack workflow/release operations: inspect
its catalogue and offer an appropriate connection or authorised tool instead
of assuming it can do everything.

For GitHub distribution, propose draft releases with complete verified assets
and hashes before publication, following
[GitHub release management](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository).
Consider immutable assets/tags under the repository's needs. Propose one
changelog method: reviewed per-PR entries assembled at release, or an audited
candidate-range summary. In both cases filter internal details and check the
complete interval. Never change the user's public-disclosure policy implicitly.

Use beta/test distribution before production where useful. Separate approval
from release timing when coordination matters. Apple's
[release options](https://developer.apple.com/help/app-store-connect/manage-your-apps-availability/select-an-app-store-version-release-option/)
and Google Play's [publishing overview](https://google.play/business/publishingoverview/)
support different controls; do not assume identical behaviour. Recommend
phased/staged rollout when it helps detect problems and define measurable
health/stop criteria with the manager. A first release may have different
requirements from updates.

The proposal includes release-note privacy, current descriptions/screenshots,
signing identity, required tests and user flows, API compatibility, update
delivery, reviewer access and a recovery procedure. If an incompatible API
transition requires an update gate, explain affected versions and coordinate
its implementation before activation. Do not bundle a web deployment into
this agent's scope merely because the app calls that API.

For a weekly or longer cadence, agree a preparation lead time and an exact
timezone/calendar rule. Scheduling and monitoring need a real supported
activation, not a promise to remember. Initial setup should settle routine
authority so normal releases need no repeated approval; retain decisions
for material changes and unexpected review objections outside that scope.

## Implementation brief and rehearsal

Give the chosen coding session the evidence-backed design, exact repository
revision, dedicated worktree, changed components, required checks, existing
secrets/signing references and acceptance criteria. Request a PR and concrete
verification evidence. Do not pass credential contents. Review the result and
follow repository merge rules before selecting a release candidate.

Rehearse the actual supported path using authorised draft/test destinations:
build, sign, install/update, prepare public copy and screenshots, verify API
compatibility, upload, inspect processing and review status, and read back
publication settings. Exercise a failed check, offline computer, expired login
and uncertain upload with safe fixtures when live failure is inappropriate.
No test should publish, revoke credentials or disrupt a real user's app merely
to prove recovery. Record exactly which paths were live versus simulated.

Leave the operating agreement and register linked from the conversation,
with working connection doorways, the next preparation time and precise
outstanding setup. Continue maintenance with the takeover skill. The process
is complete only to the extent its real checks and integrations were verified.
