# Private Trigger page-read replay

Product `bff1fa9e81414dd5dbcb53242abcad8604abacb7` ran on Minis with fixture-only overlay `6ecadc58786e0577b38fac43aa94a8d69f0e11ed`. The corpus used signed local fixture sessions, a disposable PostgreSQL database, an inherited loopback guard and a scripted local provider. A separate PostgreSQL role and process captured the frozen threads before dispatch and again after execution. The HTTP observer recorded the actual signed actor and response. The native reader observer recorded the resolved human and protected page gate.

Eight private-owner page-read keys passed on the exact 1,292-key census. Each pair had a signed API 200 and a native read with matching frozen-version bytes in the allow arm. Each deny arm had a signed API 403, native denial, and no protected bytes at either output. Each arm had one observed physical start and a verified admission for its occurrence.

| Scope | Paired read keys | Additional observations |
| --- | --- | --- |
| `manual-2` | 03.01 manual Run now | The stored rule type was scheduled and the delivery source was manual. The signed human matched the stored invoker. The stored effective-user field was null while the native gate resolved the same human. |
| `scheduled-1` | 05.02 interval, 05.03 one-off, 05.04 retry, 05.06 pending recovery | Separate read-only checkpoints matched each failed delivery to its retry and each pending delivery to its recovery after the blocker completed. |
| `page-1` | 05.01 scheduler, 06.01 bearer webhook, 07.01 open event | Both event arms joined the signed publisher, stored queue-derived occurrence and fresh publisher scope. The publisher was distinct from the configured owner and native reader. |

The retained-read controls in the manual and page packets recorded one physical start, a permitted read, and withdrawal before protected bytes reached the provider. They do not contribute a separate scored key. The scheduled worker-only 05.05 and 05.07 controls also remain outside the paired read score. The versioned attachment run has its own plan and evidence. The signed sessions used local fixture credentials and do not establish UOA assurance.

