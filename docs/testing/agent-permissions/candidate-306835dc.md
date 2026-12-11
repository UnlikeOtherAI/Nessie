# Permission inventory for candidate 306835dc

Product `306835dc1b3dde6e9c6f98a96f9c1f415e5934d4` and tree `d066bc1dc3322b42ceebf34f015627808bbbba74` have 1,304 frozen case keys. The raw scorer inventory SHA-256 is `b0519016e697bd0a6e4458a45522f0165bee213360137296f5dca8b6c52dd3b1`. The earlier 70d4 census retains its 1,294 keys and original digest. The current census retains 45 unclassified and 11 unsupported dispositions.

**75 of the 1,304 cases passed independent scoring.** Four groups contribute 60 private Trigger cases, ten weekly recipient cases, three signed launch page reads and two signed handoff reads. Four of the five new launches used ordinary members. The mailbox launch used an organization administrator. All 15 calibration and comparison arms matched the signed actor and database admission. [Launch evidence and role assignments](306835dc-explicit-launch-independent.md)

To replay the four groups, place the two normalized directories from the explicit-launch archive alongside the original captures. Run from the repository root.

```sh
node scripts/agent-permissions/score-batches.mjs \
  docs/testing/agent-permissions/scored-306835dc-75-batches.json \
  5dd973733f57a80ed5d4efd8b50ba5282df55f6ee84c9c4688aa8af89fb0a37a \
  .artifacts/permissions-integrated/306-acceptance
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
