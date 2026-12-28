# Human T3 execution-key enrollment

Home: **Computer → Sessions → T3 execution permission**, under All or T3 for
one selected computer. `executionKeys=1` and `executionEnrollment=<exact ID>`
restore the list and review. The sidebar and global catalog do not invent a
selected computer. Human enrollment is excluded from WebMCP, MCP and generic
page clicks. The private DOM fence includes the portal footer and the existing
`ExecutorSsoVerificationFields` controls.

`@nessie/schemas/t3-session/execution-issuer` supplies strict browser-safe
enrollment/approval inputs, current offer/review arrays (at most 64), and
cross-field enrollment/key/executor/origin checks. Descriptor and challenge
schemas come from the existing protocol. No server imports, source authority
copies, signing keys or local proof factories enter the browser. A pending offer
is metadata. An active enrollment does not assert source or execution readiness.

`createT3ExecutionIssuerTransport(api, executorId, lifetime, context?)` uses the
normal authenticated `ApiClient`. All operations are finite. The server owns
fresh undelegated UOA, private-owner, selected-team and epoch/revision checks.

| Human action | Canonical HTTP operation | Input/result and retry |
| --- | --- | --- |
| Find requests | GET `/api/t3/execution/issuer-offers?executorId=…` | Current owner-visible offer array; explicit read retry |
| Return to permissions | GET `/api/t3/execution/issuer-enrollments?executorId=…` | Own review array including expired/revoked; explicit read retry |
| Request | POST `/api/t3/execution/issuer-enrollments` | `{offerId,requestId}`; preserve request ID after uncertain delivery; list/read to reconcile |
| Review | GET `/api/t3/execution/issuer-enrollments/:id` | Exact descriptor/challenge/status; no inferred readiness |
| Verify | POST `/:id/verification` | Canonical action-bound UOA challenge after native proof; human-only |
| Approve | POST `/:id/approve` | `{keyId,ssoVerification}`; fresh read before/after; clear code and mutation state after submission; never automatically retry a code |
| Revoke | DELETE `/:id` | Exact review, monotonic revocation; two-step human confirmation; read after uncertain delivery |

The browser captures selected-team generation and dialog lifetime. Changes
retire late successes and errors. Mutation preflights must finish in the same
scope before POST/DELETE; writes receive the combined AbortSignal. Cancellation
after dispatch does not establish whether the server committed. Settled outcomes
invalidate permission/catalog reads; automatic retries are disabled. No durable
identity/approval material is stored. The request map lasts only while the list
is mounted. It drops expired offers and retains the request ID of a live offer
even when a discovery refresh temporarily omits it. Returning owners use the
canonical enrollment list.

Pending-local directs the person to the protected Nessie Computer dialog; the
page cannot confirm it. Details show exact key/enrollment/origin/release/service
references, without nonce, public key or proof bytes. The canonical server binds
verification to actionDigest, never a browser-generated consent token.

## Parent qualification

Exercise offer rotation in the same open dialog. Submit two rapid clicks and
verify one POST. Drop its response, temporarily omit the offer from discovery,
then restore it and verify the retry sends the same request ID. After 64
distinct attempts have expired, verify a newly discovered offer still submits.

SOURCE/TINY: fixtures and journeys are authored but unrun. Builtin non-evaluating
syntax probes do not qualify TSX, types, authority or installed execution.
The parent-integrated GET routes now call the canonical owner-list producers.
Both refresh the current actor before the selected-team/private-owner checks;
offer discovery also checks the configured public origin. Server and browser use
the same shared enrollment and approval input schemas. Authentication and strict
query-boundary fixtures include both list routes; execution remains unqualified.

Use the serial Maxis lane with at least 12 GiB free, concurrency 1, compiler
heaps at most 5120 MiB and test heaps at most 512 MiB. Export the dedicated
`DATABASE_URL` and `TZ=UTC`, then run:

```sh
pnpm exec turbo run test:session-catalog --filter=@nessie/admin --concurrency=1
pnpm exec turbo run test:ui:execution-issuer --filter=@nessie/admin --concurrency=1
pnpm lint:translations
```

Root owns schemas/admin typechecks and canonical API/authority tests. Unit
fixtures use the real client/transport with controlled HTTP: exact targets,
same-ID retry, denied reads, page/team retirement during preflight and after
dispatch, and post-approval revocation. Local-only UI tests verify native-pending,
code/expiry gating, private DOM and revocation confirmation. Synthetic fixtures
are never protected proof.

