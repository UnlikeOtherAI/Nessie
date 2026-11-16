# Agent Store real-stack evaluation

The focused server gate is `pnpm exec turbo run test:agent-store
--filter=@nessie/team-admin --filter=@nessie/api --filter=@nessie/worker
--concurrency=1`, with `DATABASE_URL` exported for a dedicated migrated test
database. Turbo builds dependencies before the checks, publication, review,
install, route, learned-memory admission and prepare-job suites run. This gate
includes database rollback checks; it complements the browser evaluation and
the required CI checks.
Also run the same task with `--filter=@nessie/knowledge` when changing canonical
instruction writers: it covers document integrity, stale two-file updates,
foreign attachment bindings, successful replacement binding and document-home
provisioning, including its legacy storage-root and concurrent creation cases.

`pnpm --filter @nessie/admin test:e2e:agent-store-real` exercises verification
row 30 of [the delivery plan](../plans/2026-10-05-agent-store/05-delivery.md).
It starts this checkout's API with the embedded worker and its Vite admin,
then drives headless Chromium against the actual publishing, install and
review screens. No frontend request is intercepted.

Supply `DATABASE_URL` pointing at a **fresh, migrated throwaway local
database**. The suite refuses a database containing any users and never
deletes existing state. Durable uploads must live outside the worktree, as
[local state](../standards/local-state.md) requires. Leave the database in
place until its recorded IDs have been inspected.

Build the worker and its dependencies through Turbo first, following the
[testing standard](../standards/testing.md). On Minis use at most two Turbo
tasks at once. Install Chromium separately; `CHROMIUM_PATH` may name an
existing installation. Choose a free, fixed pair with `NESSIE_API_PORT` and
`NESSIE_ADMIN_PORT`. The evaluation refuses to adopt servers already answering
on that pair. It stops only the servers it started.

The prerequisite seed creates local identities and a second organisation in
the throwaway database, a document, a learned procedure and a disabled
schedule. These are test data on a local install with no IdP. All store
operations cross the actual HTTP routes and worker queue. Only model inference
and embeddings are deterministic HTTP doubles; the model double answers the
Responses route the model path uses. Organisation-paid models are chosen by
level, so the source agent and both hires use the Medium level in the real
picker.

The browser publishes to the team, hires for the whole team as a second member
at 390 px, submits a new public version as an owner, opens both instruction
documents as a super-admin before approving, and hires as another organisation
at 1280 px choosing Just me, which must produce a private agent with a home of
its own and its learning filed there. Independent database reads verify ownership, selected team, chosen
model, instruction content, imported documents with empty disclosure bases,
paused schedules and seeded memories. The run assertion requires a completed
durable run **and the seeded procedure in the worker's actual model request**;
the answer sentence alone is never proof of recall. Team-only reads return
404 for a sibling team, including the organisation owner standing there, and
for another organisation across every listing read/install doorway.

The installer joins a new team room through its real Join control, then addresses
the installed agent with the composer's structured mention. Both recall runs use
this browser path and open the resulting reply thread to verify the delivered answer.

The long learned-procedure title must stay within the publisher's item column;
the browser measures the column and row bounds before saving its screenshot.
Installed-agent screenshots wait for the loaded heading and manager information.
Canonical instruction bytes are downloaded through each document's
exact-version route, matching the document surface's authorization path. The additional
handover document must also download successfully with its full published content.

Screenshots and `result.json` are written to a unique directory under
`AGENT_STORE_REAL_ARTIFACTS_DIR` (the OS temporary directory by default),
outside the worktree. The suite prints its path. The JSON contains durable listing,
version, agent, thought and run identifiers on success; on failure it records
the error and screenshots of the open screens. `model-calls.json` records
the deterministic model's request bodies, including the actual recalled
procedure; it contains no authentication headers. The bundle also retains the
evaluation's API and admin server logs for failure diagnosis. This proves the local stack
with deterministic inference. It does not prove live-provider reasoning,
UOA authentication or a production deployment.

The inference double supplies the completion review's required boolean and reason;
the worker must still complete both durable runs and receive the seeded procedure
in its actual model request. The answer states that procedure rather than promising
a later action. Origin fixtures also verify that other readers see partial loading
status without the installer-only Load rest action.

The public audience step clicks the visible choice card and verifies its native
radio is checked; the accessible radio itself is visually hidden by the shared primitive.

Public preparation flags the fixture model name's shared word with actor names.
The publisher opens both expected configuration passages and explicitly keeps
those findings through the real UI before the public gate can become ready.

The destination organisation receives the production bootstrap's canonical
default policies through `seedDefaultPolicies`. The harness loads that TypeScript
helper with the workspace's `tsx` loader. This models normal organisation setup
and retains the real knowledge policy check; no custom allow rule is added.
