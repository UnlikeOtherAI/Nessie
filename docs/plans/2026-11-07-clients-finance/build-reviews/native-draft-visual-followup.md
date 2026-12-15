# Draft visual follow-up

The reviewed fixes visibly improve draft validation, recovery, saved-name clarity and deletion. No new major issue was found in that tranche. One previously reported major issue is still visible in the unchanged evidence chooser: same-name files cannot be confidently distinguished before linking or confirmed afterward. Three minor follow-up issues are described below. This report does not accept a native Finance capability or close the coordinator's pending client/Apps work.

## Identity, evidence and method

- Review date: 8 November 2026. Reviewer host: Minis, Windows; capture host: Maxis.
- Tool-prepared isolated worktree: C:/Users/ondre/.t3/worktrees/Nessie/t3-1f670f52.
- Branch: t3/native-draft-visual-review. Initial HEAD: 9a3cbf3c7bf6165a4754d4b303befed7fd2d764f. Initial git status was clean, verified before any edit.
- Ownership: this report and [its coverage JSON](native-draft-visual-followup.coverage.json) only. No product source, canonical acceptance/progress file, screenshot or input index was changed.
- Read the applicable supplied global instructions and repository AGENTS.md, skills/ui-design/SKILL.md, the local Unslop skill at C:/Users/ondre/Projects/nessie-skills/skills/unslop/SKILL.md, [finance-drafts-live.md](../../../testing/finance-drafts-live.md), the [original review](native-start-visual-review.md) and [disposition](native-start-visual-disposition.md).
- ChatterBox tools were unavailable. No board registration or inbox check is claimed. Findings return only to the assigning coordinator through the task result; no siblings were contacted or workers delegated.

Input: C:/Users/ondre/.nessie/testing/clients-finance-build/bfed48d83a3919af1c8a8e0376df06f87ca01f75/draft-review-21/review-index.json

Index SHA-256: 5b928c59500b7d0582a99738065cb73477fe35bbad66ce9ce5975d635fd5dc68.

Actual rendered revision: bfed48d83a3919af1c8a8e0376df06f87ca01f75. The index identifies integrated admin fence 27f82302ac; read-only Git comparison confirmed no admin/src differences between capture revision and full fence 27f82302ac8fe9efc995b4904e02a627d6aedb20, or between that fence and this review's initial HEAD. This is a source comparison, not a new execution of the application at this review's HEAD. Later ledger infrastructure and harness work receives no visual or runtime acceptance here.

The supplied finance-drafts-real-router-v1 manifest is completed, records Maxis and the capture revision above, contains 60 evidence entries and has zero failures. Its SHA-256 is 8a3de0db09dcd624456c53d4d659333d868765b10146748630c64d9f84f7b534. Those runtime results remain parent evidence; this worker only read the manifest.

All 55 indexed original PNGs were individually opened with the image-capable view_image tool using original detail, with no resizing, contact sheet, OCR or filename-only substitute. This includes files with duplicate hashes. Every local file's SHA-256, PNG signature and dimensions matched the index, and all 55 exact paths are unique. Coverage is 21 desktop images at 1280×900, 27 phone images at 390×900 and seven locale images at 390×1800, identified by the fixture as 390 px/200%. The coverage JSON records a separate inspection result and observation for every path.

I considered the next action a first-time person could identify and the saved/current state a returning person could understand. Severity follows the original review: major materially impedes the depicted decision; minor has a visible route forward but confusing copy or presentation. Optional preferences are kept separate.

## What the current pixels establish

