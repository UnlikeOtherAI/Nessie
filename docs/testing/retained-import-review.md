# Retained history review in Computer Sessions

Status: source-only preparation. The presentation and shared verification fields
are authored; the enrollment/import facade and catalog doorway await the
parent-integrated retained-owner API. Nothing here claims an active grant,
import, UOA verification, source-owner confirmation or rendered journey.

## Home and authority

The home is the existing Computer Sessions tab, through
`ExecutorSessionCatalog`. No separate administration page is introduced.
`retainedIssuerReviewPath(executorId, enrollmentId)` names
`/admin/computers/:executorId?tab=sessions&source=t3&retainedEnrollment=:enrollmentId`.
`retainedImportGrantPath(executorId, grantId)` uses the same home with
`retainedGrant`. Public IDs are navigation hints; each read must check the
current recipient and selected team. They grant no access by themselves.

`RetainedImportReviewDialog` composes the existing `Dialog`, `FormActions`,
`FormError` and `Notice`. It shows computer, source, recipient, team, selected
history and expiry. Exact source IDs and key fingerprint live under Verification
details. The baseline explicitly disclaims original authorship, original
ownership, original-copy evidence and native-binary authenticity. Approval is
prospective permission to export/read/publish this source.

`ExecutorSsoVerificationFields` is extracted from the existing computer access
review. Its existing caller still owns the actual verification request and
response. The retained review will consume the same fields with the retained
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

The source protocol checkpoints are read-only Git evidence until admitted by
the parent. Final composition needs the approved offer-only enrollment API,
UOA verification response, grant review/discovery and server-derived import
source/generation. Do not infer these from native provider rows or ask a person
to type physical identities.

## Qualification request

After parent integration and a serial heavy window, use prepared dependencies
belonging to the qualifying checkout. Export its dedicated `DATABASE_URL`,
`TZ=UTC` and bounded heap settings; run:

```text
pnpm exec turbo run test:ui:retained-import --filter=@nessie/admin --concurrency=1
pnpm lint:translations
pnpm lint:navigation-surfaces
```

The local-only UI gate checks rendered prospective copy, exact public review
links, private verification controls, disabled approval and revocation recovery.
It runs neither in CI nor as proof of UOA or native possession. Compiler heap
remains at most 5120 MiB; test heap at most 512 MiB. No command above has run in
this source-only tranche.

After the facade is integrated, the actual headless journey must start from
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
