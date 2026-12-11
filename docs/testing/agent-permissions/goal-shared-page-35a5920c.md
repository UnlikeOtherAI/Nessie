# Goal successor reads an explicitly shared page

Case 17.01 passed on product `35a5920cbf0a55a0cdbf3ed096ff8e8a379ad2a3` with fixture `b11515731fb464d7532da851b796f789f4d8bf23`. The comparison covers the signed member and the inherited Goal reading the same version of one native Knowledge page in the selected team. The historical false refusal on `306835dc1b3dde6e9c6f98a96f9c1f415e5934d4` remains recorded at `7513e1632f25602f908618aa7e90a049cca9faf7`. Only this case was measured on the successor. [Successor receipt](35a5920c-goal-page-receipt.json) · [Historical receipt](306835dc-goal-page-receipt.json)

| Share at read time | Signed resource API | Goal successor using `kb_page_read` |
| --- | --- | --- |
| Current | HTTP 200, page marker present | Read allowed, same marker present |
| Revoked after Goal admission | HTTP 403, marker absent | Read denied, marker absent |

The signed and worker attempts each have their own request identifier in each arm. The two Goals used separate threads and root runs. The independent read-only observer recorded one start for each successor and inspected its persisted tool result. The fixture used inert synthetic records, PostgreSQL 16, Node 24.23.0 and a loopback-only scripted provider on Minis. The normalized scorer checked 1 case and the source check verified 6,994 product blobs. [Archived evidence](35a5920c-goal-page-comparison.tar.gz)

## Independent checks

The focused regression passed on Minis. It exercised the exact grant, reader, page version and placement, a restricted version, sibling and listing denials, a machine actor, revocation and replacement of the grant, and the separate publication check. Reading an imported native page used its stored body without opening its retained file. Runtime and worker TypeScript compilation and focused lint passed.

A separate manual check used the signed HTTP handler and the normal page-read tool with a disposable member. The signed read returned HTTP 200 and the body contained “Manual fern sample.” The tool returned that text and one `knowledge_page_share` receipt. Revocation returned HTTP 204. A second signed read returned HTTP 403 and the tool denied the read with an empty source sink. The before and after signed request identifiers were `f1f3e5f3-6268-4a4e-805d-b56d27481bb2` and `f087a32d-7374-4475-bd46-3af192a84ed9`. This check exercised the application interfaces directly. Browser rendering was unverified.

## Replay

From the repository root, run the two offline replays independently.

```sh
python docs/testing/agent-permissions/replay-goal-page-successor.py
python docs/testing/agent-permissions/replay-goal-page-comparison.py
```

The successor replay checks the archived raw evidence, normalization, distinct attempts and score. The historical replay reproduces the earlier 75 passes, 1 failure and 1,228 unmeasured cases on the earlier product. For the live fixture on Minis, use the fixture revision and the recorded product pin.

```powershell
wsl -e env GOAL_CHECK_RECEIPT=1 GOAL_PRODUCT=35a5920cbf0a55a0cdbf3ed096ff8e8a379ad2a3 bash scripts/agent-permissions/run-goal-page-minis.sh
```

Builderella timed out before issuing a job ID. The checks used the bounded, warmed environment on Minis. The full suite was unmeasured.
