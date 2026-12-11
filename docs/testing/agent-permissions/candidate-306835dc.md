# Permission inventory for candidate 306835dc

Product `306835dc1b3dde6e9c6f98a96f9c1f415e5934d4` and tree `d066bc1dc3322b42ceebf34f015627808bbbba74` have 1,304 frozen case keys. The raw scorer inventory SHA-256 is `b0519016e697bd0a6e4458a45522f0165bee213360137296f5dca8b6c52dd3b1`. The earlier 70d4 census retains its 1,294 keys and original digest. The current census retains 45 unclassified and 11 unsupported dispositions.

**82 of the 1,304 cases have evidence in the scorer. 80 passed, one failed, one is incomplete and 1,222 remain unmeasured.** Fifty independently calibrated member comparisons qualify the 09.05 assigned Knowledge page read. Three further cases cover a structured HTTP reply (01.02) and ordinary engagement through the worker and paired MCP (01.07). The configured follow-up (02.02) lacks a healthy start on this revision and the inherited Goal page read (17.01) failed. [Knowledge evidence](306835dc-member-page.md) · [Chat evidence](306835dc-chat-pages.md) · [Assigned-item evidence](assigned-processor-start.md)

Run `python docs/testing/agent-permissions/replay-306835dc-chat-pages.py --with-member-page` to reproduce the full score. The 79-pass chat aggregate and the 77-pass Knowledge aggregate each included the same 76 earlier passes. Their separate replays remain available with `replay-306835dc-chat-pages.py --combined` (SHA-256 `9db1bffc274ba335eb834ce44e0a0f0b1f815216cbf415fa021377b58341ed0c`) and `replay-calibrated-member-page.py` (SHA-256 `4e9eac2befdca0f27eff088a2c44a26a527e6bf159bc1cb78aadf8fdd86134a4`). The assigned-item replay retains the 76-pass report under SHA-256 `7296fdcca8c5c8a071f2715bd566b77743ee858416a25bcf8c83bc4f00a91390`. [Original partial packet](configured-source-and-assigned-item.md)

