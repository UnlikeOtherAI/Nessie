# Coding continuation source disposition for f686ed5d

The [machine-readable disposition](coding-continuation-f686ed5d-disposition.json) resolves the next freeze's historical 17.04 ambiguity for product `f686ed5ddea0d02221f4595f5551c07ff3d58832`. It proposes six new keys and zero replacements or demonstrated duplicates. The original inventory and digest remain frozen.

The existing coding session action route takes a session ID and advertises managed input when that exact session's current capabilities allow it. It also accepts queue, push, interrupt and answer under their own capabilities. Those operations stay outside this managed continuation disposition. The route has no standalone resume kind. Existing session action creation, action status, replay without new work, invalid-kind refusal, daemon offer, and signed effect authority are separate boundaries. A shared reader's session view grants neither action write nor action status. Observing one queued action or a daemon authority decision cannot establish provider input.

04.04 starts a Computer job from the ordinary Computer form or a selected Computer in an existing conversation. Its start-intent replay and prepared worker command remain separate cases. 16.02 resumes a stopped Nessie Run from its one-use checkpoint and preserves its original occurrence. None of these keys collapse into 17.04. The older generic start keys have no proved exact equivalence to the named specialized keys and stay in the frozen set.

Run these deterministic comparisons against an isolated migrated PostgreSQL fixture with `DATABASE_URL` set.

```sh
pnpm --filter @nessie/api exec node --import tsx --test test/executor-original-custody-routes-postgres.test.ts test/executor-session-starts-postgres.test.ts test/executor-session-start-replay-postgres.test.ts test/run-continuation-parity.test.ts
pnpm --filter @nessie/executor-manage exec node --import tsx --test test/executor-session-authority-postgres.test.ts
```

These fixtures cover the specified HTTP or service boundaries. The native managed-input effect and a matched same-principal comparator still require separately collected evidence. This disposition adds no runtime outcomes.
