# HTTP route responsibility and size boundaries

N-39's fifth delivery starts at fourth-delivery commit
`7df77e8567b657d4f01e440c10ae0f5502a4cf4b`, tree
`764f2e7d2095e7cefda39f423b9dad608c5e826d`. It refactors the current agent and
dashboard HTTP responsibilities and removes their unrestricted size exemptions.
The accepted Documents owner is already coherent and 376 physical lines; its
source remains byte-identical and only its stale exemption is removed.

All three named boundaries and the root lint policy follow the existing cap of
500 code lines, excluding blank/comment-only lines. New modules follow the same
rule. No limit is raised, no new exemption is added and other grandfathered debt
is retained. This change adds no capability or UI. Agents, Dashboards and
Documents remain the homes, with their existing actions and consumers unchanged.

## Responsibility and shared state

`agents.ts` preserves the existing registration order. Creation and cloning
belong to `agent-creation-routes.ts`; configuration, appearance, bindings and
activity each have their own named registrar. The private-count registrar
stays at its original position. Existing index, model catalogue, document,
deletion and specialist registrations remain in place.

The owning entrypoint constructs exactly one canonical knowledge-access object
and passes it unchanged to creation, configuration and cloning. Avatar
attachment admission has one owner, `agent-avatar-admission.ts`, shared by the
three existing callers. No provider, access cache or identity source is forked.

`dashboards.ts` keeps dashboard/widget mutations, reads, refresh and history.
Source ingestion/probing/credentials belong to `dashboard-sources-routes.ts`;
snapshots, embeds and grants belong to `dashboard-sharing-routes.ts`. Wire
validators move unchanged into `api/src/contracts/dashboards.ts`.

One `dashboard-route-context.ts` instance is created per registration and passed
to both child registrars. It owns the original request admission, live local
membership read, admitted role, selected-team/UOA authority forwarding, widget
lookup, replay-aware delta publication and safe error mapping. Its closures
retain the same `deps` object. Membership is still constructed per request;
there is no module-global actor, shared request authority or new cache.

`knowledge-base.ts` retains its accepted mutation boundary, revision/version
guards and lazy process-owned spreadsheet context. Its existing creation,
disclosure, space and page-read registrars and shared access instance remain
unchanged. Receipts, publication, CAS, moves and their tests are not reopened.
No held profile/avatar, Agent Store, grant/background or migration contract is
introduced by this extraction. Third/fourth delivery inputs are retained.

## Exact source evidence

The current base owns these direct registrations, not the old 56-route snapshot:

| Owning source | Direct methods/paths | Disposition |
| --- | --- | --- |
| Agents | 15 | Exact callbacks moved into responsibility owners |
| Dashboards | 27 | Exact callbacks moved or retained in the core owner |
| Knowledge mutations | 5 | Entire accepted source retained byte-for-byte |
| Total | 47 | Same method/path set and exact registration/callback source |

Existing child registrars are outside these direct counts; their calls and
ordering are compared too. The source-only command is:

```sh
node scripts/verify-route-boundary-extraction.mjs 7df77e8567b657d4f01e440c10ae0f5502a4cf4b --write
```

It parses syntax without a compiler program, compares all 47 complete
registration expressions and handler text, the 14 shared helper/schema
initializers, callback import bindings, expanded registration ordering, the
unchanged dashboard dependency type and shared context/provider wiring.
It also checks that request helpers remain inside their registration-owned
factory and that the knowledge source bytes match the base. The resulting
[source manifest](../testing/route-size-boundaries-source.json) records exact
base/tree and individual SHA-256 values. These are source-equivalence checks,
not a runtime pass or a general proof about unchanged service internals.

Self-review confirms moved callbacks retain the same imported functions/types,
selected-team/access checks, responses, errors and closure dependencies.
Source ingestion still receives the exact original egress policy, credential
provider and file service. Agent creation/configuration/clone still share the
canonical core writer. No canonical handler was copied from the older donor.
New production modules are at most 358 physical lines.

## Scoped verification

Static checks performed during assembly: source manifest comparison, changed
source/test/script ESLint, all four synthetic 501-code-line rejection checks,
actual root policy lint, whitespace and test discovery. All passed. The
discovery check covers the new API test through the ordinary render-free API
test glob. Root lint now includes the size-boundary regression script, which
also checks the actual lint policy; restoring a named exemption or raising the
cap breaks the negative checks.

After parent review/freeze and resource allocation, the minimal focused gate is:

```sh
pnpm exec turbo run test:route-size-boundaries --filter=@nessie/api --concurrency=1
```

It retains normal `^build`, uncached results and declared database/TZ/hosted
fixture-ring environment. It selects the new 42-endpoint registration/auth
barrier and per-request dashboard context tests, plus existing agent avatar,
selected-team binding and protected creation guard fixtures. These are Fastify
HTTP/in-memory regression cases; they do not claim PostgreSQL or browser
coverage. A changed API source typecheck must retain the normal `^typecheck`
chain. The root static regression command is `pnpm lint:size-boundaries`.

No runtime test, compiler/build/typecheck, Prisma generation, dependency install,
database, browser/native or provider execution was started for this source
checkpoint. The earlier 45-case route gate, API 36-task build, N-60/N-62 receipt
and same-folder gates are not repeated or reused as new-tree proof. Later
accepted fourth-delivery corrections must be integrated before final checks.
Parent owns integration, final exact-tree acceptance, PR and merge.
