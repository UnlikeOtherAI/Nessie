# Normal-browser evidence on 6b40dc079c

The raw-message capture and current-request exclusion changes worked in live
browser use. The missing-document recovery gate failed all three fresh cases.
These results do not establish a controlled learning-quality gain.

## Environment and entry point

Source: `6b40dc079cabc9c4cdbfde1fbd2264b8297ec132`, on Maxis, 5 November 2026.
PostgreSQL used port 55440, the API/embedded worker 55448 and the admin preview
55449. Chrome on Minis reached the preview through an SSH tunnel. Inference
used the existing local Strata `qwen3.8-flash-next-gsq-rco-iq3_s`, temperature 0,
with a verified 262144-token serving window; embeddings used the existing local
Ollama alias. No paid model route or new model download was used.

A fixture owner signed in through normal login. The UI model catalogue was
empty, so only agent configuration/model selection was seeded. No memories
were planted. Earlier ordinary browser conversations and explicit human
corrective feedback supplied the history; this is not a clean-room estimate
of the prompt changes. Agent creation/model admission was not verified here.

Every request below used New conversation and the ordinary message composer.
No request named a memory tool. Times run from execution start to completion;
call counts include unsuccessful catalogue calls.

| Request | Calls | Seconds | Observed result |
| --- | ---: | ---: | --- |
| 17 x 23 | 0 | 52.693 | Answer 391; no applied memory |
| Existing Juniper Studio dossier | 6 | 73.931 | Read the published file, correct link and four headings; clicked link and inspected file |
| Amber Grove deployment readiness | 13 | 122.255 | No invented blockers; overstated what the search miss established; failed call limit |
| Cobalt Fern contract renewal | 7 | 73.034 | Qualified miss, no invented renewal date, asked for location; failed call limit |
| Saffron Ridge incident review | 11 | 119.233 | Qualified miss, no invented root cause, asked for location; failed call limit |

An additional mistaken request named Juniper Cove PLC rather than the stored
Juniper Studio Ltd. It took 12 calls and 172.609 seconds. The answer recognised
the different names and read the near-match, but overclaimed absence and failed
the call limit. It remains an additional failed trial, not a positive lookup.

## Capture, recall and task state

All six requests stored their original text and provenance through the real
capture path. Each capture ledger contained an embedding invocation and zero
generative invocations. Earlier Bay Cedar and Silver Tern captures had two and
one chat invocations respectively. The requests differ, so end-to-end latency
and token totals are not matched comparisons.

For the wrong-name Juniper request, raw thought
`08bbb963-7609-4553-be88-d05974b57e2a` was created at 01:31:02.436Z, before the
first memory search at 01:31:22.222Z. It had no recall row in that run. None
of the six current-request copies had a recall row in its own run. The stored
copy was preserved; previous requests remained searchable.

The three existing customer dossiers retained the same published version IDs
and each still had one version. No knowledge page was created after the first
request in this round. The recorded task calls were read-only. Background
memory consolidation is a separate product activity, not a task-document write.

Two conversation.title jobs exhausted three attempts with the local provider's
HTTP 502 invalid-JSON error: `5dac6544-5f63-4c8c-8236-67e62650ac0c` from the
older Maple run, and `24a05cf6-d3e3-41c1-91a6-3922234fa2fb` from the mistaken
Juniper lookup. Both remain intact. No memory job was dead at this checkpoint;
this report does not claim all background jobs succeeded.

## Evidence and remaining work

Raw results and screenshots are retained under
`C:/Users/ondre/Artifacts/nessie-memory-proof-20261104` on Minis and
`D:/BuildArtifacts/nessie/memory-proof-20261104` on Maxis.
`browser-proof-manifest-6b40.json` lists each raw result's SHA-256 and run/thread
IDs. Its SHA-256 is
`BE0A2C86BF23525B0010D80166351426CB7232A132D7C3052A8CD7DFEC24F1B0`.
`browser-read-only-state-6b40.json` records the final document/version audit.

The later automatic-recall provenance label is not included in these results
and needs its own final-build verification. The proposed runtime discovery
limit is a design awaiting owner agreement; it is not implemented. The frozen
54-case comparison, both small-reader gold floors and any eligible confirmation
are reported separately. Production Remember remains disabled.
