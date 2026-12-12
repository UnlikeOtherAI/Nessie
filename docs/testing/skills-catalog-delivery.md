# Skills and app curation delivery evidence

This record covers the 13 October 2026 implementation of
[the agreed plan](../plans/2026-10-13-skills-and-app-curation.md).
The scoped server gates passed. Protected Nessie integration requires the
twelve repository checks; local browser suites remain outside CI.

## Delivered surfaces and boundaries

The existing Advanced Skills page owns platform maintenance: category editing,
search, pinned repository import, source and licence details, immutable check
records, endorsement and exact checked publication. The existing Documents
editor, history and navigation serve skill bundles.

Each readable agent has a Skills tab, with doorways from About and Access.
Each skill has one switch, “Fin can use this”, saved when pressed, and once on a
second, “Read it at the start of every task”; Nessie's defaults are switches
already on, marked “Added by Nessie”. The policy keeps its mode: all published
skills by default (any one can be switched off), or an explicit selected list. A checked published
Unslop release enables the inherited default. Withdrawn required instructions
remain visible and block admission until repaired or excluded; a draft that
has never been published does not block agents. Built-in agents are read-only.
External MCP bridges explain that they cannot load these instructions.

Platform superusers edit catalogue apps in a small dialog on the existing app
detail page. Source, exact-content endorsement and exact-content check evidence
remain separate facts behind the four displayed classifications. Members and
organisation administrators cannot edit global content or forge check status.
Saved candidates survive reopening, and registry refresh preserves intentional
clears and owned edits. Changed advertised instructions revoke old evidence.

Checks use the existing attributed Ledger Jev protocol with structural checks,
per-document and whole-bundle review, complete input bounds and fail-closed
results. Durable leased jobs resume unit progress and fence late writes.
Instructions never grant tool or identity authority. Run admission freezes
exact releases and intersects delegated access; subsequent restrictions and
withdrawals remain effective.

## Public corpus and observed import

[UnlikeOtherAI/nessie-skills](https://github.com/UnlikeOtherAI/nessie-skills)
contains 56 substantive community adaptations across eight categories. Its
first [pull request](https://github.com/UnlikeOtherAI/nessie-skills/pull/1)
merged as `82233671dc62d2d47540e727f75f93b1c1aeb386` after structural CI.
Every manifest instruction hash was independently compared with its Git blob.
The corpus retains pinned source paths, authors, MIT or Apache-2.0 licences and
modification notices. Third-party material is labelled community content.

An actual HTTPS import of that merged commit into the exclusive migrated
`nessie_skills_catalog_20261013` database produced 56 drafts. All 56 preserved
full licence copies, passed structural inspection and fit the complete Jev
request protocol. The largest snapshot was 17,462 UTF-8 bytes. A second import
retained all 56 rather than replacing existing slugs. No semantic result was
forged: the protocol-size probe deliberately stopped before a model response.
Zero real Jev evaluations and zero publications occurred during this import.
This test database is separate from local and hosted user data.

The initial public manifest has zero app entries. The repository documents the
future app-manifest contract; this release edits apps already in Nessie's
catalogue and imports skill bundles. It does not claim public app import or
executable MCP server contributions.

## Verification and remaining prerequisites

All local work ran on Windows Maxis. A dedicated Postgres database in its
Fedora VM supplied server coverage through an SSH tunnel. No native component
changed, so native builds were outside the local verification scope.
A populated pre-change database upgraded through the additive migrations,
preserving category bytes, release pointers and instructions without inventing
check evidence.
The category-column contract is registered in the deploy-incompatible migration
manifest. Deployment must drain previous API/worker replicas before migration;
the existing deploy workflow supplies the deliberate maintenance gap. The
staging-table cleanup completes within that same window. Immutable migration
files were retained, rather than rewriting an already applied migration.

The final focused server runs exported the exclusive `DATABASE_URL`, UTC and
the documented test encryption ring, with Turbo concurrency one. Every test
below passed, with zero skips:

| Scope | Passing tests |
| --- | ---: |
| Runtime content-review protocol and decisions | 37 |
| Knowledge categories, publication and agent policy | 9 |
| Complete MCP advertised-content listing | 21 |
| MCP app capture, invalidation and registry ownership | 46 |
| Portable Agent Store skill policy | 6 |
| Worker checks, admission, prompt and catalogue tools | 56 |
| API Skills, policy, import, clone authority and boot | 39 |
| API app curation and failed-discovery regression | 1 |
| Existing Agent Store regression after detector extraction | 200 |

The worker build and integrated admin typecheck also passed. The populated
upgrade and real 56-bundle HTTPS import were additional integration probes.
The public repository's 29 validator tests passed in its own green CI run.
The complete admin unit suite passed 2,556 tests with no skips; rendering and
browser suites remain separate local checks.
The focused API gate includes the existing generic-policy clone regression;
its in-memory route fixture models the new default policy persistence. Agent
page unit expectations include the Skills doorway for built-in and ordinary
agents, retaining their existing to-do and specialist visibility rules.

Headless Chrome journeys exercise the actual router, shared navigation,
Documents reader and authenticated shell with isolated API transports. Skills
management and app curation passed at 1280 and 390 pixels. Agent policy and app
editor journeys passed all seven UI locales at those sizes. Browser states use
synthetic check responses; server gates separately exercise persisted authority,
digest, revision and release boundaries. UI suites remain outside CI. Durable
screenshots are saved outside removable worktrees. Astra supplied an independent
code/UX audit; the orchestrator inspected desktop and phone screenshots. The
UI skill's requested Opus model was unavailable.
The final audit corrected unsigned-review construction and stale app evidence
after failed same-configuration discovery. Policy conflicts now offer Reload
latest while keeping draft choices; phone errors remain on the form so a
duplicate generic toast cannot cover Save. Both server regressions and the
headless conflict/leave journeys exercise these boundaries.

Real Jev adversarial/benign evaluation is blocked by absent local Ledger and
UOA signing/linked-identity configuration. Deterministic protocol tests do not
substitute for that evaluation. An attributed platform superuser must run it
and review each imported candidate before publication. Existing releases are
not retroactively labelled checked, and no candidate is automatically loaded.

App check evidence requires complete globally publishable advertised content.
Explicit unauthenticated public HTTP/SSE capture is supported. Authenticated
account metadata stays private; missing prompts or incomplete discovery leave
the candidate blocked. The dialog explains that prerequisite and retains edits.
Check status means the named exact snapshot passed the named rubric, rather
than a general safety guarantee about the server or future content.
