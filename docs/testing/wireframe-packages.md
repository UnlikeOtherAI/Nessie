# Wireframe package verification

After changes to the document writer or folder-sync boundary, also run
`pnpm exec turbo run test:folder-sync --filter=@nessie/knowledge --filter=@nessie/executor-manage --concurrency=2`
with the isolated database. Packages remain outside the native mirror; the
snapshot regression checks that their presence leaves ordinary documents usable.

`pnpm exec turbo run test:wireframe-packages --filter=@nessie/schemas --filter=@nessie/knowledge --filter=@nessie/api --filter=@nessie/worker --filter=@nessie/team-admin --filter=@nessie/admin --concurrency=2`
checks built workspace declarations, atomic deltas, package paths, renderer compatibility, ZIP round trips and
bounded decompression, plus private editor output provenance. It also keeps the existing global-agent home routing and address-book checks in scope. Its API route journey
covers read-only and excluded callers, private conversation ownership, stale edits,
live invalidation and download/import without stored archive attachments. Export `DATABASE_URL`
for the run. Run the browser journey headlessly outside CI: create through
Documents, navigate pages, change the shared style, use the private chat, observe
a shared component edit from a second viewer, reconnect, and export/import
`.wf.zip`. The live FullSend real-provider run is separate evidence.

The wireframe package gate also includes `@nessie/team-admin` (private per-person,
per-package conversation uniqueness) and `@nessie/admin` (durable composer
retries). Run `pnpm --filter @nessie/admin test:e2e:wireframe-packages` with
`WIREFRAME_EVIDENCE_DIR` outside the checkout. It uses production UI with stubbed
HTTP/live boundaries at desktop and phone widths; captures creation, Cards,
Lines/presence, and private-chat states; checks linked navigation, another open
viewer, a shared component change, a revision conflict, and reconnect catch-up.
A separate authenticated FullSend run must verify the deployed API/worker and
real DeepSeek edits; a browser fixture is not evidence of that provider path.
Run the focused Turbo gate before the browser journey so workspace dependencies
are built from the current revision. Browser fixture initialization applies only
to the top-level app; the wireframe iframe retains its opaque sandbox origin.

The API gate also verifies live thread replies through the real SSE route and
Postgres transport. A thread connection retains the original UOA identity
reference for delivery-time checks, just like document and user streams. An
allowed viewer receives replies without reopening the drawer; revocation still
stops subsequent events. During live verification, leave the drawer untouched
until the final reply appears, then reload and confirm the conversation persists.

For sibling route discovery, use the API, knowledge and admin filters of the
wireframe gate. The browser journey checks that discovery transfers only route
metadata, a denied sibling leaves other links usable, and following an allowed
link loads the target file. Browser Back returns to the source file. A link
whose sibling moved after discovery leaves the source open.

For changes limited to thread stream delivery, export `DATABASE_URL` and run
`pnpm exec turbo run test:thread-stream --filter=@nessie/api --concurrency=1`.
This covers route registration, PostgreSQL replay/live delivery and access
revocation without running the other document or executor suites.

For file-menu, import and skill-discovery changes, use the existing wireframe
gate above; do not run executor or native suites. Also run the knowledge,
worker and API `test:platform-skills` gates when the catalogue policy changes.
The browser journey now selects real page files, checks reload and browser Back,
shows only page names, hides components/configuration, and verifies a shared footer
module edit from a different page. Match Before/After screenshots on the package
reading pane at desktop and phone widths. The Files sheet uses the same page-only list as the desktop tree. Existing component files remain available to the editor and portable export.

The admin gate includes the Documents tree/category model and project Docs
children. Its tests remain unit-only. Browser checks cover `.wf` display names,
page-only menus, saved page selection and the shared Agents category heading.
ZIP upload verification must use the existing package import endpoint and
inspect extracted logical files, including reusable components, before checking
the `.wf.zip` download round trip. Rejecting a malformed ZIP must not add a page.

The [5 November file-menu evidence](../evidence/wireframe-file-menu-20261105/)
records Maxis browser results, actual base/final captures, and the separate
unmocked local API walkthrough. It also identifies the signed-in publication
and real-provider checks that remain outside the local proof.
