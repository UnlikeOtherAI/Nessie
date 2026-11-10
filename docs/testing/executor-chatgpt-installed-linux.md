# Installed Linux private-agent journey

This is opt-in installed-package evidence, not a provider-login or cross-platform
activation claim. The companion uses the real API, PostgreSQL, embedded worker,
owner session registry, pairing claim, source catalogue, atomic private creation,
message send and authenticated SSE. It never seeds a host, delegation, readiness,
model inventory or attempt. The installed managed actor is the only producer.

Run `pnpm --filter @nessie/api dev:chatgpt-installed-fixture` with an exclusive,
empty, migrated `DATABASE_URL` whose database name includes `chatgpt_installed`.
The API binds only `127.0.0.1:5864`; do not move the port after startup. Its local
upload state lives outside the checkout. Root owns RPM installation. The companion may supervise only the fixed installed
CLI through `sudo -n -H -u nessie-chatgpt-fixture-68c7` with code-held pipes. The current topology runs the API/worker as Fedora `ondre` and
the managed actor as `nessie-chatgpt-fixture-68c7`, using the existing dedicated DB
tunnel. No additional SSH authentication or production policy change is needed.

The companion rejects every deployment provider HTTP request and every external
fetch. It requires zero such calls when validating the private journey. The owner
access session and pairing code remain code-held; never copy bearer tokens or
short pairing codes into a tool transcript. Send controls through a private stdin
pipe and parse only `CHATGPT_INSTALLED_FIXTURE` JSON lines. They contain public IDs,
source metadata, state and usage evidence, never prompt/answer/token/challenge bytes.

The native controls are `native-pair`, `native-start`, `native-status`,
`native-exited`, `native-disconnect`, and `native-unpair` (no additional input).
Pairing-start code/fingerprint stays private between the installed child and
owner app.inject; the CLI then completes pairing-status and starts the ordinary `serve` daemon,
which owns its claim and local host session, followed by a real signed heartbeat.
The `connect` command retains a live socket and is not one-shot preparation. Start uses the ordinary foreground personal-chatgpt CLI with explicit
host-restriction acknowledgement. Its actual public status is emitted; readiness
still requires `inventory`. Restart is another start only after complete actor
close. Disconnect/unpair waits actual profile clearance and child close; no
credential process is forcibly killed or key manually cleared. The root-built
candidate entry point supplies the code-only OpenAI mock; ordinary production
entry has no override. Without that exact installed fixture candidate, this is
not a login test and must not be launched against live provider credentials.

Foreground console output can contain initial and final status lines; every line
is validated and the completed status is used. The controller scopes later status
and disconnect reads to the actor's returned profile, while a subsequent fresh
connect can create a new profile using the retained registration. Disconnect waits
both local completion and immediate server host revocation; original historical
receipts remain admissible after revocation.

Operations are closed JSON objects (all IDs UUIDs):

- `native-background`: `enabled`, `expectedRevision` (positive or null). Uses
  the installed public local consent operation, never a seeded inventory flag.
- `native-wire`: reads the candidate-only validated opcode trace for the
  selected profile. The production CLI has no such command; no request, token,
  URL, identity or answer bytes are returned.
- `automation-create`: `agentId` previously created by this fixture. Uses the
  normal owner trigger route and private thread; its future annual schedule
  avoids unrelated automatic fires during verification.
- `automation-status`: `triggerId` created here. Reads the normal public owner
  authorization state without granting permission.
- `automation-authorize`: `triggerId`, `authorize`, `expectedRevision`. Uses
  the actual revision-bound owner endpoint; no grant is directly inserted.
- `automation-fire`: `triggerId`. Uses normal fire admission with a fresh
  dedupe key; the resulting scheduled root still requires background authority.
- `automation-result`: `runId` returned by that fire, `expected` (`confirmed`
  or `denied`), optional `timeoutMs`. Confirms background origin and original
  reservation/zero-fee attribution, or terminal refusal with no provider attempt
  or ledger event. Every record stays in the dedicated evidence database.