| Prior finding | Visible result | Limit |
| --- | --- | --- |
| V01, draft reflow | I049–I055 wrap the introduction, party heading, Choose client action and visible long current-name fragment inside the image. I036/I045 also show normal-phone copy actions fitting. The earlier right-edge clipping of the current-record sentence is not visible here. | All enlarged captures stop inside the long name before the copy action, saved fields and country hint. They do not prove those lower controls at 200%, nor the pending client-context screens or native chrome. Do not close all of V01 from this set. |
| V02, field feedback | I013/I038 retain 12,50 and show individual red borders, decimal guidance, discount guidance and a tax-choice error. Not saved and Go to first error make the next step visible. | These captures establish presentation for the displayed line errors only. Focus movement, field association, announcements, other validation branches and correction-to-saved behavior remain runtime evidence. |
| V03, recovery placement/actions | I002/I023 put Continue from current saved version before the long previous copy, visibly in the phone's first viewport. I015/I040 show Try saving again beside the storage refusal. | Copy still needs the minor F01 clarification. Storage success, immutable attempts and continuation safety are not proved by a picture. The four later conflict-continuation captures are absent. |
| S02, deletion | I003/I024 clearly explain removal, no restoration and retained history. I004/I017/I025/I042 show This draft was deleted. Its history is retained. and Back to invoice drafts; no uncertain-outcome action remains in these known-result bodies. | No restoration, persistence or stable-ID behavior is inferred. Retain reconciliation for truly uncertain attempts. |
| S04, names/read-only clarity | I012/I020/I036/I045 distinguish current Clients names from saved draft names and explicitly name the copy destination. I019/I044 explain retained details during CRM refusal and retain copied-from-Clients provenance. I047 explicitly explains View only. | F02 identifies residual editing instructions in View-only. Country code is visible in some desktop bottoms, but its helper is outside the supplied frames; seven-locale lower-field/copy wording cannot be reviewed from I049–I055. |
| O02, payment terms | I015/I018/I040/I043 visibly use a labelled multiline Payment terms field; the supplied sample is fully readable, including the desktop line break. | This supports the visual preference's implementation for this text. It does not prove saving or arbitrary-length editing. |
| S01, introduction | Ordinary draft/inventory captures now explain automatic saving and that a draft creates neither an invoice nor an amount due. | The separate home/Help/new-draft status wording remains as noted below. |

## Minor follow-up findings in the reviewed fixes

### F01 — Conflict recovery still makes the person translate internal words

Images: I002, I023. [I023 — 390-competing-tab-conflict.png](<C:/Users/ondre/.nessie/testing/clients-finance-build/bfed48d83a3919af1c8a8e0376df06f87ca01f75/draft-review-21/draft-shots/390-competing-tab-conflict.png>) shows the phone placement; [I002 — 1280-competing-tab-conflict.png](<C:/Users/ondre/.nessie/testing/clients-finance-build/bfed48d83a3919af1c8a8e0376df06f87ca01f75/draft-review-21/draft-shots/1280-competing-tab-conflict.png>) shows desktop.

The continuation is now easy to find, so the former major placement problem is visibly improved. However, the first action still says Check outcome, the explanation says local words, and the section is PREVIOUS LOCAL WORDS. A first-time person must work out whether outcome means saving or something financial; a returning person must work out whether the faded fields are the saved draft or a recovery copy. The copy also repeats Changing this field updates only this draft beside a read-only previous-copy field.

Use these exact source strings:

- Status: “This draft changed elsewhere. Your unsaved changes have not replaced the saved version.”
- Reconciliation action: “Check save status”. Keep it when the canonical recovery state requires it; this review does not request removing a supported reconciliation path.
- Previous-copy heading: “Your unsaved changes”.
- Previous-copy explanation: “These changes are kept on this device. They are separate from the saved draft and will not be submitted automatically.”
- Continuation: “Continue from saved version”.

Keep the continuation above the previous-copy fields. Suppress the editing helper in that read-only copy while retaining provenance; “Name in your unsaved changes” is a precise field label there. Do not merge those words into the current version, restart autosave during a conflict, replace an immutable attempt or discard evidence to recover.

### F02 — View-only gives contradictory editing instructions

Image: [I047 — 390-view-only.png](<C:/Users/ondre/.nessie/testing/clients-finance-build/bfed48d83a3919af1c8a8e0376df06f87ca01f75/draft-review-21/draft-shots/390-view-only.png>).

