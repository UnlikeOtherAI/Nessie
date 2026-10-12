# Private mailbox transfer verification

Run the focused PostgreSQL boundary suite on an exclusive migrated database:

```sh
DATABASE_URL=… TZ=UTC pnpm exec turbo run test:private-mailboxes \
  --filter=@nessie/team-admin --filter=@nessie/worker --filter=@nessie/api --concurrency=1
```

It exercises direct ownership change and same-transaction audit, unchanged sealed
credentials, removed agent grants, old-owner and old-agent denial, immediate
recipient access, self/non-team/cross-tenant/shared refusals, live-directory
refusal, concurrent transfers, away/back revision fencing, blocked prepared SMTP
and original-attribution settlement of an already admitted SMTP request. The
worker suite checks old-lease revocation and the new owner's inert baseline;
the API suite checks owner-only admission, trusted mutation origins and the
strict human-recipient payload. Export the deterministic hosted test encryption
ring described in [the testing standard](../standards/testing.md) for the run.

The local headless `@nessie/admin test:e2e:private-mailbox-transfer` journey walks
the actual AccountPage at 1280 and 390 pixels. It checks the human-only RecipientBar,
no arbitrary-email selection, one chosen recipient, cancel, error recovery, direct
Transfer payload and return to Connected accounts after success. Browser suites
remain local only. Production acceptance is a separate owner-initiated transfer
with database owner/audit evidence and old-owner API refusal; fixture screenshots
do not establish a production transfer.
