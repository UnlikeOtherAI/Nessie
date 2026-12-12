# Retained history review in Computer Sessions

Status: source-only implementation on private parent
`e348c5e800b910a3567d651fea6ddd4e6430a811` and public parent
`c02b036a9f49058d4bcb4def352288515072d604`. The private indexed executor pin
remains `7bfc7da24ecc5908004c367e6f21121ad3c83bd8`. Discovery, enrollment,
UOA verification/approval, import request, reload/status and revoke now call
the admitted T05 APIs. No active grant, successful import, UOA ceremony,
source-owner confirmation or rendered journey has been qualified.

## Home and authority

The home is the existing Computer Sessions tab, through
`ExecutorSessionCatalog`. No separate administration page is introduced.
`retainedIssuerReviewPath(executorId, enrollmentId)` names
`/admin/computers/:executorId?tab=sessions&source=t3&retainedEnrollment=:enrollmentId`.
`retainedImportGrantPath(executorId, grantId)` uses the same home with
`retainedGrant`. Public IDs are navigation hints; each read must check the
current recipient and selected team. They grant no access by themselves.

All and T3 lists expose Import T3 history. On a concrete computer it selects
T3 and mounts `RetainedImportPanel`; global lists open the existing computer
index in a shared Dialog, with an independent `retainedComputers` cursor prefix.
The selection leads to the same Computer Sessions home. Deep links open their
review directly and re-read the exact ID, including records outside discovery's
bounded page. The list never gates source permission on computer administration.

The panel reads genuine computer labels and current UOA-backed team/profile
display. There is no trusted environment label in issuer offers, so it names a
retained T3 source and shows its exact environment reference, without inventing
a source name. All immutable source references and the fingerprint remain
available in the review details.

`RetainedImportReviewDialog` composes the existing `Dialog`, `FormActions`,
`FormError` and `Notice`. It shows computer, source, recipient, team, selected
history and expiry. Exact source IDs and key fingerprint live under Verification
details. The baseline explicitly disclaims original authorship, original
ownership, original-copy evidence and native-binary authenticity. Approval is
prospective permission to export/read/publish this source.

The four ordinary mutation callbacks pass only their declared input to the
transport and explicitly supply the initiating team-content cancellation signal.
React Query's mutation context is not a transport-options object. A team change
during the transport's internal discovery/read therefore aborts before its write.
The combined Maxis admin prerequisite build and scoped admin typecheck passed
after this composition correction; rendered and genuine approval journeys remain
separate gates.

`ExecutorSsoVerificationFields` is extracted from the existing computer access
review. Its existing caller still owns the actual verification request and
response. The retained review consumes the same fields with the retained
owner's actionDigest-bound UOA verification route. No browser event or boolean
is proof of human presence. Native key possession moves an enrollment from
pending-local to pending-human; it never approves it.

Affirmative approval and UOA code inputs carry `data-nessie-private`; generic
page automation must refuse these descendants as well as semantic approval
operations. The native source-owner confirmation is outside browser authority.
UOA remains the human/profile/team authority. This surface creates no server
identity store and stores no code, proof or token in URLs or browser persistence.

## Tool composition seam

WebMCP and internal/external MCP registration belongs to the dedicated tool
workers. They should use the canonical retained-owner discovery, request,
status and revoke handlers. All are finite and no-store, with current grants
checked per call. Request retries reuse the exact requestId and immutable input;
a timeout is an unknown outcome, never an active permission.

Tools can link to the existing review paths above. They cannot start or submit
affirmative human approval, enter verification codes, supply local consent,
or turn pairing/computer administration into source ownership. Opening a review
does not perform its action. The eventual UI facade supplies current executor,
source and selected-team context; registrations must retire with that context.

