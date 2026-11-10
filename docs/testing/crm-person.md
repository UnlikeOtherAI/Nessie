# Person overview and journal

The person summary, DeepCRM journal and relationship context use the CRM schema,
API and admin packages. Run `pnpm exec turbo run test:crm-journal --filter=@nessie/api` with
the native employment-link policy check included (no mapping, protected direct
field, hidden/derived references, required unlink and existing-employer refusal),
`DATABASE_URL` exported, `pnpm lint:translations`, and
`pnpm --filter @nessie/admin test:e2e:crm-person` headless. The journey enables
`NESSIE_CRM_PERSON_E2E_FIXTURE=1` to read workspace sources in Vite and uses
HTTP fixtures; the flag does not add a production route or an auth override. Manually create a note and interaction, reload, link a related record,
create and reschedule a follow-up, observe its in-app reminder and reopen it,
and switch teams to check isolation. Capture the changed desktop and phone
states against the base revision; CI does not run this browser journey.


Record lifecycle coverage uses `pnpm exec turbo run test:crm-recovery
--filter=@nessie/api --filter=@nessie/schemas --filter=@nessie/admin --concurrency=1` with an isolated
`DATABASE_URL`, including native state contract/refusal tests and the PostgreSQL
human-route test. Run `pnpm --filter @nessie/admin test:e2e:crm-recovery` headless
for desktop/phone Delete, Cancel, Deleted directory, reload, Restore, retained
native confirmation, policy approval/refusal, stale version, unknown response
reconciliation and restore conflict. Timeline note doorways reuse the same
record detail. The business journey creates a record, reloads, edits it, then
deletes and restores it through its directory. Close retains a native confirmation;
reconciliation refuses a read from a replacement native authority.
HTTP fixtures prove UI behavior, not deployed DeepCRM mutations.
Capture matching base/final active detail, directory and Timeline states;
new delete/restore/unknown states have no base equivalent. Keep screenshots
outside the checkout and upload them as paired PR attachments. Live acceptance
must separately record provider revision, every created UUID, actual agent
save/readback and human soft-delete/restore results through supported flows.
The local-only `node admin/e2e/crm-recovery/docs.mjs` captures the changed CRM
and outreach guide sections at desktop/phone widths and checks them under the
German header too. `CRM_RECOVERY_BEFORE=1` selects base assertions;
`CRM_RECOVERY_REVISION` records the served revision and `CRM_RECOVERY_SHOTS_DIR`
must name an evidence directory outside the checkout.
`CRM_RECOVERY_CAPTURE_ONLY=1` captures the existing page comparisons without
running mutations; the phone People comparison opens More to show its changed
Deleted doorway instead of using an unchanged collapsed header as evidence.


Native human `approval` remains unsupported: its `requestState` is discarded.
The approval fixture verifies a blocked, reload-stable explanation and read-only
Check record, not a resumable approval card or accepted approval. Supported
sealed `confirm` continuations are tested separately. Owner/admin allowed writes
still need live verification after the upstream deleted-read contract deploys.
