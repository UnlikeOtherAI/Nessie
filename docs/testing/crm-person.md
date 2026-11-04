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
