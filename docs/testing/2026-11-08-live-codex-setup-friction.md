# Live Codex subscription setup: observed friction

Date: 2026-11-08. Status: ongoing; no live Nessie agent has yet completed a task using the owner's Codex subscription.

## Requested outcome

Configure a private agent in the live UnlikeOtherAI team to use the owner's Codex subscription, give it a small real task, and verify the source and result. Keep a record of setup and discovery problems for later product evaluation. The second Codex account is deferred at the owner's request.

## What has actually passed

- CLIProxyAPI 8.0.60 on Minis serves the owner's separately authorized account. Minis, Maxis and the Mac passed authenticated model discovery, unauthenticated rejection, real gpt-6.1-sol inference and local shell/file-reading using their default uoa-shared provider. Earlier hub restart recovery passed. These are CLI checks, not live Nessie agent evidence.
- T3's Usage hub setting was added on Minis. Its management API returned real account limits with upstream HTTP 200. Its rendered dashboard was not verified.
- Kelpie on the Mac, reached through its already-paired loopback endpoint on port 8420, opened the live UnlikeOtherAI/Nessie team as the owner. The live agent chooser and Connected accounts page were inspected through browser controls.
- Maxis has executor 1.0.13, source e799a7aa3dc53d8430a925ba3027b2039adca7ae, with managedRuntimeGuardVersion 2. The observed Minis manifest lacks that field. This does not alone establish activation eligibility.

## Evidence boundaries

The Nessie source checkout inspected was a18ffeb1d8 (2026-11-07). The live page reported admin release digest 9bff4c16efaac95d64a3c4b8176da537e1babb345737c2b2c8e9d5825ea9db74; that is a bundle digest, not a claimed server Git revision. Browser setup and installed executor versions differ. No production source modification, credential copy, identity-store mutation or paid-model substitution has been made for this journey.

Exact elapsed times and a complete click count were not captured. Counts below describe observed attempts only; they are not a benchmark. Historical setup claims are distinguished from this turn's live checks.

## Problem register

