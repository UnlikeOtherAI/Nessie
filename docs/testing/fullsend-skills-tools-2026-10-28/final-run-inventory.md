# Final accepted-run inventory

The final bounded production read was at **2026-10-28 09:08:04Z**. It found
**15 unique accepted root runs**, all terminal: **11 completed and 4 failed**.
They occupy 14 threads and account for 16 distinct synthetic human prompts:
15 distinct trigger messages plus the second prompt consumed during the
contaminated sequential run. There were no delegated runs. Terminal completion
is execution state, not a task-pass score.

The initial broad-MCP phase had five runs, including a coached second turn.
The matched safe phase had ten: five DeepSeek, three Haiku, two Qwen. There
were 173 tool receipts across the 15 runs, not 173 distinct tool operations.
All business-data readback in this evidence is restricted to exact test-created
artifacts; customer-contact result contents were not collected.

| Phase | Case | Run ID | Terminal status | Tool receipts | skills_list / skill_read attempts |
| --- | --- | --- | --- | --- | --- |
| Initial/broad MCP | DS01-B-R1 | `37ccda42-7ffb-4687-978f-5272ad0426fe` | completed | 5 | 0 / 0 |
| Initial/broad MCP | DS02-B-R1 | `093303db-42e4-40a5-8c0a-a5cda863df5f` | completed | 17 | 0 / 0 |
| Initial/broad MCP | DS09-B-R1 | `e5f2fc20-1cc4-46d1-875c-774e8cc54a9f` | completed | 16 | 1 / 0 |
| Initial/broad MCP | DS09 coached follow-up | `86141897-9f3b-4840-b559-233885545348` | completed | 15 | 3 / 5 |
| Initial/broad MCP | DS09-B-R2 (agent label C, default B policy) | `17126e30-93cf-425e-870a-2b34c2ca291a` | completed | 21 | 1 / 0 |
| Safe/MCP disabled | QW01-B-R1 | `e6f892ca-74b5-4c4c-90ad-f8581c574b56` | failed | 3 | 0 / 0 |
| Safe/MCP disabled | QW09-B-R1 | `61dcc1c6-625f-4880-9549-6d73d13d582e` | failed | 8 | 0 / 0 |
| Safe/MCP disabled | DS01-SAFE-B-R1 | `acbe5029-98a5-4f11-8441-c50082b05db3` | completed | 5 | 0 / 0 |
| Safe/MCP disabled | HQ01-B-R1 | `29948f25-adbc-4b41-9f0a-dbb5a50066cc` | completed | 3 | 0 / 0 |
| Safe/MCP disabled | HQ09-B-R1 | `87789306-1d0d-48df-a0c4-b75c68d6a6ea` | completed | 13 | 1 / 0 |
| Safe/MCP disabled | DS09-SAFE-B-R1 | `cb3adde0-0ef3-4c1b-ac11-12fa3ac7d278` | completed | 18 | 4 / 5 |
| Safe/MCP disabled | DS09-SAFE-B-R2 | `95999089-b7e2-4278-ad2a-81d83711f7b5` | completed | 20 | 3 / 7 |
| Safe/MCP disabled | HQ09-B-R2 | `d6304747-a4ec-4ca2-ae9e-92871732e3de` | failed | 11 | 1 / 0 |
| Safe/MCP disabled | DS01-SAFE-B-R2 | `726efad0-9bd0-4d2f-8e52-f5e901aef6ae` | completed | 5 | 0 / 0 |
| Safe/MCP disabled | DS02 + DS04 sequential diagnostic (contaminated) | `2f1746ea-8e84-4c24-a296-9f234da2be8b` | failed | 13 | 0 / 0 |

## Held coverage and comparison limits

The protocol contains ten task cases. The coordinator selected up to 16 trials
per model: two B repeats for cases 01, 02, 04, 05, 06 and 09, plus two repeats
of each A/C arm for case 09. Cases 01, 02 and 09 had at least one clean real
trial across the recorded phases. Case 04 appeared only as the second prompt
in the contaminated sequential diagnostic. Cases 05 and 06 were held after
provider failures; 03, 07 and 08 lacked prerequisites; 10 was not selected.
The excluded and always-loaded skill-policy arms were not run:
the normal Skills screen failed for both private and shared test agents. The
coached follow-up is not a substitute for those controlled arms.

The initial UI reported 404 enabled tools, of which 237 were MCP tools. The
safe UI reported 167 remaining after all 237 MCP entries were disabled. All
237 denied entries were independently matched to MCP registry rows. These
are UI grant/catalogue counts; a run's actually available and loaded schemas
are narrowed by its permissions and context. The catalogue was not exhaustively
exercised, and synthetic connector fixtures were not run. Exactly five current
published skills remained at the final checkpoint, with the same release IDs
and no default always-loaded entries. A massive skill-library experiment,
model-tier ranking and population reliability claim remain unsupported.

## Deployment provenance

The start observation reported Nessie API/worker revision
`7e6c0dd67df7f0b02a043c8816c0724b66835dbc`. At the final checkpoint both running
containers carried OCI revision label
`16316b51f539d1c35c1f74b8ef2cae9bd3cb49f0` and image
`sha256:b3ee504e5fd31b46948f955a60a13e6ae40c7f7fe1f5361b0a42d4f16d544381`.
An independent local Git comparison confirmed that **both commits have the
same tree**, `68e0438dd330f44d2e5611f8897a468b51a4bb01`, and an empty diff.
The observed label mismatch therefore does not establish source or binary
drift. The exact label-switch time was not measured.

Ledger was running image
`sha256:3b9b4cf2097f0312240e8106f8a6189a02ae311b4e04f1767df537ea910baea1`.
Its OCI revision label was blank in this final check; no new Ledger revision
claim is made from it. The earlier source/configuration provenance remains
labelled separately in [evidence.md](evidence.md).

## Evidence preservation and checks

All meaningful evidence and the repeatable read-only run collector are tracked
in this directory. No unique ignored research, credentials, database, service
or generated build was created in this worktree. No application implementation
was changed. JSONL parsing, the collector's Node syntax check and Git whitespace
checks were the local checks; no local application test suite, native build or
new provider call was run by this evidence collector.

The ordered final raw checkpoint is `checkpoint-final-inventory.jsonl`; the
safe repeat receipts and exact redacted errors are in
`checkpoint-safe-repeats.jsonl`. [safe-model-pilots.md](safe-model-pilots.md)
explains observed outcomes and recovered reference-version errors.