- `claim`: `code`, `fingerprint`. Feed the installed CLI pairing-start result
  privately. Calls the normal owner pairing claim route and returns executor ID
  plus public personal-connect intent. Poll pairing-status through the installed
  CLI to save the locally generated machine key. Do not construct/import a key.
- `inventory`: `executorId`, `profileId`, `providerModelId`, optional `timeoutMs`
  (100–120000). Waits actual current actor inventory and the normal owner catalogue.
- `create`: same selection. Creates a private agent through HTTP with nonempty
  instructions/style, exact observed binding and explicit low effort. Checks core
  embedding omission and zero deployment calls. Returns agent/thread/binding IDs.
- `send`: `agentId`, `content`, optional `clientMessageId`. Opens real admitted SSE
  before sending the private human message. Returns only message/thread IDs.
- `accepted`: `messageId`, optional timeout. Waits durable original acceptance and
  returns original attempt/run/reservation IDs without decrypting its prompt.
- `answer`: `messageId`, `expectedAnswer`, optional timeout. Asserts persisted and
  streamed exact fixture answer, the main and mandatory completion-review attempts, each confirmed against its original root
  reservation, personal-plan ledger attribution and zero Nessie fee/deployment calls.
- `unknown`: `messageId`, optional timeout. Asserts the original reservation stays
  unknown, one original signed audit row with null usage/cost, and no second attempt.
- `disconnected`: `executorId`, `profileId`, optional timeout. Waits actual server
  delegation/host revocation after installed CLI disconnect.
- `status`: bounded public attempt states and typed wire-call counts, including failed evidence.
- `close`: closes streams, worker and server while preserving database evidence.

Root drives restart/reconnect/disconnect using the same installed actor and private
paired state. For single-POST crash evidence, the runtime's installed fixture entry
alone accepts its owner-only public one-shot fault flag; production entry never
accepts it. Set that flag before `send`, observe `accepted`, restart the actor,
observe `unknown`, and verify the actor's public wire trace contains exactly one
POST. The companion's attempt/accounting assertion cannot alone prove the provider
POST count. No reservation is manually cleared, no request is replayed, and no
product row is canceled/deleted to recover the fixture.

This fixture is excluded from unattended CI and ordinary test commands. Central
lint/typecheck and actual installed execution remain required; a source-only run is
not evidence of native installation, real OpenAI OAuth or Windows/macOS support.

Fixture backend configuration uses the real comma-separated environment contract:
an empty value disables additional deployment backends. An invalid configuration
closes the rejecting wire spy and restores fetch before reporting sanitized stack
locations; initialization failure must not leave that test listener running.

The startup probe uses the API's public `/api/health` route. Every later startup
failure closes the API, embedded worker, database client and rejecting wire spy,
and restores fetch. Failed fixture databases remain intact as evidence; a new
journey uses another exclusive empty database rather than resetting those rows.

Executor HTTP callers use `@nessie/executor-support/url-safety`; the ChatGPT
adapter uses the pure `@nessie/executor-support/responses-input` entry point. The packaged CLI
must not eagerly load the server runtime's image/database dependency graph.
Runtime preparation tests execute the produced CommonJS CLI's version command,
in addition to checking manifest bytes.

On 2026-10-14, Fedora44 passed31/31 native tests after the bounded socket fix.
The installed fixture RPM SHA-256 is
`9c4010eb03a20596dbf80f253b008a924859d336d1384ea6089b96a0005902e3`;
its actual version command succeeds. The root-owned machine admission lock
retained inode45465 across candidate reinstalls. This is unsigned test evidence,
not release-signing or real OpenAI login/inference evidence. The corrected startup
refused a populated fixture DB and exited cleanly without resetting its rows.
The first pairing run completed pairing-start/status and claim, then exposed the
controller's incorrect one-shot `connect` assumption. It was unpaired and closed
with zero personal provider requests; the corrected controller uses `serve`.

DNF reported invalidating a pre-existing `dnf5daemon-server` offline transaction
during candidate installation. It requires rescheduling separately; the fixture
does not initiate a system upgrade.

