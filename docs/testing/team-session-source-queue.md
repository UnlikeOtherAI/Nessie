# Team switch source checks in the session queue

The owning surface is the existing team picker. Both local context switching
and UOA team switching use the provider's existing session mutation coordinator.
A queued switch captures the invoking local user id and account slot, then
checks both again before sending a request. Token rotation for that same user
and slot remains valid: the request uses the latest bearer. Imported debug
sessions are checked again when the queued operation executes.

Targeted recovery also captures the account slot at invocation and checks it
alongside the callback source user before exchanging the code. This does not
bind a callback to a slot from before callback restoration; that public callback
contract still supplies only the source user id.

## Focused verification

With `DATABASE_URL` exported, run the existing local-only gate:

```sh
pnpm exec turbo run test:ui:team-reauthorization --filter=@nessie/admin --concurrency=2
```

`admin/test/team-reauthorization-source.test.ts` mounts the real hook and blocks
a predecessor in the real serialized coordinator. For each switch method it
checks a different user, the same user in another slot, an imported bearer,
logout, cross-tab invalidation, and same-slot bearer rotation. Rejected queued
switches send no request and never apply the target payload. Rotation sends the
new bearer and applies the target. Existing recovery/callback checks remain in
the same gate.

These guards cover the queue wait before network execution. They do not add a
new in-flight response guard, change coordinator stale-result semantics, renew
missing refresh credentials, or change sign-in behavior.