| ID | Observation and evidence | Effect on the task | Recovery / current state | Evaluation question |
| --- | --- | --- | --- | --- |
| F01 | The assistant called the shared setup working after CLI tests, before trying a live Nessie agent. | The user had to ask specifically whether the production workflow had been exercised. | Corrected scope; live acceptance remains pending. | Can setup completion require a visible agent task and source receipt rather than transport health alone? |
| F02 | T3's shared inference route, its Usage dashboard, and Nessie's personal agent source are separate integrations. | Success in one was mistaken for completion of the others. | CLI route works; dashboard API checked; Nessie source still unavailable. | Can one setup page show all three states and their independent next actions? |
| F03 | The integrated preview had neither a Nessie nor Google session. | Repeated login work despite existing regular-browser sessions. | User explicitly requested a regular browser, then Kelpie. | Can browser selection prefer an authorized existing session and state which profile it uses? |
| F04 | Google OAuth displayed receiptsinorder.com although the flow began at authentication.unlikeotherai.com for Nessie. | Unexpected branding created uncertainty about the destination. | User authorized continuing; no claim that the OAuth client configuration was repaired. | Should the Google app brand identify UnlikeOtherAI/Nessie consistently? |
| F05 | Google rejected the integrated preview with “This browser or app may not be secure.” | Authorization from the user did not make that browser usable. | Moved to the user-requested Kelpie route. | Can unsupported login containers be detected before asking a person to sign in? |
| F06 | Computer Use found a regular Chrome Nessie window but stopped because it could not verify whether the current URL was allowed. Browser connector separately reported its access host unavailable. | Another browser route failed before page inspection. | No restriction was bypassed. Kelpie CLI used after explicit user request. | Can connector failures identify the repairable host/permission condition rather than ending with a generic stop? |
| F07 | No Kelpie MCP tool or installed-app inventory entry appeared, but Projects/kelpie existed and documented a working CLI. | Tool discovery alone incorrectly suggested no available route. | Read CLI docs and used the existing CLI. | Can available CLI/browser integrations advertise themselves through one capability inventory? |
| F08 | Minis had a saved Kelpie alias pointing to a missing LocalAppData/Kelpie/kelpie.exe; Maxis had no executable at that path. | Launch failed with little useful top-level output. | Mac had /Applications/Kelpie.app and a CLI. | Can aliases be validated and stale installs show a specific repair action? |
| F09 | Mac discovery selected port 18434 and requested pairing. The request expired; the owner's later approval was not retained for that endpoint. | Repeated approval request and delayed work. | Found an existing paired instance at 127.0.0.1:8420. Root cause of the endpoint discrepancy is not established. | Can discovery rank healthy paired instances, distinguish duplicate instances, and reconcile a late approval? |
| F10 | Existing Kelpie tabs retained Nessie URLs while a tab initially rendered Sign in. | A URL/title was prematurely described as authenticated. | Clicking Sign in completed existing-session recovery and the actual Agents page appeared. | Can automation expose authenticated readiness separately from restored URLs? |
| F11 | DOM controls in a background tab were outside the viewport; clicks reported ELEMENT_NOT_VISIBLE. | Several reads and failed targeting attempts before the real form could be used. | Explicit tab switch, then Advanced, exposed the controls. | Can tab-aware commands activate when needed or report inactive-tab state clearly? |
| F12 | New agent starts with a designer view; manual configuration is under Advanced. | More discovery before reaching the model source choice. | Inspected the manual private draft; did not create an agent with a different source. | Should selecting an existing subscription have a direct entry point? |
| F13 | The chooser listed “GPT 6.1 Sol” under direct OpenAI/Ledger models, while Your AI plans listed Kimi only. | A matching model name could produce the wrong billing-source test. | Did not select the direct API entry. | Can model choice make account, billing source, computer and availability unmistakable? |
| F14 | Connected accounts lists the old ChatGPT account as “Needs attention,” with “computer connection required.” Its repair requires leaving the browser for a native computer flow. | The already-authorized hub account does not make this source ready. | Followed Apps and connections → Connected accounts → AI inference provider → computer. | Can one guided flow retain the selected account, computer and intended private agent through every step? |
| F15 | Maxis is Online and has two running sessions, but ChatGPT preflight through the installed native launcher returned chatgpt_owner_authority_unavailable. | Computer online state is not personal-inference readiness; error gives no clear remedy. | Existing connection is user-owned. Source requireChatgptServiceAuthority rejects a Windows user-state reference; the documented personal-plan path needs service pairing. No active sessions were stopped. | Can preflight explain “standard connection; add a personal ChatGPT connection” and disclose session restrictions before sign-in? |
| F16 | Calling the packaged CJS directly for help refused with the package-launcher requirement. | Even discovery of the supported command required source inspection. | Used the native managed-runtime launcher for status, without changing trust checks. | Can the installed CLI expose safe help and readiness diagnostics through a discoverable command? |
| F17 | Docs describe hosted activation awaiting official integration approval, while the live page offers a ChatGPT computer doorway. | It is unclear whether the deployed product can finish the advertised path. | Follow-up: the live authenticated GET /api/local-inference/hosts returned HTTP 200 with data.chatgptAvailable=true and nine hosts. This proves advertised deployment availability, not OAuth acceptance or successful inference; the native flow remains incomplete. | Can deployment eligibility be reported before pairing or OAuth begins? |
| F18 | Custom verification scripts initially had a quoting error, then waited for stdin, then addressed a fixture path absent on two machines and combined progress with the final answer. | Avoidable test-harness retries obscured otherwise working CLI inference. | Corrected quoting, closed stdin, used each machine's existing fixture and compared the final agent message. All three passed. | Provide a maintained source-aware smoke command with clear stages and stable machine-readable results. |

| F19 | Mac Executor Settings reports installed 0.9.0, an update to 1.0.12 waiting for work, and EXECUTOR_MANAGED_RELEASE_REJECTED. The signed app bundle and bundled runtime are 1.0.12, while the protected current symlink selects the 0.9.0 release. | An installed app version alone gives a false readiness signal; team controls cannot establish a working runtime. | Signature verification passed; selected runtime mismatch confirmed read-only. No updater transaction, connection or process was reset. | Can setup show app, protected runtime and pending update as separate states, with a supported recovery action? |
| F20 | The Mac updater is running, but its native update-control status request returns EXECUTOR_UPDATE_COORDINATOR_UNAVAILABLE after about five seconds. Public maintenance state reports draining=true, restartReady=false, target=null. Settings instructs the user to select Check for updates while that button is disabled. | Neither the status error nor the disabled recovery action explains what is holding the update. | Preserved the pending transaction. Source contains a later status-responsiveness change, but its applicability to the installed failure has not been proven. | Can read-only status remain responsive during verification and name the blocker without requiring privileged file access? |
| F21 | The Windows service inventory probe using a custom Node named-pipe client returned ERR_STREAM_WRITE_AFTER_END twice. | Another diagnostic script failure could be mistaken for evidence that the service is unavailable. | No conclusion about service health from this probe; use the supported tray enrollment. | Provide a supported credential-free diagnostic command instead of requiring callers to reproduce native pipe transport. |

