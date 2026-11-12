# Mail attachments and signature publication

The generic attachment doors must carry the request's admitted human into the
hosted-mailbox predicate. This covers both an `EmailMessage` attachment and a
message in the mailbox's backing channel. The message attachment list also
works when the original actor carries the UOA identity and the caller omits
the duplicate identity property. No resolver is global and no membership copy
is restored.

Signature Save checks the shared relinkability predicate before copying bytes
or creating a publication. Reading a Clients image does not grant permission
to publish it anonymously. The same predicate prohibits Computer command
images and permanent tool images. Ordinary uploaded logos retain the existing
save and public-read flow.

## Automated verification

On Maxis, use an isolated migrated database and export `DATABASE_URL`, `TZ=UTC`
and the established test encryption ring. Run the existing Turbo gate:

```powershell
pnpm exec turbo run test:email-attachments --filter=@nessie/api --concurrency=2
```

Turbo runs the worker prerequisite before the API suite. The added
`email-attachment-uoa-db.test.ts` uses canonical signed authority and encrypted
original custody with zero copied membership rows. It checks actual download
bytes and the message attachment list, copied/missing admission, another
selected team, mailbox retirement/recovery and revocation of the exact
credential after admission. `email-signature-publication-authority.test.ts`
starts from an image the administrator can read in Clients, then checks that
signature Save refuses before public storage or publication rows. A normal
logo subsequently saves and is readable through the anonymous mirror. Existing
signature route tests cover public-copy fallback and removal.

Also run the applicable root lint and Turbo lint/typecheck/build for dashboard,
API and web, with their prerequisite builds. Source syntax checks do not replace
these package and database checks.

## Real flows and evidence

Use a local test account and synthetic mail in the existing Mail doorway.
Download an attachment from an accessible private agent mailbox; repeat after
team switch, mailbox retirement and original-authority revocation. Confirm
refusal exposes no bytes and restoring valid access makes the same file work.

Open Admin → Email addresses → Company signature. Save a normal uploaded logo
and inspect its anonymous image URL in a signed-out browser. Submit a readable
Clients image URL through the existing template editor and confirm the existing
unavailable-image response, with no public image row or object created.

Inspect the changed `/docs/customer-channels#company-signature` and
`/docs/clients#good-to-know` at 1280 and 390 pixels, under English and another
language's header. Only these changed guide states need matched base/final
screenshots; the unchanged product controls need hands-on use. Coordinate the
single PR's image budget before capture.

## Current status

This is a verification candidate prepared on Minis. Package, PostgreSQL,
browser and rendered-document verification remain pending on Maxis. No native
source or build inputs change in this focused diff. Public-object lifecycle
recovery and dashboard result-versus-source access are separate outstanding
sanitation work; this change does not claim to fix those paths.
