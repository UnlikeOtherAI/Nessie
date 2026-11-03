# Tool arguments at dispatch

The worker's builtin and executor dispatch boundaries require a complete
object. Malformed JSON, arrays, null and scalars produce a correctable
`invalid_arguments` result before a handler, credential resolver or command
queue runs. They never become an empty-object invocation. JSON-encoded
objects retain the existing schema-directed correction of nested values.

This guard checks the envelope only. Domain schemas still decide required
fields, unknown keys, ranges and refinements. An arbitrary `_raw` field in a
permissive application schema is not a universal transport error. Provider
protocol parsing separately rejects incomplete or invalid captured calls.
An explicit `{}` at dispatch does not prove that a provider's empty argument
convention was captured completely.

The regressions are:

- `worker/src/run/tool-argument-contract.test.ts`: malformed envelopes at
  actual builtin/executor dispatch, strict list schemas, permissive formatting,
  rejected mutation/recipient arguments without database access, and distinct
  first/trailing batch results.
- `worker/test/db/tool-argument-scope.test.ts`: actual builtin dispatch over
  seeded PostgreSQL Clients, social comments and newsletters. Explicit
  endpoint, state, post, date, unanswered, status and limit values narrow the
  result. Omitted optional filters remain valid selected-team reads. Stale
  selected-team Clients context and another team managed by the same social
  administrator remain closed. Scoped row snapshots, outbound/recipient
  counts and recording provider clients prove that rejected calls and reads
  did not send, hide, update or schedule anything.

The To-do contract regressions live beside the To-do tools and cover invalid
step shapes and saved exact titles with ordered pending steps. The fixed-bank
evaluation separately scores natural-language intent, expected arguments and
every proposed operation, including trailing proposals. A correct first
operation does not accept a later unrelated read or action.

Run these files through the centrally configured worker `test:tool-argument-contract` Turbo gate with an
exclusive migrated `DATABASE_URL`, `TZ=UTC` and the hosted fixture encryption
ring. The ordinary worker `test` task discovers both files; the unit file is
also discovered by `test:unit` and the database file by `test:db`. Source and
database checks must run on the same built dependency revision. No provider,
browser or native-app work is part of this gate.

```sh
pnpm exec turbo run test:tool-argument-contract --filter=@nessie/worker --concurrency=1
```

These are deterministic contract and scope checks. They do not measure a
model's understanding of English, Czech, Spanish, German or misspellings, and
cannot replace live worker completion or settled provider receipts.