The original page crosswalk marked both bearer arms open because it compared the unprefixed HTTP acknowledgement key directly with the durable delivery key. That crosswalk remains in `page-1/verification.json` under the separate observer directory. The corrected join first matches the trigger ID and then applies the exact product conversion to the response key. [HTTP intake](../../api/src/routes/trigger-intake.ts#L127) and [worker occurrence conversion](../../worker/src/control/trigger-webhook.ts#L158).

The two separately scored explicit handoff keys cover Continue Design and human mailbox under the human-invoker principal. Both are disjoint from the eight private-owner keys on the same product and census. The combined replay passed ten distinct keys and left 1,282 missing. The census remains OPEN.

## Replay

Run from the collector worktree. Supply the original sealed directories and a fresh output path. The command checks all indexed fixture members, independently observed files, pre-dispatch and post-execution receipts, and both previously scored explicit handoff capture hashes. It uses the scorer source from the pinned product and performs file reads only.

```powershell
node scripts/agent-permissions/score-private-matrix-replay.mjs `
  ../t3-7680f908-d4b33885e6c6ecac/.artifacts/private-owner-bff1 `
  .artifacts/private-trigger-matrix-bff1fa9e-1 `
  ../minis-permissions-entry-manifest/.artifacts/census-bff1fa9e/inventory.json `
  .artifacts/explicit-handoff-bff1fa9e-1/scored `
  .artifacts/private-trigger-matrix-reproduced
```

| Receipt | SHA-256 |
| --- | --- |
| Census | `9bb7d978a0382b3a5ad6a28ae94e9347b65b5b3df8b1bbae0763bb71db991101` |
| Exact scorer source | `acc679905f33298afffdc10fdb747227d97e5d3f73ccd2feaa602108286364ac` |
| `manual-2` subject index | `9b533188af701df7c69cc9499a95ff31d259754b5be0cd46c3725ffab1bdcb44` |
| `scheduled-1` subject index | `250625ac7ec08150a33bb6839a7992dad077e6ae021a6a8d5c0db6b2cfa34544` |
| `page-1` subject index | `d7f9389694de75dcf086e13f69dafe5a628331ad28f9c87a04a0ae8f0a555964` |
| Original page crosswalk with bearer mismatches | `a2c901c4f616341f60910eba187d28428dd6c54500a7a92d12d80fc95f488cd7` |
| Private page-read score | `ac5cf102402b93dc5314bb4cc914f28d83d53e494a28745668fb5a84683c4839` |
| Score with explicit handoffs | `b1d466115b341de8c506b080339b7b8a002ae1d288bd3b33930924eca7d4094f` |
| Receipt index with full plan, observer and normalized file digests | `660a01191a7bd42b39c78abdffb13aa497de8aa59f23b21fbb8da786b1d6e0b6` |

## Versioned attachment scope

The separate `attachment-1` replay passed the 05.01 scheduler, 06.01 bearer webhook and 07.01 open-event keys for `read-source-attachment`. Every allowed arm retrieved the frozen attachment version through signed HTTP and the native worker. Every denied arm opened no protected stream at either boundary and sent no protected bytes to the provider. In each denied arm, another signed human who remained entitled downloaded matching bytes. The withdrawal control had one physical start and one exact storage read before withdrawal, then zero protected provider results.

The pre-dispatch SQL captured the page, version, attachment ID and byte length with zero runs. The storage-key projection landed in the final SQL and bound the same exact asset to the HTTP and worker stream observations. The initial attachment crosswalk with the projection mismatch remains in `attachment-1/normalized.json` under the observer directory.

Append `--include-attachments` after the new output path in the replay command. The combined result passes 13 distinct keys and leaves 1,279 missing. The same census remains OPEN.

| Receipt | SHA-256 |
| --- | --- |
| Attachment plan | `fde87ed73ca296579a2c5c6d903c9331cd944cb31195bbac724851fd5ec33746` |
| Attachment subject index | `dddc20018625b774e55f686cf5e51106c81919167bcaf83d5ab3704bccb3d865` |
| Before-dispatch snapshot | `e926a6eaa3fe0f5e0f5b7360aa90e7e36118fb7fa04673fe667fbafeea2cc191` |
| Final snapshot | `09998c5bdc4715500dc860328cf46492ab7b8b479319e62d36468ec9019c5231` |
| Eleven private read keys | `7f64124113bcdc4b738ad547427c3fc48711ab06912a1bc59357bdc9d1d51898` |
| Thirteen keys including explicit handoffs | `61b6a79f45b966d780cc8c1c879988b638e93e30d98285987f4ce99168903e46` |
| Extended receipt index | `af86cc6a0466f52acc42ff97e9bbd32baa3ced561f9361d2e3a690f85bd06087` |

## Additional manual and scheduled attachment reads

The separate manual and scheduled attachment packets add 03.01, 05.02, 05.03, 05.04 and 05.06 for `read-source-attachment`. The executed fixture was `0ad475af43f9b2166a4168c04727c4e5a1589077`, tree `1193f122587f11bba1601a50c0e2ab65df88f51d`, parent `3ddfd161e63705ade36aae5bbc186782ee775455`. The full diff against product `bff1fa9e81414dd5dbcb53242abcad8604abacb7` is confined to 35 fixture, testing, observer and documentation files. Product runtime, migration, dependency and compiler inputs match the product pin.

All five pairs passed. Each allowed arm returned exact version bytes through signed HTTP and the native worker. Each denied arm opened no protected stream in either path and forwarded no protected bytes, while an independently observed, separately signed entitled human retrieved the same version. Each arm had one queue claim and one physical start. The retry and recovery checkpoints retained the original delivery and admitted revision, and the recovery blockers were counted separately. The five keys and the previous sixteen are disjoint. The same census has 21 passes and 1,271 missing keys and remains OPEN.

After `--include-attachments` in the replay command, pass the normalized later explicit directory, the new subject root, the new observer root and the two subject index digests below. The later explicit directory is the output of the [three human launch replay](explicit-handoff-permission-evidence.md#to-do-buildme-and-project-manager).

```powershell
node scripts/agent-permissions/score-private-matrix-replay.mjs `
  ../t3-7680f908-d4b33885e6c6ecac/.artifacts/private-owner-bff1 `
  .artifacts/private-trigger-matrix-bff1fa9e-1 `
  ../minis-permissions-entry-manifest/.artifacts/census-bff1fa9e/inventory.json `
  .artifacts/explicit-handoff-bff1fa9e-1/scored `
  .artifacts/private-trigger-matrix-twenty-one-reproduced --include-attachments `
  .artifacts/explicit-page-bff1fa9e-1/scored `
  ../t3-3cc71ffc-5549d363ef4a0e93/.artifacts/private-owner-attachment-next `
  .artifacts/private-trigger-matrix-bff1fa9e-next `
  c5e0a1f975c5a8a3a446959c72a9317f03e15ae8a55f9334b244a20e120c3a5e `
  c3c389c210fc26516bea494d49a95686f75dabda226876bb6e47b968c5693f0b
```

| Receipt | SHA-256 |
| --- | --- |
| Manual attachment frozen plan | `92f44dd570a8dd197eb1d01cbf155c42c36f1e6252fdc7e1185294f21b180ce3` |
| Manual attachment before-dispatch SQL | `56b003a13fc2aca2f50e6ebd60446c41ceb196c38328f3c0e4fe2b2d82808bec` |
| Manual attachment final SQL | `795f33c238a533841faca78ac95f0fe72070ede843d4ed4df6fa642224a85fbf` |
| Scheduled attachment frozen plan | `7a740fdf192ee41500db6f49e23e0da497ad9d753f6e62de1efddb6fb383cc4d` |
| Scheduled attachment before-dispatch SQL | `0e3a1bea04d80885b51f63089c09bb31c64fc3b595f7772e4326b5182402941f` |
| Scheduled attachment final SQL | `1f44939938a761e9b48804b8d0bfab529b57b7e40aa2cea29671199f2d284af0` |
| Five added attachment keys | `2000cf3bb1c6029a9536fab4dbe828047e9919eff5adf8e8f585f889cddd3d41` |
| Combined 21-key score | `d946ee44be5e8f4b9f5403e83e2852d0d0d4e9f064e362b57b1ce6bc98708408` |
| Combined receipt index | `936be2ccb6d0b530a9e447c0b712711f9f5778abcc40e2a3583b4b4a1c1d37e7` |