The candidate scripts two successful POST responses: the main answer and a JSON
completion-review decision. It uses call sequence, never prompt/intent matching.
Accounting joins each attempt's original reservation to its exact ledger invocation
ID and requires personal funding and zero fee for both. A crashed main retains
exactly one attempt and an original audit row whose usage/cost fields remain null,
not measured zero. The rejecting wire spy publishes
only fixed endpoint categories or source stack locations for external fetches;
no URL, headers, body, tokens or prompt bytes reach the controller transcript.

To repair the original installed evidence after a source fix, explicitly set the
public `NESSIE_INSTALLED_FIXTURE_RESUME_ID` to that original fixture UUID. Resume
requires the exclusive database's exact fixture organisation, single project/team,
original local owner and no SSO link; it creates a fresh code-held session without
changing identities, memberships, bindings or attempts. `native-resume` reads only
the installed CLI's credential-free descriptor and checks the stored pairing
against that scope. `native-stop-daemon` closes only the controller's ordinary
daemon after the credential actor has closed; it never unpairs or clears pending
credentials/receipts. Restart preserves the original DB and private paired state
so signed historical recovery can settle the original records.
When earlier reconnects left several profiles, `native-resume` accepts an exact
public UUID `profileId` and uses the ordinary CLI's scoped status validation;
it never guesses a profile or reads credentials to choose one.
The resumed controller may verify original owner-authored message IDs only in
this fixture's exact organisation/team and owner-private custom agent. It reads
metadata before adopting that accounting namespace; it never resends those rows.
The original Run's agent proves private ownership; the conversation's display
agent may be null when the private home uses a channel binding. A real DB
regression covers that home and rejects other owners, teams, organisations,
unrelated message IDs and a shared agent.

Resume starts the ordinary managed daemon before requesting historical profile
status, so final clearance is verified while normal managed processes are live.
The old fixture daemon is stopped normally only to upgrade its immutable package
and restart the companion; that shutdown does not edit the pending profile.

The final recovery gate passed 115/115 tasks on Fedora and 18/18 focused executor
tasks on Maxis. The updated unsigned fixture RPM hashes
`8b829ce436f21cd15e681d22fb55264a24842d4d25b492768dc0cdee8203b927`;
its immutable manifest directory and actual bundle digest match. The admission
lock remains root-owned with inode45465. Resuming the original launch3 database
recovered all three original result ACK/termination digests and disconnected the
original profile while the ordinary daemon remained live. Credential, companion
and resource keys cleared; original mock POST count remained exactly three.

A fresh profile then completed two original personal attempts (main and review),
but the rejecting wire spy observed one deployment embedding request and two
deployment chat requests. The answer gate correctly failed. The gap is API
post-commit automatic memory capture, which did not consume the send's committed
source stamp. Its repair passed four focused source/delivery regressions and the
installed answer journey; the original failed run and this failed journey are kept.
Normal disconnect cleared this fresh profile, then its actor and ordinary daemon
closed before the API stopped. No provider request was replayed to repair evidence.

At `378320715`, the repaired gate passed 109/109 tasks and all 63 API cases without
skips. The installed main/review journey then streamed the expected answer,
settled both original invocations (94 fixture tokens), retained personal funding
and zero fee, and made zero deployment calls. After a candidate-only one-shot
SIGKILL beyond original acceptance/mock POST, restart retained the same profile
and exactly three total POSTs with one OAuth exchange. The original crash root
remained unknown. The first unknown gate failed because it required no audit
row; direct read-only evidence confirmed the one original personal-plan error
row has every token/cache/cost field null and zero inference fee. The corrected
fixture verified that original record without clearing it or sending again.

The final gate at `a89d9a929` passed 109/109 tasks and 64/64 API tests with no skips
on Fedora. The original crash message `73dff90c-8fb5-4faa-a328-bee8d05dc2a3`
passed the corrected unknown gate against its original Run/attempt/invocation:
one unknown reservation, null usage/cost, zero fee and zero deployment calls.
Its restart used the same profile; total mock POST count remained three and OAuth
exchange count one. Final disconnect/unpair passed, the server's ChatGPT host was
revoked, all credentials/companion/resource keys cleared and the guard retained
zero protected profiles. Actual result/termination ACKs cleared custody while
provider usage remained unknown. Normal controller close drained its native
children and stopped API/worker; the original DB, receipt metadata and public
operation traces remain intact. This completes the installed Linux mock milestone,
not real OpenAI login, Windows/macOS activation, background use or the full plan.
# Long installed journeys

