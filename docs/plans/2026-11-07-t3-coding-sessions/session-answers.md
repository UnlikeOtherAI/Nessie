# T13 request answers and canonical secret saves

Source checkpoint, 8 November 2026. This implementation is **unqualified and
unbound**. It does not enable a session capability, API route or tool. Its home
remains the shared Dev / computer Sessions detail, reached through the original
request item. T18 owns that visible surface; WebMCP and MCP owners must call the
same admitted broker operation. No second request engine or vault is introduced.

## Implemented source

The public request patch changes the pinned original
`packages/client-runtime/src/state/pendingUserInput.ts`. Custom text retains
whitespace and line endings. Optional unanswered fields are omitted; an explicit
empty optional or cleared initial answer remains empty. Choice values, including
empty values and duplicate translated labels, retain their original meaning.
Own-property draft lookup handles `__proto__`; duplicate question IDs refuse.
The helper is exported as `RequestAnswers` from the existing engine package.

`validateT3RuntimeAnswer` consumes original command/request/item types. It
validates exact thread/request/node identity, pending state, live provider-session
affinity, explicit approval decisions, feedback support, question keys, choice
values, cardinality and attachment-only answers before resolution. It does not
interpret prose or widen permissions. Invoke it on current engine records under
the original writer, before the original atomic dispatch. It is not a lock,
authority grant or replacement receipt book. Approval records lacking explicit
options and provider-specific numeric/boolean forms remain unsupported here.

Native masked forms still hit C05's pre-codec refusal. T04 historical projection
is unchanged; these changes neither reconstruct missing sensitivity provenance
nor unredact retained history. Plans remain original typed artifacts and normal
`sourcePlanRef` turns, outside the request approval union.

The private server modules provide these internal stages:

| Symbol | Input and result | Boundary |
| --- | --- | --- |
| `claimSessionSecret` | Canonical vault authority, exact admitted target, original supplied string, encryption ring → durable metadata claim | Requires the existing command receipt before external I/O; random canonical reference is allocated once. |
| `saveSessionSecret` | Same input → `saved`, claim/Secret/reference IDs, original field ID and answer index | Calls existing Infisical storage. Canonical Secret metadata, audit and saved claim commit together. |
| `reconcileSessionSecret` | Current authority, original claim ID, ring → `pending` or the same saved result | Reads the same vault object and checks the keyed fingerprint internally; no resubmitted plaintext is required. |
| `requireSessionSecretUse` | Current canonical authority, Secret ID → internal metadata | Current personal owner or explicit unexpired user `use` grant; visibility/manage/admin are insufficient. |
| `sealSessionSecretUse` | Same, plus existing encryption ring → internal purpose-bound seal | Rechecks canonical permission and rotation after vault I/O. The broker must fence the one-use offer before publishing this seal. |

`SessionSecretTargetSchema` binds exact executor/environment/command/thread,
request and turn-item IDs, provider session, runtime generation, destination
kind and admitted destination reference, field ID/index and answer index. It
contains no host path, vault credentials, human profile or membership copy.
An arbitrary target object grants no control. The canonical original-session
admission producer must supply it; the route must never accept a client assertion
as that producer. Stable actor UUID, UOA subject, organisation and selected team
are independently retained by the save claim and checked against C04 authority.

The server chooses the personal canonical namespace and a collision-resistant
`SESSION_…` metadata name. Request labels do not select scope, overwrite policy
or vault paths. Value identity uses the existing versioned keyed digest and
canonical JSON serializer, so JSONB key order and key rotation do not change it.
Different values/destinations/ordinals conflict rather than overwrite. Strings
are bounded to 262,144 UTF-8 bytes and are never trimmed.

`InfisicalVault.reconcileSessionPut` uses create and exact-object read only.
It never PATCHes or deletes on uncertain outcomes. A lost POST acknowledgement
can reconcile to saved; unavailable/absent evidence retains the original pending
claim. A saved claim cannot recreate a revoked/deleted Secret. Canonical storage
survives transport cleanup. The vault reader disables imports/reference expansion,
bounds response bytes, checks the returned object name and returns categorical
errors. Raw values never leave that private boundary; sealed output is internal
transport material, never a model/tool result. JavaScript strings cannot be
reliably erased in memory; no lifetime plaintext cache is introduced.

