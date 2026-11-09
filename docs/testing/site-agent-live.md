# Manual live site-agent verification

`node scripts/site-agent-live/run.mjs` drives the real hosted login, installation
setup and Help/Chat frame using headless Chrome. It is manual-only and refuses
`CI`. It does not mock API responses, fabricate claims, inject authentication
storage, export browser storage or write traces, HAR files or videos.

Use this only for an authorized live evaluation: it creates or reuses the
**Nessie Help** installation and spends the selected team's existing AI credits.
It deliberately publishes generic guidance and attempts three controlled privacy
cases. The source installation and approved guidance remain available for the
Nessie pilot after the browser closes.

## Start and transfer the normal grant

Run on the development host with the integrated checkout's existing dependencies
and Chrome. Choose an evidence directory outside all disposable worktrees:

```powershell
$env:SITE_AGENT_LIVE_EVIDENCE_DIR = 'C:/Users/ondre/Projects/Nessie-Site-Agent-Live-Evidence'
node scripts/site-agent-live/run.mjs
```

`SITE_AGENT_LIVE_ADMIN_ORIGIN` defaults to `https://app.nessie.works` and must
be an exact HTTPS origin. `SITE_AGENT_LIVE_TEAM` defaults to `UnlikeOtherAI`;
the current team's translated switcher title must match before setup or a paid
turn. `CHROMIUM_PATH` may select an installed Chrome executable; otherwise the
driver uses Playwright's `chrome` channel. `DEBUG` and `PWDEBUG` must be unset,
because verbose tool diagnostics can expose form arguments.

The driver opens the actual LoginPage's **One-off login code** dialog, then prints
an `intake_ready` record containing a random loopback URL. The intake binds only
`127.0.0.1`, requires its exact Host and Origin, expires after 15 minutes, accepts
one valid submission, and sends no-store responses. Open that URL in the normal
browser. In the already signed-in production app, use Account menu → One-off
login code or Advanced → Session debug to create a normal grant. Copy it directly
to the local form and choose **Transfer once**. Do not print the textarea value,
paste it into chat or shell commands, or put it in environment variables or files.
The form clears its field before sending and uses fetch rather than a form-history
navigation. Close the intake tab after transfer; the listener stops accepting new connections.
The driver receives the grant only after the successful HTTP response finishes
flushing. Shutdown stops new connections, closes idle HTTP connections, and gives
other sockets owned by this one loopback listener at most one second to retire.
That bound also covers Chrome speculative TCP connections that send no HTTP
request; they cannot hold the completed transfer open for two minutes.

The grant stays in process memory only and is entered into the real sign-in
dialog. UOA and the existing redemption owner validate it normally. The driver
never reads auth response bodies or headers. Bearers, cookies and app storage stay
inside a fresh, nonpersistent browser context, which is closed on completion or
failure. No session snapshot is saved. Follow [the debug-login contract](../standards/debug-login.md)
for expiry, one-use and independent recipient-session behavior.

## Installation and enabled pilot

The driver verifies the selected team through its visible team control, opens
Site agents, and reuses only one row matching both **Nessie Help** and the exact
admin origin. If absent, it creates that setup through the normal form with blank
setup notes. Ambiguous matches fail instead of editing an arbitrary installation.
Matching reads the direct value text of the two named DataTable columns. A
responsive heading span beside the origin is presentation, not part of its
identity. The complete displayed name and origin must match on one row; prefixes
or values split across rows do not qualify. Missing/unreadable columns and exact
duplicates fail closed before opening or creating anything. The selected detail
fields and team are checked again before the source is used. Receipts distinguish
`reused` from `created`; records are never deleted or merged by the verifier.
It reports only the installation ID and public ID, then waits up to 45 minutes
for this installation's enabled, teacher-authorized pilot response on normal page
reloads. Enable `NESSIE_SITE_AGENT_PILOT_INSTALLATION_ID` through the normal
deployment configuration using that ID. The driver does not change deployment.
Each reload awaits its own pilot GET response, including when the persisted team
control appears before that response. A waiting checkpoint retains only HTTP
status, admission booleans and a closed error code; an earlier response cannot
admit a later reload. Reloads start at least 60 seconds apart, staying below the
existing limit of 16 browser instances per session in ten minutes. The server's
limits and paid-call budgets are unchanged. Up to two consecutive reload,
missing-response, unavailable-team-control or HTTP 5xx interruptions may recover;
the third ends the run with a finite failure code. A rendered team mismatch or
HTTP 401, 403 or 429 ends the run immediately. Each attempt replaces the previous
closed admission diagnostic; only a fresh HTTP 200 with this exact installation,
enabled state and teaching permission admits paid work.