| F22 | Maxis native build-info succeeds and confirms 1.0.13 at e799a7aa3dc53d8430a925ba3027b2039adca7ae; managed-host-check and managed-protection-status issued through SSH both return EXECUTOR_MANAGED_LAUNCH_REJECTED. | A valid installed version still cannot answer custody readiness from this calling context. | Await the interactive tray enrollment; do not infer an interactive-flow failure from an SSH diagnostic refusal. | Can a supported readiness report distinguish the caller context, release verification, service admission and host-session blockers? |

| F23 | The user could see Maxis Online in Nessie but found no executor tray icon. tasklist confirmed no nessie-executor-tray.exe process despite the installed executable and live background connection. | Instructions assumed a visible local control surface; Online did not tell the user whether those controls were running. | Started the installed tray with a one-time limited interactive task in the existing owner desktop; tasklist confirmed it in Console session 1. Removed the temporary launch task, leaving the tray running. Initial launch-task attempt failed account mapping; the retry used the actual whoami result. Icon visibility remains user-unverified. | Can Open computer launch or clearly locate local controls, and distinguish a connected background runtime from an available tray console? |

## Evaluation triage

These are observed impacts, not measured severity scores. Resolve the completion blockers before judging the total setup journey.

- Completion blockers: F14–F17, personal-source repair, Windows custody eligibility, supported diagnostics and hosted availability.
- Browser and tooling discovery: F03–F11. Successful recovery was the already-paired Kelpie instance on the Mac; the failed endpoints still need diagnosis.
- Source and billing clarity: F02, F12–F13. A model name and an online computer do not establish subscription eligibility.
- Assistant and evaluation discipline: F01, F10, F18. Claims must match observed results; harness failures must be distinguished from product failures.

For subsequent attempts, record the entry point, expected result, actual result, public error, recovery and whether the original task resumed. Record retries and elapsed time only when captured. Keep resolved observations in this register so successful recovery does not erase the friction.

## Current next step

The owner has been asked to open the supported Maxis Add team flow, select Use my personal ChatGPT plan, approve its Windows access prompt, and leave the pairing dialog open. This request is for the documented native owner-enrollment step, not renewed authorization for the overall task. Inspect the resulting service-backed connection and its native readiness result. Preserve the standard connection and its two observed running sessions. Before any credential activation, account for the documented machine-wide restriction on unisolated terminal/coding/custom-stdio work; do not terminate work to make a check pass. The live private agent must use an observed personal source, not a direct API substitute or a proxy mislabeled as local weights.

## Follow-up live eligibility check

The live computer inventory still showed four existing machines and no new Maxis personal-plan connection. The owner-enrollment request remained pending. A read-only browser request used the existing session in place, returned only the availability boolean and host count, and exposed no credential contents. The API response was an envelope under `data`; an initial cookie-only request returned 401 because this API uses the app bearer. No auth configuration was changed.

## Acceptance still required

1. The owner's exact personal ChatGPT source is ready and visible in the live private-agent chooser.
2. A private agent is saved with that source and a small task is sent through its ordinary chat doorway.
3. The task performs a real permitted action and returns a checked result.
4. Run evidence confirms the personal source and funding, without silent fallback.
5. Record the final agent/conversation links, exact environment/revisions, result, and remaining limitations here.

## How to extend this record

Append observations with stable F IDs. Separate user-interface problems, integration failures, assistant mistakes and untested hypotheses. Retain exact public error codes and the shortest reproducible path. Never include credentials, pairing codes, OAuth state, session cookies or private message contents. Design suggestions are questions for evaluation, not implemented changes.

## Continued diagnosis and expanded local AI scope

The user reported “Team name unavailable” after the Maxis tray was opened. The suspected READ_CONTROL and inheritance-only ACE fixes were already in installed source e799a7a; they are not the established cause. A read-only diagnostic built at 336d523 on Maxis with the repository signer EKU successfully verified installed 1.0.13, its launch consumers and the custody service peer. The subsequent managed pairing-status invocation still refused under SSH; interactive-context diagnosis remains pending.

The requested scope now includes non-selectable tray text (with input/code exceptions), a shared AI tab between Sync and Settings, multiple named ChatGPT sign-ins, and multiple local/LAN inference endpoints without executors on the inference servers. Public implementation acceptance is tracked in executor/docs/local-ai-connections.md. Existing connections and custody journals remain preserved.

### Continued verification: owner recovery and AI connections

The installed Maxis runtime and service peer both passed their trust diagnostics.
An interactive managed launch reached the CLI; its signed connection request was
rejected with UOA_SESSION_REQUIRED. The captured owner proof is locally unexpired,
but UOA rejects its older token epoch. The API change exposes explicit owner
confirmation for the same person and team with a newer admitted epoch; GET never
replaces the captured proof. This supersedes the earlier ACL suspicion.