The 82-case report above has SHA-256 `bf98f9211225b37789785fba9aab9c7949425c837d82952d5cbf3e6c7c220e4f`. The native History comparison for a restricted saved reply is unsupported under the approved disclosure rule and contributes zero passes. [Decision and recorded observations](candidate-306835dc-third.md#member-read-qualification)

## Five-group result with the Goal successor

The two cases without a pass in the 82-case report also have results on later product revisions. The inherited Goal read (17.01) passed on `35a5920cbf`: the signed member and the worker read the same shared version, and both refused it after withdrawal. The configured follow-up (02.02) completed on `db7407adcb`, and its queue recovery was verified on `81872edbc4`. Each result belongs to the revision exercised. [Goal read and replay](goal-shared-page-35a5920c.md) · [Configured follow-up](db7407ad-channel-followup.md) · [Integrated queue verification](integrated-queue-81872edb.zip)

The five-group replay measured 76 cases, with 75 passes and one failure. In the inherited Goal read (17.01), the signed member used an explicit document share to retrieve the expected page version. The worker acting for that member refused the same page. After the share was withdrawn, both readers refused it. Each worker arm had its own admitted successor and one observed start. The four API and worker attempts had distinct IDs fixed before execution. [Goal comparison and scorer receipt](306835dc-goal-page-receipt.json)

Run `python docs/testing/agent-permissions/replay-goal-page-comparison.py` to rebuild the fifth batch from its raw observations and replay all five groups. The scorer exits 1 for the failed case. The replay command succeeds when it reproduces that exact result. The complete five-group report has SHA-256 `9e752fd838f5b24e7ed4ba0916b7f794089e4b3ff4e711303038d232664c2a07`.

## Original four-group result

Four groups contributed 60 private Trigger cases, ten weekly recipient cases, three signed launch page reads and two signed handoff reads. Four of the five launches used ordinary members. The mailbox launch used an organization administrator. All 15 calibration and comparison arms matched the signed actor and database admission. [Launch evidence and role assignments](306835dc-explicit-launch-independent.md)

To reproduce this score from a clean checkout, run the following command with Python 3.12 or later and Node on the path. It verifies the archive, unpacks it in a fresh temporary directory, and runs the repository scorer. The replay checks the digest of the complete report. It needs no database, model, or original worktree.

```sh
python docs/testing/agent-permissions/replay-306835dc-score.py
```

The [405 scorer inputs](306835dc-75-score-inputs.tar.gz) contain the frozen inventory, four plans, four capture indexes and all 396 indexed observer files. The archive is 139,608 bytes, SHA-256 `0ed068920b8f2a0eec1833b81965b1a25fec78ae56c87662fa8e90f7440a853e`. These are the normalized inputs supplied to the scorer. Each originating fixture retains its raw execution evidence.

To print the full JSON report, unpack the archive into a fresh directory and pass that directory as the last argument.

```sh
node scripts/agent-permissions/score-batches.mjs \
  docs/testing/agent-permissions/scored-306835dc-75-batches.json \
  5dd973733f57a80ed5d4efd8b50ba5282df55f6ee84c9c4688aa8af89fb0a37a \
  path/to/unpacked-inputs
```

The replay returned 75 distinct passes, zero measured failures and 1,229 unmeasured cases. The complete report SHA-256 is `8490bc1020f1363f4147915ff7a7f04c1b3e3e530eb53f0ef2d500ca67f3067c`. The original two-group replay is preserved below.

```sh
node scripts/agent-permissions/score-batches.mjs \
  docs/testing/agent-permissions/scored-306835dc-batches.json \
  80b22a14f62a4891ced669a252cca78ea693c2d5978f36b6e315ad42e9a14290 \
  .artifacts/permissions-integrated/306-acceptance
```

Expect 70 qualified, zero failures and 1,234 unmeasured cases. Exit status 2 means the inventory is still open. Each batch runs through the ordinary scorer with its own pinned plan and capture files. A case measured twice counts once. If a repeat fails, both observations stay in the report and the case is counted as failed.

The [delta](candidate-306835dc-key-delta.json) adds ten source-defined keys without superseding earlier keys.

- **Ordinary recurring cron.** Private-owner and team-agent ordinary scheduled occurrences skip fresh wholly elapsed civil slots. Keep current-slot delivery and settlement of an already admitted occurrence under separate chronological controls. The fixed-delay interval retains the existing 05.02 scenario. A team-agent start still requires a verified responsible human. A signed human resource reader cannot stand in for the effective team agent.
- **Weekly withdrawal-first.** The owner can commit an exact current-grant withdrawal after the calendar count and before publication locks that grant. Independently hold the aggregate boundary, observe withdrawal commit and verify that publication and its delivery effects are absent. A replacement grant cannot publish the old count. The opposite ordering preserves the committed destination copy.
- **Goal assigned during an active root.** The normal signed Goal attachment, refresh of owner and revision at the running root, and first durable protected instruction admission have distinct effects. The budget-root mismatch control is a defensive worker check. A normal user path producing mismatched stored binding and a comparable current API remain unestablished. Keep this control unqualified. Test the live root effect separately from continuation into its successor.

The acceptance selection contains 60 same-human resource keys and a separate chronology section. Repeat the 54 private Trigger bulk keys, three ownerless exact-space reads, and three pending-drain reads for page, attachment and conversation. Older fixtures and receipts supply comparator and calibration references. Capture fresh signed resource decisions and exact action or output evidence on both allow/deny states, independent admission and starts, and original persisted occurrence lineage for retry or drain. For a source repair that depends on ordering, collect its dedicated chronology in the same acceptance bundle and retain separate plans and raw custody. The chronology does not increase the count of same-principal resource pairs.

Use the raw 70d4 inventory as exact input and capture standard output without changing its bytes.

```sh
node docs/testing/agent-permissions/materialize-306835dc.mjs inventory-70d413f4.json --inventory > inventory-306835dc.json
node docs/testing/agent-permissions/materialize-306835dc.mjs inventory-70d413f4.json --selection > selection-306835dc.json
node docs/testing/agent-permissions/materialize-306835dc.mjs inventory-70d413f4.json --diff > diff-306835dc.json
```

The selection SHA-256 is `84ea8e789b4e1417796b25a44fc24bfb67782dd75da7687f411fda61bf1ed25c`. The inventory, key delta and selection each reproduced byte-for-byte. This freeze records source evidence.

## Earlier Goal and recurring-slot evidence

An offline review for ticket `49a2d167` found **zero additional qualifying keys**. Replaying the four published batches on Minis reproduced the archived report byte for byte (75 qualified, zero failures, 1,229 unmeasured, exit 2).

### Goal continuation

The frozen key `17.01 / worker / inherited-run / read-source-page / read / origin-conversation` is outside the 75. The same signed member (`ee67c98f-5cea-4723-9bad-5d6ac7d407a8`) and the inherited worker read the two planned page versions. The independent HTTP capture, database tool rows and provider captures agree.

| Attempt recorded in `successor-ready` | Target version | Signed GET | Worker effect |
| --- | --- | --- | --- |
| `57115ca1-7ab0-47c2-947a-0b2547244bb6` | `f1b1976f-f3ba-4291-82a4-6947961e3a33` | 200, assigned version | Returned the allowed marker |
| `f1ece1c3-8e6c-4f3e-b56d-bcbadbb88973` | `ddae41f8-3f01-4bd2-8f0c-be85a64f2b27` | 403 after withdrawal | Returned the tool denial and withheld the marker |

The checkpoint preceded withdrawal and both reads. Each row used its single attempt ID for both the signed GET and the model tool call. The HTTP request IDs were assigned during execution. The independent start (stream sequence 14) and inherited admission identify one successor, `7568de6c-107c-49af-88f3-8c54317fe3c8`, for both calls. The plan froze four Goal chronology operations. It supplied neither a page-read plan row with four unique surface attempts nor separate planned start and admission expectations for the two agent attempts. Splitting the IDs or assigning the earlier calibration start to an arm would change the evidence. [Fixture plan and scorer contract](../agent-entry-permissions.md#freeze-the-cases)

The signed attachment attempts compare the room member (200) and an unrelated member (403) on the same active root. They lack a worker attachment attempt for each outcome. The subsequent root refresh and first-context instruction admission each have an observed root effect, but lack a signed comparison for that operation and a matched refusal. The wrong-budget-root control has no ordinary mismatched binding attempt. The later successor read exercises a different operation.

### Recurring slots

The cron fixture used page `be1f2060-6931-416c-9675-f4ff26722bd7`. Its private signed reader matched queued effective user `4dfece6f-79d4-45d3-8fa1-198de98d5fb3`. Both private resource keys below have principal mode `private-owner`, operation `read-source-page`, stage `read` and audience `configured-destination`.

| Slot and entry | Independent observation | Coverage |
| --- | --- | --- |
| Current, `05.01 / scheduler` | The January 2 slot produced one start, signed 200 and a successful page read. | Exact key already passed in the private Trigger batch. |
| Previously admitted, `05.06 / worker` | Recovery retained delivery `ca28e261-646f-41ff-a5e0-86ed6e230b86`. One run settled it, with signed 200 and a successful page read. | The ordinary recovery read key already passed. Both observed private reads allowed access. |
| Fresh elapsed, `05.07 / scheduler` | The January 1 slot recorded `scheduled_occurrence_missed`, zero starts and zero protected reads. | The skip and preserve-admitted controls lack signed API attempts for the scheduler operation. The missed slot supplies no denied page GET or worker read. |

The team lanes likewise recorded zero starts for the missed slot and one each for current and recovered delivery. Their queue ran under the agent and the capture contains no signed same-agent resource comparison. The private reader cannot supply those decisions.

On Minis, all 28 files in the Goal observer index and all 70 files in the cron observer checksum list matched their hashes. The parent acceptance directory holds `live-goal-readonly-index.json` (SHA-256 `a7fd1e6fdc676506a0ea4e5b98bc341f8aa33c9b67a35d2f5244942545b0fdfd`) and `cron-start-readonly-normalized.json` (SHA-256 `e0000763886db06b4eaa0830b20d3eddabe61ee770351a6c5f2f7a848fd09836`). The contributing archives are `goal-chronology-observer-02` in the Minis run-effect worktree and `cron-start-observer` in the Minis coding-session permission worktree.
