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
and original-attribution settlement of an already admitted SMTP request. Captured
retest/disconnect requests are refused after direct and away/back transfers;
held provider success, credential rejection and transient failure cannot return
old-owner details or change recipient status. Shared-account retest/disconnect
retain the selected-team admin boundary and credential/grant cascade. The focused
command also includes the existing connection diagnostics and manageable-list
regressions through the public package exports. The
worker suite checks old-lease revocation and the new owner's inert baseline;
the API suite checks owner-only admission, trusted mutation origins and the
strict human-recipient payload. Export the deterministic hosted test encryption
ring described in [the testing standard](../standards/testing.md) for the run.

On a fresh checkout, build the admin's package-entry prerequisite with
`pnpm exec turbo run build --filter=@nessie/client-core --concurrency=1` before
running the local headless `@nessie/admin test:e2e:private-mailbox-transfer` journey.
It walks
the actual AccountPage at 1280 and 390 pixels. It checks the human-only RecipientBar,
no arbitrary-email selection, one chosen recipient, cancel, error recovery, direct
Transfer payload and return to Connected accounts after success. Browser suites
remain local only. Production acceptance is a separate owner-initiated transfer
with database owner/audit evidence and old-owner API refusal; fixture screenshots
do not establish a production transfer. Screenshots default to
`~/.cache/nessie-test-evidence/private-mailbox-transfer` outside disposable
worktrees; `NESSIE_PRIVATE_MAILBOX_TRANSFER_ARTIFACTS_DIR` can override that root.

The bound-mode PostgreSQL cases use the real UOA human-admission factory and
original proof carrier, with controlled HTTPS-semantic UOA transport. They cover
successful transfer without copied memberships, no network under the row lock,
revoked original proof, serialized caller refusal and unidentified recipients.
A bounded-read case checks load-start expiry and actor-scope/serialization refusal.
Migration `20261018004000_uoa_mailbox_owner_reference` keeps the stable owner user
reference while removing the membership-dependent foreign key.
