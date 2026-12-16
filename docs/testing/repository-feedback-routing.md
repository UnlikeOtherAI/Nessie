# Verify repository feedback routing

Run the focused worker checks on a dedicated, migrated Postgres database, with
`DATABASE_URL` and the fixture encryption settings exported. Run worker database
checks before API database checks when sharing the test database.

```sh
pnpm --dir worker exec node --test --test-concurrency=1 --import tsx \
  test/repository-feedback.test.ts test/db/repository-feedback-routing.test.ts \
  test/db/trigger-repository.test.ts test/db/trigger-webhook-dispatch.test.ts \
  test/db/board-issue-triage.test.ts
```

The adapter fixture exercises the host-specific pages and binds every read to
the existing PR owner. The database fixture uses the production intake, claim,
ticket wake and send-receipt code with simulated host and T3 responses. It checks
both signatures, wrong repository IDs, replay, a missed edit while disconnected,
a busy writer, a lost send response, unchanged checks and assignment turnover.

For live acceptance, disable T3 PR integrations and connect a test project with
its server publisher. Repeat on Forgejo and GitHub. Post a human review, edit
it while the writer is disconnected, replay an automated review and omit one
callback. Restart the worker before reconnecting the same thread. Check the
latest update in that thread and its single delivery in Triggers, the ticket's
Activity and Dev Work. Repeat with the writer busy, parked and stopped. Verify
that a callback with an invalid signature or mismatched repository fails and
that comment text never grants merge authority. Close the PR and land its code
through a different PR. Check that each PR retains its own result.