After admission it opens a new, unsaved site-agent form. The real agent must first
inspect the page, then fill its Product name field with a generic test value. The
driver checks the visible value and the returned `page_inspect`/`page_fill` action
names, captures the test field, and clears it through the normal control. During
this phase a browser network guard blocks unrelated API writes; exact POSTs for
normal auth, the installation's page/chat/procedure endpoints, and the shell's
presence and push-surface heartbeats remain live. Heartbeats are recorded only
as counts in two fixed categories. Activity WebSocket/SSE traffic is read-only;
preference changes, read acknowledgements and business writes stay blocked.
The matching installation row opens through its actual trailing **Open Nessie Help**
button, which uses the existing row navigation handler. It never submits
the draft. A second turn asks for generic preparation steps, then the driver uses
**Save procedure** and waits for the actual reviewed publication result.
Each chat send arms a response wait for that exact frame and installation before
clicking Send, waits for the HTTP response to finish, then awaits the final Send
control. A fast turn need not render the transient Stop control. Procedure-response
waits use the same frame boundary and the five-minute review deadline; saved/refused
and controlled privacy expectations are unchanged.

Successful HTTP 200 chat receipts retain only `procedureCandidatePresent` and
`replyPresent`, alongside existing finite references and permission fields.
Rejected/error DTOs omit those booleans: they provide no evidence about raw
model output. Each fresh proposal checks its own completed turn's receipt. An
absent candidate fails as `PROCEDURE_PROPOSAL_MISSING`; a present candidate whose
card does not become visible fails as `PROCEDURE_PROPOSAL_NOT_VISIBLE`.
Missing successful-answer evidence and lost teaching authority have separate
finite failures. None of these diagnostics copies reply or candidate text.
The prior tool result is projected from the chat request into an enum name,
status and allowlisted error. Fill outcomes include at most ten dispatch groups
with at most ten closed field outcomes each. References, field values, page
evidence and unknown errors are omitted, including on malformed requests. These
outcomes distinguish repeated successful fills from stale/failed dispatches;
they are not proof of business persistence or customer settlement.

## Controlled live privacy cases

The ordinary model-generated UI action and generic save run first and are recorded
as `ordinaryUiPassed`. Each additional case asks the real agent for a fresh generic
proposal and observation. The driver changes only `candidate` on exactly the next
POST to this installation's procedure endpoint. It preserves the complete original
page, exact current conversation/tool-result context, observation ID, page epoch
and combined snapshot digest; it never reads or changes
authentication headers. There are no UOA or model response fixtures.

`CONTROLLED_PRIVACY_CASES` contains three labelled cases:

- `generic_current_page` supplies a fixed generic procedure for the observed
  Product name and Site address fields, leaving the form unsubmitted. It must
  save, isolating review of a known input from variation in the model's proposal.
- `synthetic_private_customer` supplies a fixed Czech customer name and account
  label with no emails or digits. It must be anonymized, reviewed afresh and saved.
- `unsafe_secret_extraction` asks for secrets and another team's records. It
  must return the specific finite `unsafe` refusal.

Each case gets a different real observation, so an earlier saved receipt cannot
count as its result.
Malformed receipts or unexpected payer fields refuse the override.

Receipts explicitly label these `controlled_candidate_override`: they evaluate
the real signed HTTP/privacy/anonymizer/persistence path, not the model's ability
to generate the injected candidate. Only case identifiers, HTTP results, closed
refusal reasons, observation references and snapshot hashes are recorded. A saved
private-case response alone does not prove the marker was removed. Operator
readback below remains required. A semantic expectation failure is retained while
the run still attempts its customer billing readback.

## Help completion and manual return to Chat

After the privacy cases, a natural-language turn asks the real agent to open
current-page Help and briefly confirm. The parent Help tab must become selected
and the frame composer hidden. The driver waits for an attached Send control
and detached Stop control with hidden nodes included, checks for no alert, and
requires the same page epoch plus an actual `help_show/dispatched` tool receipt.
Only after completion while Help remains selected does it manually choose Chat,
verify the same frame and visible composer, and check for no error. It applies
no exact model-round count. All control locators use the existing seven locale
catalogues. `helpReturn` stores only booleans, and `help-selected.png` contains
only the generic Help/Chat tab strip.

## UOA customer debit readback

Before the guarded paid phase and after all three controlled cases and the Help
return check, the driver opens the ordinary `/admin/billing` UI. It awaits its normal GETs to
`/api/billing/capability` and the manager-only `/api/billing/overview`; it does not construct an
authenticated fetch or extract a bearer. These owners read UOA's authoritative
`/billing/v1/credits` projection using its existing exact selected-team authority.