The new View only notice answers the permission question clearly. Below it, Bill to still starts with Choose the business or person, and the faded Name on this draft field says Changing this field updates only this draft. These instructions imply an action the same screen says is unavailable. This is a minor copy inconsistency, not evidence of an authorization defect.

In the read-only state use “The business or person named on this draft.” for the Bill-to explanation. Omit the editing helper or replace it with “Saved name on this draft.” Keep the explicit View-only notice and source/provenance explanation. Apply the same read-only treatment to the previous-copy presentation in F01; retain editable wording in the editor.

### F03 — Desktop fields in one row have uneven control positions

Images: I002, I012, I015, I018, I019, I020, I021. [I019 — 1280-retained-during-crm-denial.png](<C:/Users/ondre/.nessie/testing/clients-finance-build/bfed48d83a3919af1c8a8e0376df06f87ca01f75/draft-review-21/draft-shots/1280-retained-during-crm-denial.png>) shows the name/provenance case; [I018 — 1280-receipt-recovered-after-reload.png](<C:/Users/ondre/.nessie/testing/clients-finance-build/bfed48d83a3919af1c8a8e0376df06f87ca01f75/draft-review-21/draft-shots/1280-receipt-recovered-after-reload.png>) shows dates/terms.

The name and registration labels share a row, but their input tops do not. The offset grows where the name has both a helper and provenance. The due-date input and new multiline Payment terms field likewise sit at different tops. A returning person scanning across the form loses the shared row alignment; the phone's stacked layout avoids this problem.

Use the shared FormField layout so controls begin at the same top beneath aligned labels, with each helper below its own control and row height determined by the tallest field. Preserve the multiline terms and visible provenance. No replacement wording is needed for this layout fix. Do not hide useful explanations or shorten the form by removing provenance.

## Unchanged findings visible in this draft set

These are current observations of still-pending work, not regressions attributed to the fixes above. They keep the original IDs and ownership. No fresh client-context or Apps capture is present, so their other findings are neither restated as new defects nor marked resolved.

| Rank/severity and prior ID | Current visible evidence | Exact wording/action proposal |
| --- | --- | --- |
| 1, major — P-V05 | I006/I010/I027/I031 show two same-evidence.txt rows differentiated only by type/12 versus 34 bytes. I007/I028 then show only a filename with Download/Remove link. A person still cannot preview an ambiguous choice or confirm which same-name file was linked. | Reuse the canonical private viewer/source doorways with “Preview file”, “Link this file” and “Open source”. Beside the linked filename retain permitted detail such as “Source: Supporting work evidence” and the existing size/type. Do not invent dates/senders, match filenames or create another store. |
| 2, minor — P-S06 | I008/I029 tell the person to check the source without a local source-opening doorway. I034 calls metadata refusal a failed download; I033 is a genuine byte-download refusal. | Selection: “This file is no longer available to you. Open the source to check access, or choose another file.” Metadata refusal: “You don’t currently have access to this linked file. The link is kept on the draft.” Byte refusal: retain its download-specific message and add “Your draft and file link are unchanged.” Offer “Open source” only under current source permission. |
| 3, minor — P-S03 | I032 says exact selected client without a current identity; its row instead shows retained document content. I037 gives an invalid-filter message without a local reset/chooser; Back remains visible. | Readable current client: “Drafts for [current permitted client name]”. Otherwise: “Filtered to the client reference in this link. Current client details are unavailable.” Explain “Bill-to names below are saved document content.” Invalid filter: “This client filter is incomplete. Open all invoice drafts or choose a client again.” Use “Show all drafts” and “Choose client”. Never relabel current CRM with saved legal content. |
| 4, minor — P-S05 | I001/I022 retain a generic Choose client dialog, a type value without a label and search with only a placeholder. I016/I041 use Choose client for all three different roles. Visible emails distinguish the two homonyms. | Persistent “Record type” and “Search clients”; dialog/action names “Choose who to bill”, “Choose payer” and “Choose delivery contact” according to role. Preserve explicit exact selection and independent parties; no automatic name/email match. |
| 5, minor — P-S01 | I016/I041 still say Valid intent saves automatically. Desktop draft/inventory/tombstone Help explains words, intent and outcomes. I011 home copy says Finance context and broadly unavailable financial records despite a draft doorway. | New status: “Not yet saved to Finance. Complete the required fields to save automatically.” Editor Help: “Changes save automatically when all required fields are valid. If saving is paused, follow the message above the draft. Copy current name to this draft replaces the draft name with the current Clients name.” Inventory Help: “Open a draft to continue editing, or choose New invoice draft to start one.” Home: “Prepare invoice drafts or choose a client from this team. Issued invoices, balances and forecasts are not available here yet.” The parent must align capability words with what its final native surface actually enables. |
| 6, minor — P-S07 | I005/I026 say No invoice drafts in this view without a visible filter. The New invoice draft header action is already available. | For the unfiltered empty state: “No invoice drafts yet. Create an invoice draft to begin.” Keep the existing creation action; no second empty-state workflow is requested. |

