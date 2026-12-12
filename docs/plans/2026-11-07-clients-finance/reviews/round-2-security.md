# Round 2 — Security, agents and implementation evaluations

The revised plan closes most round-1 design objections, but three security contracts remain incomplete. These are implementation-planning findings, not claims of a deployed vulnerability. No blocker survives on the evidence reviewed.

Reviewed base aa2ea5e3b3189e58835c1eb71f74cd04d537913e in C:/Users/ondre/.t3/worktrees/Nessie/t3-2446a3c2, branch t3/2446a3c2. Read AGENTS.md, all seven plan files, the round-1 security report and the cross-review dispositions in decisions.md. Applied the Unslop skill retrieved through the GitHub connector. Rechecked the existing CRM create-attempt source for the receipt and actor boundary discussed below. No product code changed, no provider calls or live-account checks ran, and all implementation evaluation boxes remain unchecked.

## Prior-finding disposition

R1-SECURITY-01 is closed as a revised design requirement, with its original factual premise withdrawn: the coordinator established the existing selected-team guard. An optional query filter alone does not establish a leak. SEC-001/002 correctly preserve that guard rather than inventing another resolver.

R1-SECURITY-02 is substantially resolved in design by SEC-003–006, permitted aggregation populations and separate current CRM versus historical Finance evidence. The remaining revocation mechanics are covered by R2-SECURITY-01 below. R1-SECURITY-03 is resolved for field ownership: architecture.md, Party roles and owned fields, provides an actual commercial snapshot allowlist, excludes UOA operator profiles and gates issuance on jurisdictional retention policy. This is not executed legal or access verification.

R1-SECURITY-04 is partially resolved. Exact retry identity, separate CRM/contact/invoice operations, partial batches and uncertain provider outcomes now have concrete cases. Receipt retention and recovery after the original sponsor loses authority remain incomplete. R1-SECURITY-05 is resolved at the interface-contract level: AGENT-001–003 distinguish browser observations from structured worker authority and require authoritative effect evidence. R1-SECURITY-06 is substantially resolved by typed extraction and audit privacy cases; bounded hostile-file processing still needs a release case. R1-SECURITY-07 is partially resolved: execution/delivery checks and rollback preservation are explicit, but retirement of existing same-team client state lacks an observable contract.

## R2-SECURITY-01 — high — Same-team grant retirement has no bounded cache/output contract

Plan evidence: experience.md, Navigation and recovery, retires data after team/identity/binding changes. SEC-011 tests revocation before work and delivery; UI-007 tests switching team or identity. FORECAST-014 covers revoked saved forecast inputs. None explicitly exercises a reader staying signed in on the same team while CRM field access or Finance document access is revoked. The permission matrix establishes independent grants, so a team-generation change cannot be assumed for every such revocation.

Reproduction: a permitted reader opens a GBP 120 invoice, previews its PDF and asks the page assistant to explain it. An administrator removes that document grant while leaving membership and CRM rights intact. The reader stays on the page, opens its cached preview, invokes a previously minted download URL and asks a follow-up that reuses earlier assistant context. A fresh service read can deny correctly while these application-controlled paths continue serving protected evidence. The plan promises current authority without specifying the retirement signal, maximum freshness interval or treatment of stored conversation output.

Recommended decision: define the grant freshness boundary for each application-controlled cache, preview/download capability, queued output and assistant context. Require authorisation on new delivery, scoped caches and a documented retirement mechanism for an already mounted view. Distinguish controllable redisclosure from copies already downloaded to a person's computer; revocation cannot retract those bytes. Specify whether prior conversation messages remain accessible under their own grant or are protected Finance references resolved on read. Do not promise erasure from an external model's past input.

Unchecked evaluation additions:

- [ ] SEC-013 Same-team retirement: keep identity/team/binding unchanged, revoke record and field rights separately, and hold responses at deterministic barriers. Inspect DOM, preview cache, native header, assistant observations and subsequent prompts after the declared freshness boundary. Expect no new protected presentation or model input; preserve permitted historical evidence only under its independent grant. Record the actual retirement event and elapsed bound.
- [ ] SEC-014 Download delivery: mint a preview/download capability, revoke Finance rights, then request it through browser, tool and queued export completion. Expect denial at the supported delivery boundary and no sensitive alert. Test replay and range requests. Record the explicit limitation for bytes delivered before revocation.

