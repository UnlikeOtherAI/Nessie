# Production evidence

[Evaluation overview](overview.md)

## Live retest after PR #1148

Main `03b4f698d89bc927dc596920d8c4f50018c2dcd7` passed CI
`37653232329` on its third attempt. All substantive first-attempt jobs passed,
but GitHub failed the queued aggregate job; its individual retry had a startup
failure. The full retry passed. Deploy `37657530367` succeeded, and API,
worker, admin and public-web containers plus public API health were verified
before the unchanged Hotel and Packaging requests were sent at 17:22 UTC.

| Case | Observed result and durable evidence |
| --- | --- |
| Hotel's unchanged long-work request | Run `ae9c6be5-9d70-42f8-b564-0bff04db42d2` made five successful main calls on `deepseek/deepseek-v4-flash`, discovered web/delegation tools and attempted three parallel `delegate` calls without being told to delegate. All three failed; two reported unknown execution usage and one exhausted child capacity. The parent stopped honestly and created no Goal. This proves spontaneous selection, not completed research or inherited worker routing. Two child ledger labels say `deepseek-flash`; their exact requested route remains under investigation. |
| Ordinary form follow-up in that conversation | Run `a1637635-62a6-4253-a337-45722e28203a` failed on its first main request, before tools: DeepSeek required missing `reasoning_content` in prior assistant history. Original message and failure remain intact. |
| Same form request in a fresh conversation | Thread `e86339b4-8679-4020-9114-6f40bf6d5c07`, run `6e7136d5-4210-4597-a046-527d07259b51`, produced card `1fb8a4de-ff56-468c-85cc-0db459dea302`. Empty submission was rejected with a generic error. Fictional property, 600 kg/week, £900/week, Monday/Wednesday/Friday and a no-contact note were saved at 17:38 UTC. Database readback and reload verified the immutable answered card. The generated reply thread then hit the same DeepSeek rejection, so continuation is not a pass. |
| Packaging's unchanged setup request | Run `92e4d1ee-bfbd-4a40-81eb-3bf46597be17` used selective reference groups and real `agent_tool_catalog` calls, avoiding the former repeated full-reference paging failure. It then timed out during inference before posting a proposal or creating an agent. The ordinary recovery message “Please try again.” was sent separately; it is not a rewritten baseline. |

Further live results at 17:43–18:05 UTC:

| Case | Result |
| --- | --- |
| Secure input | Hotel run `f1eb4768-212b-41ef-863d-cb72ce504dc8` found and posted a masked personal-secret card without tool-name coaching. Card `4e82235f-b164-4476-8cf4-7af02c2e504f` resolved at 17:50 UTC; a synthetic noncredential was saved as `WILLOW_HOTELS_TRIAL_KEY`. Readback found active personal metadata, empty ordinary resolution values, zero fixture-value occurrences in the conversation and posting tool receipts. Reload showed “provided” only. The automatic reply again failed DeepSeek history replay. |
| Packaging recovery and acceptance | Retry run `a608dec1-5424-49e9-966e-b0f935dd9368` posted proposal `58cbf084-377e-445f-9e65-11bee73b47f0`, then created agent `112f16e0-6b4b-4c23-b159-09ca543e1b48` at 17:47:54 while the card was still pending. Acceptance at 17:49:50 triggered `f670a578-4ef3-4561-8e30-c29a6ccf8d7f`, which created duplicate `7a35daf0-b84f-4447-9a92-8ff8a22e81fe` at 17:51:04. Both saved DeepSeek V4 Flash. Root corrected the Designer prompt to suspend on its proposal and reuse previously created setup; live retest remains open. |
| Linear discovery | Thread `5b2629af-fb95-4d88-840a-5a11dca252b6`, run `4392250a-aba7-421a-b010-3aef99605913`, discovered installed Linear and attempted workspace/team/project reads. All three were refused by the private-context destination boundary. The response reported no writes and offered a long placeholder draft; no login popup or completed Linear action was verified. |
| Supplied-data spreadsheet | Independent Luna thread `29e984b6-6432-4fd7-a9ee-173230d4c6c1`, run `6f3ed664-7d6a-489b-9143-00f7e025f898`, created page `57628822-1541-46de-a2c7-595c27d29bf0` and read its range after recovering from a missing space id. Fictional £250/£220/£275 weekly values and 52 weeks produced £13,000/£11,440/£14,300. Both the live sheet and exported XLSX retain multiplication and MIN/MAX formulas. Export returned HTTP 200 and a 6,729-byte workbook, SHA-256 `f921db4af0f160b6fec0ea6551a24b22670b7f007a572cd71af46a996cfdfdf2`; native Excel opened Quotes A1:D9. The browser download listener timed out despite the file arriving. Some headings clip in default narrow columns. This proves supplied-data artifact/export correctness, not researched-data or polished formatting. |
| Supplied-data chart | Luna's unchanged opening-week prompt in thread `1bb37b92-0815-495c-85a6-5be75b6aac32` produced response `cc084210-dc9f-4436-b88c-e4b053ae0f7a`: rendered text-bar charts and a table, fictional labels and correct values. Monday £140/18 = £7.78 per occupied room is highest; other days are £7.50 except Wednesday £7.24. Run `737b91d5-6229-4b9d-8d2a-58f416424e2f` completed with actual main DeepSeek V4 Flash and zero tool calls, so it does not verify a chart tool. |
| Conversation UI | Opening the secret card's replies initially retained the previous laundry root card; reload corrected it. Packaging's saved agent page Open conversation returned to idle without opening a thread. Both remain tracked with the generic required-field error for a separate rendered-flow repair. |