The owner session rotates through the real refresh-cookie endpoint before its
access token expires. A failed endpoint reports only its HTTP status and bounded
domain code, never the response message or private inputs. Explicit resume reads
the original scoped private agent, schedule and run records without reseeding or
editing them. Closing the companion drains native children and closes its input
reader; database and original accounting evidence remain intact.

The isolated organization receives the same idempotent default-policy bootstrap
as a local installation. Without it, the normal manual-fire endpoint correctly
returns `POLICY_DENIED`; the journey never changes that production policy gate or
inserts an inference attempt to bypass it.

The candidate permits at most sixteen scripted POSTs for sequential foreground
and background roots. Each pair is a main answer and mandatory completion review;
the trace, original reservation receipts and zero deployment-wire assertions
still determine whether each root is valid. No prompt interpretation or live
provider quota is involved.

The background journey exposed a provenance defect after a denied schedule:
the server's pre-prompt funding remedy was treated as an untraceable private
assistant turn. Subsequent authorized work then failed with `source_not_allowed`
before creating any attempt or provider POST. The lineage reader recognizes only
assistant remedies whose `runRestart` and server `postedByRunId` refer to the
same UUID. It retains every stored source restriction; ordinary legacy assistant
turns, missing/mismatched origins and human turns keep their existing provenance.
The original failed runs are preserved for recovery verification.


## Installed background withdrawal and fresh authorization

On 2026-10-14, source `a4dd370eb` passed the actual Fedora44 installed journey
against exclusive database `nessie_chatgpt_installed_68c7_background54` and fixture
`b7ee9692-7b9e-4882-85c4-ab2eb1f9d8cf`. The mock-only RPM SHA-256 is
`76e14b2b662577b2bc82ed0b49f11d3518806cdff4868d737be1bfb7b02079d0`.
It remains read-only under the fixture user's durable testing directory and must
never be published. The root admission lock retained inode45465 after upgrade.
The focused Linux gate passed 115/115 tasks and 33/33 native tests before packaging.

The same profile `4a27cda4-48c3-4df7-b3be-7b3ccaea181f`, generation1/consent1,
private agent `498ba4fe-8f1f-410a-b51f-f273e77581d9` and automation
`f441878b-c615-4657-b443-1b53fbe9f5bd` completed this sequence:

| Step | Original run | Evidence |
| --- | --- | --- |
| Foreground | `e8015c6d-5422-4413-b46c-1c5926ddabe6` | Streamed answer; two confirmed main/review attempts |
| Background revision143, grant1 | `03e3e737-2479-4c83-89a5-299148848a1c` | Two confirmed attempts |
| Local consent withdrawn | `7c7dd27d-f002-4923-b795-97c509e4b9a8` | Denied; zero attempts/ledger/provider calls |
| Local revision145, old grant1 | `faf77f9d-47e0-4a1a-8be3-587b86ccd316` | Fresh authorization required; zero attempts/ledger/provider calls |
| Fresh grant2 after both notices | `d4a3a28e-ebab-4280-afba-5b40b7808d0e` | Two confirmed attempts; original notice provenance recovered |
| Grant withdrawn to3, local consent off | `5ab69e85-1337-4509-8d16-fdef29d7b148` | Denied; zero attempts/ledger/provider calls |
| Foreground after withdrawal | `a8dcbdf8-f7d8-4e00-8bd7-ca41e62b21da` | Streamed answer; two confirmed attempts |

Each confirmed run records94 fixture tokens on its original main/review
reservations, zero inference fee and zero deployment calls. The final wire count
is exactly eight POSTs, one exchange and one refresh, with no accepted replay.
Inventory retained the same profile/model and manifest
`25330282cf5b70f26da1456ee28caa302d8bcbf7cc12e1abb21f8c939e317bafc`.
Normal disconnect, actual actor exit, unpair, server-host revocation and controller
close all passed. Original successful, denied and earlier failed runs remain in
the database; no live row was deleted or hand-edited to repair this evidence.