Optional preference P-O01 remains visible in I014/I032/I039: every shown status is Draft intent. Prefer “Draft” when the parent next changes this inventory. This is lower priority than the major evidence choice and recovery clarity; no balances, forecasts or speculative counters are proposed. O02 needs no further visual adjustment for the supplied terms sample.

## Limits and outstanding evidence

**E01 — obscured regions.** There are no protected redaction masks in these 55 PNGs. Ten modal captures (I001/I003/I006/I008/I010/I022/I024/I027/I029/I031) intentionally blur and dim the underlying page. Only their unobscured dialog content was reviewed; blurred background words and controls are unreviewable in those frames. They were not reconstructed or unmasked. The original review's three masked assistant-privacy JPGs are outside this index, remain unreviewable and receive no new disposition here.

**E02 — frame coverage.** I021/I046 do not show the resulting lower payer/delivery selections. I049–I055 end inside the long current name before the current-name copy action, saved-name fields and country hint. The top of the scrolled I038 status and its header are outside the frame. Offscreen content is not counted as passed or missing UI. Additional settled, scrolled captures at 200% would be needed to visually judge the lower copy actions/fields in each locale. Do not truncate a protected exact identity merely to make a picture shorter. The enlarged frames show only a document icon in the header region, so they cannot establish native/browser navigation chrome or title behavior. No native app was opened.

**E03 — absent future conflict evidence.** Commit 0948212604 adds four conflict-copy continuation images to the browser journey. Per the assignment they have not been executed/captured and none is in this immutable index. Execution and independent review remain explicit parent obligations, including failed recovery-copy storage, verified retry, continuation and the separately preserved previous copy. The 60-entry manifest and I002/I023 establish no success for those later cases. This worker did not wait or poll for them.

Still images prove no keyboard operation, focus transition/restoration, screen-reader association, permission enforcement, persistence, monetary calculation, idempotency or provider behavior. A focus-looking border is only visible styling here. Runtime assertions, native/device behavior, financial/legal admission and accurate seven-locale translations of adopted wording remain the parent's work. Native ledger, issuance, country-rule and provider acceptance cannot be inferred. Xero is optional and never a prerequisite for native Finance.

## Documentation-only self-check and handoff

The scoped report and JSON were read back and checked against all 55 indexed paths, revisions, dimensions and source SHA-256 values. The input index, source PNGs and capture manifest were rehashed before commit and remained unchanged. Git diff --check and the exact two-file scope check passed. The JSON is a review artifact, not a product schema or export. No build, server, database, native app, browser session, financial operation or live provider effect was run by this worker; no product/central acceptance case was completed and no PR was created.

The parent owns disposition, fixes, translations, future runtime checks, canonical migrations, final integration and the final PR. The report and coverage are committed together on the assigned branch; the task result supplies the full commit, remote equality and final clean-status evidence.