`admin/src/facades/executors/retained-import-transport.ts` exports
`createRetainedImportTransport(api, executorId)` and `RetainedImportTransport`.
Its eight finite methods are discover, requestIssuer, readIssuer, revokeIssuer,
requestImport, listGrants, readGrant and revokeGrant. Inputs and responses use
the canonical schemas. Scalar IDs are bound to the current computer through
reads; replies must match the requested identity, immutable source/selection
and generation. DELETE receipts are parsed. Verification and approve are
separate human-only mutations in `useRetainedImport`, excluded from that
tool-facing transport. Tools must project safe review metadata rather than
returning full native challenges, public keys or nonces.

Queries use `executorKeys.retained(generation, executorId)` with finite reads,
zero cache retention after unmount, no placeholder data and foreground-only
five-second refresh. Failed reads hide cached controls. Account/team changes
retire the facade and mount a new panel. All mutation outcomes, including an
uncertain response, invalidate retained reads and the session catalog. The
human code is memory-only, excluded from DOM automation, cleared on submission,
status change, failed review read and unmount.

An uncertain enrollment retry reuses its original offer/requestId. An import
review fixes its requestId, explicit whole-source selection and expiry before
submission; retry sends that exact input. Enrollment expiry caps the requested
import lifetime. The API supplies source identities and captureGeneration.
Grant status never implies catalog publication or a live read lease. The review
shows original thread/project IDs for existing explicit-selection grants; new
UI imports currently offer whole-source scope only. Creating selected imports
requires the admitted original catalog selector, not typed or inferred IDs.

Worker20 owns the narrow outer catalog ref/`useRetainedImportSiteAgent` hunk,
with non-sidebar concrete computer and All/T3 scope; it must invalidate the
retained generation key. Worker21 owns safe shared tool definitions and moving
the pure navigation helpers to the public protocol. Those follow-up commits
remain parent composition dependencies, not sibling changes cherry-picked here.

## Qualification request

After parent integration and a serial heavy window, use prepared dependencies
belonging to the qualifying checkout. Export its dedicated `DATABASE_URL`,
`TZ=UTC` and bounded heap settings; run:

```text
pnpm exec turbo run test:ui:retained-import --filter=@nessie/admin --concurrency=1
pnpm exec turbo run test:session-catalog --filter=@nessie/admin --concurrency=1
pnpm lint:translations
pnpm lint:navigation-surfaces
```

The local-only UI gate checks rendered prospective copy, exact public review
links, private verification controls, disabled approval and revocation recovery.
The catalog unit gate adds transport fixtures for exact retries, source-less
import requests, mismatched computer/review identities, inconsistent selections
and revoked receipt parsing. These do not prove UOA or native possession. The
UI gate stays local and outside CI. Compiler heap
remains at most 5120 MiB; test heap at most 512 MiB. No command above has run in
this source-only tranche.

The local `pnpm --filter @nessie/admin test:e2e:retained-import` journey takes
`RETAINED_IMPORT_URL`, `RETAINED_IMPORT_STORAGE_STATE`,
`RETAINED_IMPORT_REVISION` and `RETAINED_IMPORT_EVIDENCE`. It opens a real
current-recipient enrollment/grant review, reloads the same exact ID, inspects
private approval boundaries and verifies recovery from an aborted read without
substituting successful data. It starts no services, performs no approval and
records only status/outcomes, never challenge/proof/code material. It is authored
and unrun. Run it on the admitted app only after the serial window is granted.

The complete manual journey must start from
Computer Sessions, discover a real source offer, request enrollment, reload
pending-local/pending-human, and inspect denial, expiry and retry. A real human
must perform UOA verification and the separate protected local confirmation;
automation must not enter those codes or click affirmative approval. Verify
active and revoked status through the canonical read, then source publication
through the actual catalog. Imported history must retain original grouping,
archives and nested doorways when the real producer is admitted.

Capture matching actual Before/After states at 1280 and 390 px. Include the
review, pending local handoff, denied/retry and revoked states that visibly
change. Store screenshots outside durable user state and outside Git. Live
flows and screenshots remain pending; no canned T3 rows qualify them.