Enable the local presentation entry with `NESSIE_EXECUTION_ISSUER_E2E_FIXTURE=1`
(absent from ordinary bundles). Supply an isolated fixture server and set
`EXECUTION_ISSUER_FIXTURE_URL`, `EXECUTION_ISSUER_EVIDENCE` outside the checkout,
and `EXECUTION_ISSUER_REVISION`; run `pnpm --filter @nessie/admin
test:e2e:execution-issuer-render`. It captures 1280/390 px pending-local,
pending-human, code, active, expired, revoked, revoke-confirmation, error and busy
states. It calls no API and performs no genuine approval.
For each of `?status=active`, `?status=expired` and `?status=revoked`, expect
**T3 permission status**, the exact outcome, **Studio PC**, **Design**, the
expiry and the permission's scope. Expand verification details to inspect the
references. The footer says **Close** and offers no approval. **Close** only
dismisses the review. A pending request still offers **Cancel**. The separate
web revocation confirmation retains **Cancel** and **Confirm revocation**.
The read-only states in this fixture do not prove that a task can run.

Use **Permission expires** only on an active review. The permissions table
labels its date **Original permission expiry**. Inactive reviews use the same
label, including when revocation precedes the original date. For both pending
states, show **Approval deadline** from the request alongside that date.
Add `&clock=deadline` to each pending fixture. At five minutes both should say
expired, retain both dates and offer no approval. The active fixture is still
active then. At `&clock=expiry` (24 hours) it expires and a revoked row stays
revoked. The permission list and review use the same effective status.

For the installed iOS and Android screens, use the tablet-native fixture with
`ADMIN_NATIVE_FIXTURE=1`, `CLIENTS_NATIVE_FIXTURE=0` and
`ADMIN_NATIVE_COMPUTER_RECOVERY=execution`. In **Computers → Studio PC →
Sessions → T3 execution permission**, open the approved, expired and revoked
rows in turn. Each shows the status heading and scope, with **Close** returning
to the list. Check the computer, team, expiry and service details. The fourth row
is a timed-out request. Expect expired in both list and review, a past approval
deadline and an original expiry 23 hours and 55 minutes later. No request
or verification is needed. The fixture has no offers and refuses changes.

The 390px context enables actual touch/mobile emulation, checks the shared 44px
control targets and scrolls the last action into view. A CSS-only preview resize
does not establish those touch-media behaviors.

The real-app journey takes `EXECUTION_ISSUER_URL` (an exact existing review),
`EXECUTION_ISSUER_STORAGE_STATE`, `EXECUTION_ISSUER_REVISION` and
`EXECUTION_ISSUER_EVIDENCE`; run `pnpm --filter @nessie/admin
test:e2e:execution-issuer`. It reads actual state, checks reload and read-outage
recovery, and actively blocks enrollment writes. It cannot request or enter
genuine UOA codes or perform native confirmation.

Manual journey still required: current selected-team private owner discovers
the installed service offer, requests once, confirms in the genuine protected
native dialog, completes fresh UOA verification, observes canonical approval,
reopens the review, revokes, and observes subsequent execution denial. Cover
nonowner denial, expired offer/challenge/code, epoch/revision change, UOA outage,
account/team/route change and uncertain delivery. Root selects and qualifies the
exact upgraded signed executor. This admin tranche makes no native claim.

On Maxis, the presentation runner passed all nine states at both 1280 and 390px
against private `af54c52b7e14fe022b2ff4101a27e34408279047` and public
`bb529f3e8006b35dd555eacc624419d11a2ee44f`. The phone run used touch emulation;
every button/input met the 44px target and the final actions remained reachable.
Evidence is outside Git under
`D:/BuildArtifacts/nessie/t3-7a4698a9-verification/issuer-render-touch-af54-bb529`.
These synthetic states do not establish real approval, revocation or native
execution. The UI-design skill's Opus screenshot review remains unrun because
T3 reported Claude Code unauthenticated.

Compare the base Computer/Sessions page with the new doorway at matching
widths/theme. Mark new dialog states
“no prior equivalent” beside their After images. Screenshots stay outside Git
and go in the parent's final PR after actual verification.
