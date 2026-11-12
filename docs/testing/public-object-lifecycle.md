# Signature public-object lifecycle verification

Run on Maxis with a dedicated migrated PostgreSQL database, `DATABASE_URL`,
`TZ=UTC` and the hosted test encryption ring exported:

```sh
pnpm exec turbo run test:public-object-lifecycle --filter=@nessie/runtime --filter=@nessie/team-admin --filter=@nessie/api --concurrency=1
```

The runtime tests construct the supported FileService over real filesystem
storage and PostgreSQL. Prisma query extensions inject failures without replacing
transaction or model behavior. Promise barriers delay actual PUT/DELETE calls;
the tests expire only their own fixture intents to model another process's
recovery. A fresh FileService performs each recovery pass. Temporary filesystem
fixtures are disposable and outside worktrees.

Coverage includes intent/ledger insertion failure before PUT; DB outage after
successful PUT; signature transaction rollback; failed PUT acknowledgement;
failed DELETE and failed post-DELETE accounting; repeated quota refusal;
active generation reuse; delayed PUT after expiry/recovery; delayed DELETE
across remove/republish; stale-reference refusal with API mirror fallback;
legacy reference preservation and missing-accounting reconciliation. Assertions
inspect actual generation paths, bytes, current references and ledger totals.
API tests retain publication authority, anonymous probing, quota and mirror
behavior. Renderer tests retain old-key compatibility.
The inline SMTP fixture supplies exact current local organisation/team admission
before exercising signature MIME assembly; it does not bypass the mail reader.

Before delivery, also run affected runtime/team-admin/API lint, typecheck and
build checks through Turbo; Prisma generation/validation; migration immutability,
upgrade-path and drain-manifest regression checks. Exercise the actual migration
on a baseline containing a saved legacy public key, missing usage for one saved
key, and an accounted orphan. Run the post-migrate reconcile twice and confirm
the saved URLs survive and no historical event changes. The focused fixture
models adoption but does not execute the SQL migration itself.

Manual flow on the final integrated revision: use the existing company-signature
settings doorway, upload a normal logo, Save, inspect preview and recipient
anonymous GET, remove and save, then re-add/save. Repeat with public storage
disabled, PUT denied, anonymous GET denied, quota exhausted, and restored service.
Confirm only quota refusal blocks Save, the API mirror works otherwise, and
maintenance removes unreferenced generations after a restart. Do not capture
screenshots: this change has no visible layout/control changes. Preserve the
parent's `/docs/customer-channels#company-signature` guide.
The email-signatures browser runner captures no images by default; `--capture`
enables evidence explicitly while layout and flow assertions always run.

Record the exercised revision, database and actual outcomes in the verification
report. This subsystem changes no native application source or packaging behavior;
resolve native input scope from the full task diff before selecting native checks.
