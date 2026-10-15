# Documents recovery consumers

This source tranche follows the accepted [server contract](documents-recovery-delivery.md).
It assembles the Documents portions of 55539dad7, a5ba20485, 6866e72f6 and
ada76a6b1, plus eeb24819f's real SSE parser/bootstrap proof, on reviewed parent
0e5be6be6. Earlier 927059233 and historical editor/browser results remain
historical evidence only; they do not establish acceptance of this new tree.

## Homes, doorways and ownership

The existing Documents New document/Edit/History doorways and standalone
document route use one KnowledgeEditorPane and KnowledgeHistoryDialog.
PageEditor keeps a save attempt tied to its mounted, uncovered editor and
submitted words. Typing remains available; a late acknowledgment cannot clear
newer words, a different destination or a replacement editor. Ordinary owning
success still clears its draft and closes. Errors remain beside the title.

Native creation persists a UUID and the exact original input in the scoped
draft, verifies local durability before sending and resolves unknown outcomes
through the actor/team/space receipt. It checks the immutable original content,
location, revision and version before adopting that page. Local page IDs never
choose the server target. Pending update/move/publication commands retain their
own revision/version and require explicit Save/Publish. A newer writer produces
a conflict; it is never adopted as an overwrite baseline. Location-only retry
uses move with If-Match and omitted position, without a content version.

Current publication-menu callers still supply required expectedVersionId.
Native retry adds revision CAS and pins the same acknowledged version. Original
actor provenance, the published-body review/share controls and private-source
restrictions remain current-main behavior. Platform Skills reuses the editor
but retains its own acknowledged ID/revision only while mounted; no native
reload receipt is invented for its provider. The stable useContentMutation
callbacks are a shared dependency of editor save ownership, with their existing
retired-generation fence retained. No profile/readers tranche is included.
The common guarded local-storage primitive lives in lib/draft-storage so both
the navigation hook and recovery facade depend downward through the layers.

## Bounded verification sources

Run package gates only after parent review and allocation, with normal Turbo
dependencies, exported DATABASE_URL and TZ=UTC. Frontend-only gates can use the
explicit dummy database; this is not PostgreSQL authority proof.

- `turbo run test:documents-recovery --filter=@nessie/admin --concurrency=1`:
  creation receipts, exact content proof, unknown-outcome reconciliation,
  pending commands/CAS, editor contracts and actual SSE bootstrap parser.
- `turbo run test:ui:documents-recovery --filter=@nessie/admin --concurrency=1`:
  actual useDraft durability/ownership, stable content mutation identity and
  the owning publication callback plus body-disclosure hook request proofs.
  This UI gate is local-only; ordinary `test` remains unit-only.
- Admin typecheck checks the current required publish signature and preserved
  provider/provenance fields after assembling the donors.
- `pnpm --filter @nessie/admin test:e2e:documents-recovery`: headless 1280/390
  actual PageEditor late-save ownership; native lost-create/reload/newer words,
  lost-publish/location-only retry and quota/same-key retry; the recovered
  page's real publication action and published-body review/share dialog;
  standalone Edit, late acknowledgments and replacement editor ownership.
- Existing real Platform Skills router journey with
  `PLATFORM_SKILLS_SAVE_OWNERSHIP_ONLY=1` checks its separate delayed-create,
  delayed-edit, cancel/reopen, exact known-page revision and replacement draft.
  Give PLATFORM_SKILLS_SCREENSHOT_DIRECTORY a fresh durable external path.

The new Documents browser fixture contains only its own consumers. It does not
import later people modes or broad audit task lists. It owns the worktree's
fixed API/admin ports and refuses existing servers. Every run uses a unique
external evidence directory, checks HTTP 200/@vite/client in-run, saves result
IDs/actions and screenshots, and closes contexts/browser/Vite/mock API through
nested cleanup. Controlled HTTP is not live UOA, PostgreSQL or production proof.
Keep unexpected-request assertions strict. The existing published-body sharing
server and browser regression retain ownership of full current-source access,
stale review refusal and revocation; this focused fixture adds only combination
proof that native recovery preserves the exact-version menu and review doorway.

## Source checkpoint

Compiler, tests, package installation, database, Vite, browser and native work
remain unrun. Source review/light checks are recorded with the commit report;
runtime acceptance requires the parent-coordinated allocation after the backend
owner releases its slot. No earlier people suite needs repeating for this batch.
