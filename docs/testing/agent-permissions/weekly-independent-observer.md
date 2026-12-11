# Independent weekly recipient observations

An observer runs in a separate process on the guarded local fixture stack. The runner retains its request and response receipts. The observer retains its approved plan and raw database snapshots in a separate directory. Start with a fresh fixture, exchange directory and production revision pin. Preserve any earlier component capture under its original designation.

The runner stages the fixture's IDs, inventory digest and phase sequence before the first action, then waits. The observer reviews them and seals an independent plan with the following fields.

- The full `sourceRevision` and raw `inventorySha256`.
- The unique fixture `database` and dedicated SELECT-only `role`, named `weekly_observer_recipient`.
- The approved `fixture` identifiers `triggerId`, `threadId`, `teamId`, `channelId`, and optional `ticketId`, plus the exact arrays `userIds` and `credentialIds`.
- The ordered `phases`. Each phase appears once and begins with `channel-` or `ticket-`.

Provision a role on the approved disposable database only. Grant it SELECT on the necessary tables in `observe-weekly-recipient.mjs` and no write rights. Supply its loopback DSN privately through `NESSIE_WEEKLY_OBSERVER_DATABASE_URL`. Keep secrets out of plans, requests, receipts and shell output. In a checkout with the existing runtime package dependencies installed, run:

```sh
node scripts/agent-permissions/observe-weekly-recipient.mjs approved-plan.json exchange new-raw-observer-directory
```

The runner atomically publishes `request-<phase>.json` with the source revision, phase and fixture IDs. It waits for the observer's `ack-<phase>.json` and checks the exact request hash before proceeding. The observer checks the role and fixture, then captures source consent, selected destination membership, messages, scoped comments, project membership, programme credential scope and revocation, and destination run rows in one read-only transaction. Snapshots and acknowledgements hash the original request bytes. An acknowledgement establishes that a snapshot was taken.

Join the independent before and after snapshots to the runner's calibrated signed request receipts. Use exact subject, selected team and destination, root post or ticket, attempt IDs, and authorized state. Confirm that withholding a source grant after commit preserves the allowed destination copy and that withdrawing destination membership withholds access separately. Programme revocation or missing boards_write can leave HTTP writer authority intact. Use actual resource entitlement changes for same-authority comparisons. Preserve those different programme controls as separately observed effects. A destination run-row delta supports the no-start observation only within its recorded scope. Admission or provider starts without that thread require the corresponding independent source observer. Qualify only cases with complete revision-matched evidence.
