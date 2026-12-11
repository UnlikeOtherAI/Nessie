# Joint permission fixture measurement

Run independent fixtures on the same host with a shared, fresh release directory. Absolute intervals use the host clock and each process's monotonic clock. Combining archives across hosts requires a verified common clock within the resolution needed for the overlap claim.

The chat fixture and the signed page reader use separate disposable databases, output directories, and their normal loopback guard. Chat also requires its frozen inventory, independent observer, and existing claims and transition acknowledgments. The page reader uses its normal signed allow and deny calibration. Neither fixture starts measured work until both publish their plan and calibration hashes and the coordinator releases them. Without the joint environment variable, each fixture runs as usual.

From the repository root, using the normal exact-pin dependency preparation and chat observer preloads, run these commands in separate shells. Set the chat observer and frozen inventory variables to the same inputs as a normal independent chat run.

```sh
# Coordinator shell. Create a new directory before either subject starts.
mkdir "$JOINT"
node scripts/agent-permissions/permission-joint.mjs release "$JOINT" chat page

# Chat shell. CHAT_DB uses minis_chat_continuation_evidence_test.
NESSIE_PERMISSION_JOINT_DIR="$JOINT" DATABASE_URL="$CHAT_DB" \
  NESSIE_CHAT_CONTINUATION_EVIDENCE="$CHAT_OUT" \
  node --require ./scripts/agent-permissions/loopback-only.cjs --import tsx \
       --import "$CHAT_HTTP_OBSERVER" --import "$CHAT_NATIVE_OBSERVER" \
       --import "$CHAT_START_OBSERVER" --test worker/test-harness/chat-continuation-bulk.eval.ts

# Page shell. PAGE_DB uses permission_page_batch_test.
NESSIE_PERMISSION_JOINT_DIR="$JOINT" DATABASE_URL="$PAGE_DB" \
  NESSIE_PERMISSION_PAGE_BATCH_EVIDENCE="$PAGE_OUT" \
  node --require ./scripts/agent-permissions/loopback-only.cjs --import tsx \
       --test api/test/fixtures/permission-page-batch.eval.ts

node scripts/agent-permissions/permission-joint.mjs overlap --min-cases 50 \
  "$CHAT_OUT/joint-requests.json" "$PAGE_OUT/joint-requests.json"
```

Use the same absolute `JOINT` path in all shells. Set `NESSIE_PERMISSION_JOINT_TIMEOUT_MS` in all three to change the default 90-second readiness bound, up to 120 seconds. If a participant fails before readiness, the coordinator writes an abandonment receipt and the other fixture stops waiting. Use a new directory for retries.

The combined peak uses completed server request intervals correlated to each validated case and request ID. It excludes setup, calibration, independent control reads, and cases blocked before the protected request. A case counts once even when several of its requests are live. The report shows the peak for requests and the peak for distinct cases separately. The barrier permits overlap, and the combined request archives show whether it occurred.

For a 50-case batch, `--min-cases 50` reports the total milliseconds during which at least 50 distinct cases had a request in flight. The command exits with status 1 if it measures zero time at that width. Omit the option for a report without a target. Smaller focused checks can use their own width. This timing report is independent of the permission verdicts.

The localhost regression uses two Node fixture processes and an echo service. Two pools of 25 cases produced 50 overlapping requests after a joint release. A separate serial check ran two pools of two cases and observed a combined peak of two. A missing fixture yielded a timeout and abandonment with no release. These are scheduling measurements, separate from scored product permissions.
