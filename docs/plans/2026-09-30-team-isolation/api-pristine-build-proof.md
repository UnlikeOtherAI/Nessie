# API pristine bootstrap build and native proof

The five mandatory bootstrap tasks, `test:process-control-isolation` and
`test:team-isolation-auth` depend on `^build`. Their actual Turbo graphs include
both `@nessie/mcp-manage#build` and `@nessie/team-admin#build`; a pre-existing
package distribution directory is not a test prerequisite.

On 2026-10-01, `scripts/ci-pristine-bootstrap.mjs` completed all five profiles
against committed baseline `06c79085636130b7c70d5d19958b9d7db0bdc66c`.
Each profile received a different protected database, login prefix, signing key
and audience, replayed all 546 committed migrations in lexical order, and
passed all five restricted-login catalogue checks before the Turbo child ran.
The children did not receive the provisioning administrator or another fixture.

| Profile | Native assertions | Result |
| --- | ---: | --- |
| First owner and real setup HTTP flow | 11 | Passed |
| Sequence allocation and observed lock ordering | 3 | Passed |
| Unsupported origins and permanent invalidation | 4 | Passed |
| Original issuing BOOT lifetime | 3 | Passed |
| Offline installation mode and operational readiness | 6 | Passed |

All 27 assertions passed, with zero skips. Every profile's actual dry graph
independently contained both required package builds. The runner finished with
exit 0; a subsequent read-only check found zero other connections in each of
the five owned databases, and closed its own clients.

This verifies the committed bootstrap producer and its mapped dependency graph.
It does not establish full API compilation, Voice323 credential rotation,
historical ownership upgrade, configured-source producers, notification delivery
or backend deployment. Those checks and limitations remain separately tracked.