## Required integration before enabling any ingress

1. T01 must land the production metadata schema. The proposed DDL is
   `api/test/fixtures/session-secret-save-claims.sql`; it is **not a migration**.
   Coordinate command-receipt retention and organisation deletion semantics
   before adopting it. No ORM model or production database was changed here.
2. T07/T09 must supply the canonical opaque command claim and original-session
   control admission for the exact request and destination, with current custody,
   epoch/generation and revocation checks. `requireSessionSecretCommand` checks
   an existing receipt and its actor reference; it does not establish target
   admission. No callback-returned boolean is accepted as substitute proof.
3. Bind the original engine `SecretRequests` and pre-resolution runtime request
   port. Canonical save, engine resolution and provider callback delivery need
   separate durable receipts. Save/decline races must claim one original request
   through the engine/broker, not through this field-level save table.
4. T07's sealed lane must claim exactly one offer before disclosure, retain
   unknown outcomes across loss/expiry and prohibit replacement after possible
   consumption. T03C must recheck signed target custody at execute/publication.
   `sealSessionSecretUse` alone does not satisfy these obligations.
5. Bind original reference/file consumers and native masked-field ordinals.
   Prove exact signed Windows owner-only DACLs before writing synthetic values,
   cleanup and failure paths. No new file writer is supplied here.
6. Register the API session-answer routes and the dedicated UI/WebMCP/internal
   and external MCP adapters only after the above lands on the integration base.
   Legacy native answers must use the same canonical save boundary before
   reporting `secret_saved`; existing transport-only tests do not prove that.

## Canonical operation contract for adapters

`api/src/services/t3-session/answers/operations.ts` is a finite-operation inventory,
not runtime registration. All adapters preserve the original input codecs and
exact original operation IDs. `runtime-request.respond` and
`thread.user-input.dismiss` use `orchestration.dispatchCommand`, returning the
original `OrchestrationV2DispatchCommandResult`. `secrets.answerRequest` keeps
`SecretRequestAnswerInput` and original void result, with canonical save and
provider-delivery evidence available separately. The transport's command ID is
required even when the dedicated original secret input lacks one.

Ordinary questions/approvals require current `session.control`; a secret use
also requires canonical `secret.use`. Parent/child shares do not confer control.
WebMCP/MCP inputs and outputs carry canonical references and metadata only.
Raw `answer.secret`, pasted `value` and masked field bodies belong exclusively
to the secure human/provider capture lane before ordinary logging/history.
No generic tool JSON accepts them. Sensitive scheduled hooks, interactive MCP
forms, credential-bearing files and provider configuration remain unbound.

Retries use the same command, actor and exact body. A transport timeout changes
no application identity. `T3AnswerEvidence` keeps save (`not_required`, `pending`,
`saved`, `conflict`), engine resolution and provider delivery independent.
Provider-observed requires resolved evidence; pending/conflicting saves cannot
be promoted to resolution/delivery. Consumers use categorical unavailable states
for the missing producers above, rather than advertising an enabled capability.

## Verification record

Authored: original-source helper and codec/validation fixtures; synthetic
Infisical lost-response, exact-value, conflicting-value, bounded/error and sealed
delivery fixtures; keyed fingerprint and receipt separation fixtures; real
PostgreSQL/C04 authority use-grant fixture. Save-claim PostgreSQL concurrency,
audit-loss recovery and route journeys still need the production schema and
broker binding before their final fixtures can be completed.

Only built-in bounded source generation, Node syntax parsing and Git whitespace
checks ran. No dependencies were installed, no compiler/Turbo/test suite or
database ran, and no server/browser/native/provider session was launched.
The serial qualification request is pending with the parent. No runtime or
manual acceptance is claimed. See the [focused gate](../../testing/secret-session-answers.md).