The exact-team Nessie change is now live: main CI `37659642860` and deploy
`37662178770` succeeded; API, worker, admin and web report image
`64aad9507561e286414caadd453236ab86848ffe`. Remember authority follow-up passed
60 API and 8 client/schema tests with zero skips on Minis. Its integration tree
matches the tested branch. PR #24 merged as
`8c055bc18ea85d4baa64062aca10de9341164e9f`; main build `37664210048` passed,
then its deployment preflight refused pending migration 012 beyond the reviewed
ceiling 010. Image build, SQL application and restart were skipped. Production
memory remains disabled, with existing service images unchanged.

The fixed Cedar Charge brief was submitted using **Set goal** in fresh thread
`46bed1a3-f80f-40a0-ac1b-e6ab3ab40180`. Run
`026f80b7-2775-4ae5-bbe3-5137113b08dc` admitted OutcomeJob
`34bad232-2a32-4e1f-8764-29192692f2bf` with five required criteria and original
request bytes. Independently recomputed SHA-256
`c9814e2cd629c934ce533643e29bd52e540e193f73ecc601539bd206fd6055f4`
matches the saved revision. The run's context manifest marks the assignment
protected. Three spontaneous helpers failed in the same accounting path and
the helper return surfaced a generic service error. Pause at 18:08 UTC and
Stop at 18:11 persisted without changing revision one. The stopped card still
shows its prior “Paused by the person” detail, a minor presentation defect.
Forty-nine archive records exist, but neither real compaction nor model-driven
archive retrieval happened; those checks remain open.

The form request was: “Can you put a short form in this chat so our hotel
manager can give you the laundry details? Ask about weekly linen volume,
budget and collection days.” This explicit capability probe is separate from
the initial uncoached business request.

Nessie PR [#1149](https://github.com/UnlikeOtherAI/Nessie/pull/1149) merged
as `64aad9507561e286414caadd453236ab86848ffe` after all required checks.
The push-triggered deploy `37659642426` actually shipped `03b4f698d` again;
its successful event title is not proof that the memory-token change is live.
Remember's independent source review found stale pending-index authority,
read-grant SQL mutation authority and a stale published OpenAPI schema. PR #24
corrected those source defects and retained the remote-revocation-before-COMMIT
race and real deployed two-replica UOA acceptance as release blockers. Production
memory remains disabled and its migration ceiling remains 010.