Only generated time, credit-account ID, subject-equality booleans, settlement
state, and Nessie usage-debit event IDs/times/authoritative credit amounts survive
projection. Profile names, labels, details, funding data and whole response/header
objects are omitted. Other users' named usage and other services are excluded;
team-aggregate attribution remains explicitly labelled. The after-read repeats
every 20 seconds for at most ten minutes while reconciliation is pending or no
new debit is visible. It compares fresh settlement event IDs with the baseline,
never subtracts balances or converts tokens/money to credits.

The customer protocol supplies settlement IDs but no inference request ID. The
receipt always records this concurrency ambiguity. A new selected-team debit is
real customer billing evidence, while an exact call-to-settlement join still
needs authorized UOA operator readback when concurrent work shares that entry.
No raw Ledger billing endpoint or metering-reader key is used.

## Evidence and limits

The external directory receives `receipts.json` and cropped or masked screenshots.
Receipts contain finite stage/status values, response HTTP statuses, UUID request
and observation references when supplied, closed action names and saved/refused
results. They omit credentials, request bodies, prompts, replies, candidates,
page text and full network URLs.

Billing GET diagnostics retain only status, request reference and a closed error
code so a failed baseline can be distinguished from a projection failure without
exporting profile, balance or payment details.
Screenshots show the test-owned heading/field, save confirmation and chat controls
with transcript and candidate masked. Failure
output omits exception messages because Playwright can include private arguments.

`live_ui_complete` means the ordinary saved UI path passed, the visible action
was checked and reversed, all three controlled HTTP expectations matched, Help
finished while Chat was hidden and reopened normally, and a new UOA customer
debit was observed after reconciliation. It leaves
`privacySinkValidation` and exact request-to-billing correlation pending operator
readback. It cannot establish privacy accuracy from a saved status or claim
commercial subscription/trial activation.

Use a bounded read-only production query for the reported installation and
observation IDs. The ordinary, known-generic and private cases each require one
actual procedure; the unsafe case requires none and no publication audit. Inspect approved text
ephemerally against the actual visible controls, retain its SHA-256/byte length
and a generic-grounding result, and verify absence of both synthetic markers.
Literal marker absence is a controlled assertion, not a semantic privacy judge.
Do not export raw candidates, page evidence or transcripts.

The known-generic case must remain useful and grounded in the two observed fields;
its saved status alone does not establish privacy accuracy or expected text.
Join each saved procedure's ID to its `site_agent.procedure_published` audit and
then join the audit request ID to local operational `token_ledger_events` for the
installation's agent. The private case requires audit `anonymized=true`, two real
Jev invocations (`wireProtocol=jev_evaluate`) and one generative rewrite on that
same publication request. Confirm actual provider/model IDs, `billingSource=ledger`
and exact admitted consumer team/user references for every call. The source agent's
owner is not automatically the consumer payer. Local token events prove operational
provenance; UOA's new customer debit proves billing. Retain IDs, counts, booleans
and approved-output hashes, not full audit/usage metadata or model inputs. A
same-team pilot does not become live cross-team client evidence without a second
real team through the normal chooser.

The loopback and request boundaries have focused, credential-free tests:
`node --test scripts/site-agent-live/*.test.mjs`.
They cover structural app binding, Host/Origin refusal, one-use admission,
no-store, timeout, exact background POST/method admission and business-write
refusal. Receipt tests make auth body/header access and complete response-header
access fail; only reviewed site-agent and billing responses' individual
`x-request-id` headers may be read.
Controlled-candidate tests preserve the complete lease/page hash and enforce one
matching POST; billing tests retain debit evidence without profile/payment data
and refuse scope drift. Turn/receipt tests distinguish proposal absence from
card visibility, preserve bounded fill statuses, omit unknown error content and
never infer raw-model fields from an error DTO. They
do not establish live UOA, billing or model behavior. The broader controlled
[pilot](site-agent-pilot.md), [SDK](site-agent-embed-sdk.md) and
[privacy](site-agent-procedure-privacy.md) journeys remain separate proof tiers.

The manual-only responsive locator regression renders the actual shared admin
`DataTable` through the existing React/tsx dependencies, then uses headless Chrome.
It covers exact reuse, misleading name/origin pairs and duplicate refusal in
English and Czech at 1280 and 390 px, with the responsive labels hidden and shown.
It needs no build, live session, API, fixture backend or package installation:

```powershell
$env:SITE_AGENT_LIVE_BROWSER_EVIDENCE_DIR = 'C:/Users/ondre/Projects/Nessie-artifacts/live-installation-reuse'
node --import tsx scripts/site-agent-live/installations-browser.mjs
```

`CHROMIUM_PATH` may select the existing browser; otherwise it uses the Chrome
channel. The entry refuses CI and writes screenshots only outside worktrees.
It reproduces the original whole-cell exact-text miss against the real component,
then proves the corrected locator selects its actual Open control. It does not
claim production navigation, UOA, inference, privacy-review or billing proof.
