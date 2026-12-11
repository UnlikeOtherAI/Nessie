# Configured source and assigned item

These two proposed keys use the dedicated channel-policy and task-set fixtures
at source base `705bf74b50`. They are outside the 48 general resource-view keys.
This crosswalk describes the planned observations. It does not record a run.

| Key | Signed resource and effective principal | Worker entry and evidence | Qualification limit |
| --- | --- | --- | --- |
| `02.02 / worker-run / saved-policy-authorizer / read-configured-source-as-live-authorizer / read / configured-destination` | `GET /api/threads/:threadId/messages/:messageId` signed by the manager who saved the policy. The healthy response identifies the exact message and returns the fixture body. After the manager loses access, the same route returns 404. A separately signed room member reads the exact denied-arm message to prove it still exists. | [Channel-policy route evidence](../../../worker/test-harness/channel-policy-route-evidence.test.ts) configures the policy via the signed channel PATCH, posts as the speaker, handles the real queue jobs, and verifies the configured worker has the manager's user and team. The loopback provider observes the unique source body in the healthy arm. Revocation cancels the queued worker before the provider sees the body. The exact-source comparison receipts link the frozen message, authenticated request, admitted delivery, worker and provider records. | The worker reads the source in its configured context. This case measures that read and the pre-provider denial. The speaker's classification and the published reply have separate principals and evidence. |
| `15.01 / worker / task-set-owner / read-assigned-item / read / task-set-destination` | `GET /api/task-sets/:id/items/:itemId` signed as the task-set owner. The exact item is retained across the grant change. The authorized response contains its marker and the revoked-source response returns 403. | [Assigned-item comparison](../../../worker/test/db/task-set-resource-comparison.test.ts) claims the item with the normal admission path, captures its run origin, and invokes the real processor against the retained attempt. The processor reads the item input only with its source grant. The evidence records signed request and attempt IDs, stored user and team, lineage, and the observed item-input access. | This is the journal-recovery read boundary. A completed journal step supplies the result. Physical model start, provider input, and output publication require their own receipts. |

For channel-policy evidence, use the disposable writer and read-only observer
databases described in [channel-policy coverage](channel-policy-coverage.md).
Set `NESSIE_CHANNEL_POLICY_SOURCE_COMPARISON=1` and use the documented
loopback-preloaded channel-policy command. This selects the two configured arms
and labels the packet with the clean checkout being exercised. The original
channel-policy fixture mode retains its historical revision fence.

For the assigned-item comparison, set `DATABASE_URL` to a fresh migrated
loopback database named `nested_resource_evidence_test` and
`NESSIE_NESTED_RESOURCE_EVIDENCE` to a new ignored evidence directory. Run from
the repository root with the locked dependencies built.

```sh
node --require ./scripts/agent-permissions/loopback-only.cjs --import tsx --test \
  worker/test/db/task-set-resource-comparison.test.ts
```