## R2-SECURITY-02 — high — Receipt preservation lacks retention and successor-reconciliation authority

Plan evidence: architecture.md, Provider integration, preserves unknown outcomes and immutable payload identity. implementation.md, Migration and rollback, pins original contracts and preserves reconciliation. REC-006 expects eventual reconciliation under current resolver rights. There is no retention floor for receipt identity/tombstones, no payload expiry rule and no stated successor actor policy.

Source evidence: api/src/services/comms/crm-records/create-attempt.ts binds identity to organisation, team, actor and key; rejects non-user actors and mismatched teams; limits pending replay to 23 hours. Its comment distinguishes metadata receipts from expiring encrypted intent. This is a concrete existing CRM boundary, not a reusable permission for another person to replay an old request.

Reproduction: issuer A dispatches an external invoice, the provider commits, and the response is lost. A leaves the team before reconciliation; authorised finance administrator B must settle the unknown operation. Replaying as A would fabricate authority; replaying as B with a fresh key risks a duplicate. If receipt cleanup removes the operation after its replay window, the application also loses the durable duplicate barrier. Preserving rows indefinitely without an evidence/payload retention decision creates the opposite privacy problem.

Recommended decision: distinguish immutable originating attribution from the currently authorised reconciliation actor. Define read-only provider lookup and explicit resolution privileges for successors without transferring original write authority. Retain a minimal non-sensitive operation/key/hash tombstone long enough to prohibit unsafe reuse; specify encrypted payload retention, legal holds and unreadable-key recovery. Unrecoverable evidence must remain unresolved rather than be treated as not applied.

- [ ] REC-007 Sponsor departure: commit then lose the response, remove A, and reconcile as B through the supported interface. Expect one provider effect, immutable A attribution, B resolution attribution and no impersonation or fresh dispatch. Repeat with B lacking provider-read permission: remain explicitly unresolved.
- [ ] REC-008 Retention boundary: expire replay and encrypted intent independently, restart replicas and retry the same key. Expect a retained duplicate barrier or explicit refusal, never a fresh effect. Inspect cleanup output for payload/secret deletion without loss of uncertainty metadata.

## R2-SECURITY-03 — medium — Malicious text coverage does not cover hostile parsing resources

Plan evidence: SEC-009 covers instruction-bearing PDF text and SEC-010 covers logs. OPS-006 bounds CRM/invoice pagination, not uploaded content processing. W06 admits files before W07g adds import review; neither package assigns acceptance for malformed, encrypted, recursively embedded or oversized extraction inputs.

Reproduction: an authorised preparer uploads a small compressed document that expands beyond the parser budget, or submits repeated malformed PDFs. Typed extraction output prevents neither parser exhaustion nor an indefinitely occupied review job. This finding does not allege a specific current parser exploit.

Recommended decision: require existing FileService/parser controls to be identified and verified before enabling extraction. Define accepted types, byte/page/expansion/time limits, isolated processing and a recoverable rejected/unextractable state. Preserve the original authorised evidence without repeatedly retrying a deterministic parsing failure. W06 file linking may ship without extraction; W07g cannot enable extraction until this gate passes.

- [ ] SEC-015 Hostile processing: exercise malformed, encrypted, expansion-heavy and budget-exceeding fixtures alongside a valid document. Expect bounded termination, an actionable state, no active-content execution, no secret/raw-content logs and successful processing of the valid item afterward. Capture resource limits, job transitions and file accounting.

## Remaining release gates

The 92-case register is materially stronger than round 1, but case count is not completeness. Add the five cases above and link each to an owning package. W02 currently lists historical-evidence criteria before document storage exists; treat these as downstream acceptance dependencies rather than claiming W02 alone passes them. W11 must remain alongside each enabled capability, as its dependency cell says, rather than becoming a final security retrofit.

Before P2, settle receipt retention, source-field capture permissions and file-link access. Before issuance or delivery, settle jurisdiction rules, successor reconciliation and grant freshness. Before forecasts, prove current authorised presentation of saved outputs and the declared training-data withdrawal behavior. None of these gates is passed by this review. External provider behavior, real UOA revocation propagation, browser behavior, parsing limits and model-output retention remain unverified.
