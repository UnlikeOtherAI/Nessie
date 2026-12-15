# G5 optional memory on no-answer prompts

This study uses a serial Maxis slot. It measures whether optional
memory reached the first local provider request, independently of whether
recall returned rows.

On 11 December 2026, the first positive control completed on Maxis at
baseline `a8aa75e0ba` with harness `f300d1bd0c`. The run ledger recorded
the target at rank one and 63 thought tokens on the first main request.
The observer could not reconcile the initial provider request, main request
and ledger. It retained a single missing-proof reason. The study stopped
before the first negative. Both families have zero observed negatives.
The original app, worker and Strata profile were restored. [Maxis receipts](https://unlikeotherai.nessie.works/api/attachments/f43cbe73-aafd-45f7-832d-793fc5ed2866)

The second positive control bound both accepted requests to its run but
could not verify their content. A later scheduled Maxis request showed the
ordinary dated thread label, such as `[#29c768 Fri 2026-12-11 09:54]`.
The G5 observer expected a date missing the day, so it could not recognize
an otherwise identical question carrying the real label. The corrected
observer compares the full question after the normal dated or undated label.
The original controls retain their missing-proof result. A new native pair
is needed to measure abstention. [Second control receipts](https://unlikeotherai.nessie.works/api/attachments/b94d7edf-f311-4d3e-9aed-298e6cd71024)

Subsequent missing receipts identify failed conditions for request attribution,
provider acceptance, run binding, wire inspection and ledger agreement.
The original control keeps its recorded outcome.

### Which positive controls fit on the baseline

On `a8aa75e0ba`, a thought and its memory reference share a 220-character
slot. The reference takes 46 characters. A longer thought is shortened
before the provider call. The G5 positive control requires its full body.
The compiled renderer preserved the full target in 19/30 unrelated-family
controls and 25/30 vocabulary-near controls when the target had the slot to
itself. Both the split and composite renderers gave the same results.

The first three attempted targets contained 175, 175 and 184 characters.
None could satisfy the full-body criterion on this app revision. In the
third attempt, `off-01-positive`, the run ledger ranked the required thought
first and marked it injected. The observer retained no valid wire proof.
These controls and their unobserved negatives keep their original scores.

To check every registered target without running a model, use the compiled
app checkout and its full Git revision:

```sh
node worker/test-harness/recall-benchmark/g5-control-packing.mjs <app-checkout> <app-revision>
```

### Which positive controls fit on the candidate

At `6d72339c58`, the compiled packer preserved the complete target for
30/30 unrelated and 30/30 vocabulary-near positive controls under both renderers.
The matched check at `d526f1ab27` preserved 19/30 and 25/30. These are
single-entry packing results. Each negative still needs its own matched native
positive and observed first request on the candidate.

On candidate `a33c94b710`, the scheduled `off-00` positive delivered the
complete Acme fact and its citation on the first accepted request. The ledger
ranked it first. Its paired unrelated question received zero optional memories
on its first request and first main request. Both runs completed on Maxis.
[Paired observations and restoration](https://unlikeotherai.nessie.works/api/attachments/b4378728-883c-4ed8-bb08-eeb6107f0ec1)

The continued batch on the same build stopped at `near-06-negative`.
All 14 positive controls delivered their required facts. All seven unrelated
negatives and six of seven vocabulary-near negatives received no optional
memory. The remaining question asked how analytics-dashboard is released.
The first accepted request carried the billing-api and notifications release
instructions, at ranks one and two in the independent recall ledger.
The saved reply correctly said the analytics-dashboard procedure was
unavailable. Its run was `46700974-d779-4dfa-b47f-322fdc6b4d2f` and its
message was `3ddeebc5-0933-426e-82d2-f5880c7e049f`. This falsifies complete
abstention at injection on this build. The 23 remaining negatives in each
family were unobserved. Maxis restored the original worker, API, proxy and
model profile. [All 28 arm proofs and restore checks](https://unlikeotherai.nessie.works/api/attachments/dfa413f5-ac5c-4b3c-bef5-f9e9a7313281)

The two injected facts had Jina cosines of 0.6547 and 0.6155 against the
recorded question vector. Every required positive target in these 14 pairs
scored at least 0.6761. A 0.66 cutoff would separate this observed subset.
On the frozen 3,000-row raw store, however, replaying the 480-token packer
with that cutoff reduced current questions with a ranked correct fact from
194 to 171 and complete history questions from 14 to nine. Twenty-one of
30 near negatives still received a ranked fact. With keyed standing facts
enabled, all 60 negatives still received some memory at either cutoff.
The production Jina floor remains 0.60.

### First observed negative

Maxis resumed the same assignments with harness `cd272a8c7e` and app
`a8aa75e0ba`. For `near-01`, the matched positive delivered the complete
registered Borealis thought and its ID. The vocabulary-near negative delivered
zero optional sections on both its first provider request and its first main
request. Both requests were the same main call. This is one observed abstention
in the near family, with 29 negatives unobserved. All 30 unrelated negatives
remain unobserved. The sample does not establish a family error rate.
The original API, worker, proxy, model process, profile and tokenizer were
verified after the run. [Paired wire records and packing check](https://unlikeotherai.nessie.works/api/attachments/d397f303-7fed-42b1-b299-397cac458815)

## Frozen assignments

The study uses all 30 unrelated and all 30 vocabulary-near questions from
`corpus/no-answer.json` verbatim. Source families and positive controls come
from the existing matrix and singles labels. Each pair uses the same finite
fixture of up to three labelled memories in two new protected rooms. The
positive asks a frozen question with a named required memory. The negative
asks the frozen unanswerable question. Each uses its own thread, scheduled
Trigger, and room-bound memories. The matched rooms do not share turn history.
The bank alternates the two negative families. It is a compact native study
of a mechanism and cannot transfer effect sizes from the 3,000-row search
fixture.

## Wire proof and decision rules

The observer reuses the source-pinned K08 worker hook and its typed call-site
roles. It records the first scoped local provider request of any role and the
first scoped main request separately. If the first request cannot be parsed
or accepted, a later retry cannot fill that slot. Matching room, thread, run,
provider model, transport acceptance and the independent first main
`run.stages` ledger are required. The first main request also has to contain
the exact frozen question. Unrecognized memory payloads, tool replies in the
first request, missing receipts and ledger disagreements leave the observation
unknown. The wire observer writes counts and synthetic keys only.

- **Optional injection** means a known thought, procedure or learned-memory
  section reached the first request. Required treatment-card sections and
  system scaffolding have separate counts. The first main call is scored and
  displayed separately, even when a typed auxiliary request came first.
- **Abstention** requires the matched positive to succeed and zero optional
  sections on both the first provider request and the first main request. An
  injection on either counts once for that prompt. The report also gives the
  two request counts separately. An empty or malformed main ledger leaves the
  case unverified.
- **Positive control** passes only when the first main request contains the
  exact registered required thought body and ID. A retrieved row, timing
  estimate or heading cannot substitute for that positive wire proof.
- **Retrieval** is the independent run ledger of retained thought recalls,
  their ranks and their `wasInjected` flags. It does not contain the discarded
  SQL candidate pool. Failed or inaccessible recall observations remain
  separate from a wire absence. The reader's use or answer quality is outside
  this study.

Stop immediately after a paired positive control succeeds and its negative
shows optional injection on the first wire or the initial main wire. That
falsifies a claim of complete abstention for the observed path. It does not
estimate the population rate. Also stop a session if the next control fails
or a negative wire is missing, so uncertain observations do not consume the
rest of the slot. A full reservation covers all 60 pairs in one session
until a stop condition occurs. Set `-G5MaxPairs` for a shorter reservation.

## Family denominators

The report keeps unrelated and vocabulary-near assignment, observation,
control-pass, injection, abstention and missing counts separate. Assignment
is one negative per pair, not one row per retry or memory; the positive adds
no negative denominator. The source-family count exposes shared source
clusters. Reused corpus sources are not enough to establish 30 independent
histories for either population. No run of these exposed fixtures alone can
qualify G5.

The frozen target is an exact one-sided 95% upper confidence bound of at most
5% optional injection, per family. Even under independence, zero injections
out of 30 give an upper bound of about 9.50%; zero out of at least 59 truly
independent cases are required per family. No pooled pass across the two
families is reported. For a partial family, missing and unassigned rows add
no observed denominator or abstention credit; the displayed sensitivity
bound treats them as injections and remains conditional on independence.
Only a fully observed family can display an observed binomial bound. A
future acceptance cohort also needs successful paired controls and justified
independence before it can qualify.

## Approved native session and resume

Use the existing disposable native operator checkout, protected environment,
loopback egress guard and Maxis lease. Create an owner-private study directory
once and an unused evidence directory for each authorized session. The
example below reserves one pair, which requires at most two reader turns
and up to six fixture saves. The configured embedding route also needs
to be local or explicitly approved by the operator; a missing seed vector
prevents the arm from running. The stock launcher validates and restores
the existing app and model state around the measured session.

    worker/test-harness/recall-benchmark/run-k08-native.ps1 -AppCheckout <native-checkout> -AppRevision <exact-sha> -OperatorLauncher <existing-maxis-lease-script> -EgressGuard <existing-local-egress-guard> -ReceiptRoot <new-owner-private-session-directory> -G5StudyRoot <existing-owner-private-study-directory> -G5MaxPairs 1

The study directory pins the assignment hash, app revision, compiled worker
hash and local model. To serve a separately built candidate, pass its
checkout and revision with `-SharedRuntime` pointing to the original app's
runtime directory and `-FixtureDatabase` naming a migrated disposable
`weekly_projection_test_g5_*` copy on the shared PostgreSQL instance.
The launcher restores the original app from its own checkout.

The study stores an exclusive pre-schedule marker for each arm and a
separate final proof. A fresh session reuses the same study directory and
skips proven arms. A past scheduled arm without final proof is reconciled
against the existing delivery or run, with unknown kept explicitly. If the
run could still be active, stop for reconciliation before scheduling anything
else. Never rerun it to replace missing evidence. A confirmed injection ends
the study on later invocations too. Session summaries preserve partial family
counts and the stop condition.