The AI renderer journeys passed in all seven locales at narrow and wide widths
on both host fixtures, including multiple ChatGPT profiles, local/LAN endpoints,
removal and recovery. These are fixture checks, not installed OAuth acceptance.
Compilation found the exported owner-lock type still omitted the new endpoint
lock; this is corrected. Endpoint credential preservation now occurs under the
configuration lock and clears the previous credential when the address changes.
Native compilation, installed use, live owner confirmation and subscription-funded
agent completion remain pending.

### AI controls verification and remaining delivery

Executor PR: https://github.com/UnlikeOtherAI/nessie-executor/pull/22.
The public source now has the AI tab, named ChatGPT profiles and multiple local
or LAN OpenAI-compatible endpoints. The inference servers need no executor;
the selected connected computer owns their routing and credentials.

Maxis passed build/typecheck/lint and all 42 focused connection tests, including
real Windows ACL-backed credential storage with no skips. The Windows common
library passed 39 tests, and the service, tray and native helper compiled.
Dictator passed strict SwiftLint and the Xcode app/unit-test build. The AI
journeys passed in seven locales at 390 and 1280 px for both host fixtures,
including name recovery, empty setup, multiple accounts and failed endpoint
save/retry. The full shared-console journey passed. Before/after screenshots
are embedded in PR #22, not committed. Translation lint passed.

Further friction recorded during these checks:

- The Windows storage test initially skipped because ordinary Node had no
  native ACL helper. The focused gate now uses the repository runner, so that
  prerequisite is explicit and the test actually executes.
- The macOS SSH environment had neither SwiftLint nor XcodeGen on its path.
  Official tools were placed only in the isolated verification directory and
  their SHA-256 hashes matched GitHub release asset digests.
- The first-use browser fixture originally invented a disconnected ChatGPT
  profile. It now checks an empty account list, so the screenshot represents
  what a new user sees.
- The full renderer test counted hidden AI rows as team rows. Scoping its
  assertions to Teams fixed the test; removal itself was correct.
- A failed endpoint save now keeps edits in place and explains that retry is
  possible, in every supported language.
- Real Strata discovery succeeded at http://127.0.0.1:8080/v1 on Maxis, returning
  qwen3.8-flash-next-gsq-rco-iq3_s with a 262144-token context. The same port at
  192.168.1.90 was unreachable; the check does not distinguish listener binding
  from firewall policy. Do not tell a person that saving an address makes a
  server reachable.

The installed app has not yet received these changes. Live explicit owner
confirmation, signed installed multiple-account authentication, a real LAN
inference request and the original subscription-funded agent task remain open.

The API focused gate initially failed because its assurance fixture writes a
real encrypted proof to PostgreSQL despite mocking executor records. A fresh
disposable loopback PostgreSQL database on Maxis was initialized and migrated;
all five owner-confirmation tests then passed with no skips through Turbo.
The dedicated database shut down cleanly. The gate documentation now states
that database prerequisite explicitly. The API source exercised was 03331b8b9b;
subsequent parent changes only advance the executor pin and verification docs.

Executor PR #22 merged as 30ba47d5bef31b0960b77215b468d9ca7277c0d3
after Verify and all Linux/macOS/Windows native CI checks passed. The Nessie
parent pin now names that merged revision. This is source integration, not
an installed release or completion of the live subscription task.

A focused headless Computers fixture on Maxis now verifies the existing
Confirm it’s mine control at 390/1280 px: the notice appears for the new API
projection, sends one confirmation and disappears on success. The admin
renderer is unchanged; API responses are fixture-backed, not live acceptance.
The initial blank page was a missing client-core build in the fresh checkout;
building the admin's shared dependencies through Turbo resolved it without
producing a production admin bundle.

PR #1650 at c86d414 failed both Lint and Build because the focused-gates index
reached 1,006 lines after integration, above its 1,000-line limit. Build stopped
at its lint prerequisite; these failures did not demonstrate a compilation error.
The AI verification instructions now live in a linked focused-gate chapter,
preserving the index anchor and all verification requirements. Markdown structure
and release-note validation passed locally, including all three release-note tests.

The same c86d414 run exposed a separate app-image failure: API ESLint rejected
a 123-character owner-confirmation guard against its 120-character limit. The
guard is now wrapped without changing behavior. Both API source files changed
by this PR passed ESLint on Maxis using their current source through stdin.
Passing the route source as an SSH command argument exceeded the Windows command
length limit; sending the verification script through stdin resolved that tooling
failure. The production image still requires a successful CI run.
