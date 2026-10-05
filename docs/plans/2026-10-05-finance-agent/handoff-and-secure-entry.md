# Open computer and secure entry

Slice 2 of the [finance agent plan](overview.md). Two primitives, one
guarantee: **a credential a person types never enters a model's context.**

## What exists, and what does not

| Piece | State |
| --- | --- |
| A person watches a cloud browser through Nessie, never the provider's live view | Built: `/api/browser-sessions/:sessionId/canvas`, a JPEG frame every 450 ms, input as `HumanBrowserInputSchema` |
| A person takes the controls and the agent is locked out | Built: `claimSessionControl`, 90 s lease, the agent's verb answers "Somebody is at the controls" |
| Canvas frames and human input reach no log, store, message or model | Built, by construction (`browser-cloud-canvas.ts`) |
| A person resumes an agent's stopped browser and drives it in that agent's private home | Built: `POST …/agents/:agentId/browser/resume`, `AgentScreenPanel` goes full screen and claims, **Done** ends it (`useEndResumedSession`) |
| Tabs come back as themselves after a release | Built: `AgentBrowserTab` handles restored by `browser_open` and by a resume |
| A run waits on a sign-in card and continues when it is answered | Built: `browser_login_request`, `assertBrowserSignInDone` |
| The card takes the person to the pages the agent opened | **Missing.** It opens their conversation with themselves, where they start from a blank browser |
| The card says what is happening | **Missing.** One status, "Waiting" |
| A secret typed into a page without the model holding it | **Missing.** `browser_act type` takes its text from the model |
| A static OAuth client secret entered through a card | **Missing.** It is plain JSON on the catalogue row; see [the connector chapter](xero-evidence-and-cfo.md) |

## Open computer

### The rule

A sign-in card has one primary action, **Open computer**. Where it leads is
the server's decision, sent as `browserLogin.doorway`:

- **`here`** — the card's conversation is the private home of its agent and
  this person (`isPrivateBrowserHome`). The person may already drive that
  agent's browser there. The action opens the conversation's Browser tool,
  resumes the agent's browser with the tabs it left, takes the controls and
  goes full screen. This is the reference's "drive that exact session": the
  same login store, the same live browser, the agent's own tabs.
- **`self`** — anywhere else. Today's doorway is unchanged: the person's own
  browser, in their conversation with themselves, on the session the card
  names. An agent's tabs in a shared room are not theirs to drive, and that
  rule is not relaxed.

`browser_login_request` releases the run's browsers itself before it parks,
as it does today (`login-request.ts`), and the person's press reopens them.
A sign-in card that waits a day costs nothing.

### `browser_login_request`

```ts
// packages/runtime — input (additive)
{
  service: string            // unchanged; the card's title is "Sign in to <service>"
  reason: string             // unchanged
  session?: 'personal' | 'team'
  /** The pages the agent left open for the person, at most six. */
  sites?: Array<{ label: string /* ≤ 40 */; tab: BrowserTabHandle }>
}
```

`sites[].tab` must be one of the caller's own open tabs. The worker reads each
tab's current URL and stores the host. A model never supplies a URL or a host
for the card, so a card cannot name a site the browser is not on.

```ts
// packages/schemas/src/agent-card.ts
export const BROWSER_SIGN_IN_MAX_SITES = 6

export const BrowserSignInSiteSchema = z.object({
  label: z.string().trim().min(1).max(40),
  /** Host of the page the agent left open, e.g. "www.amazon.co.uk". */
  host: z.string().min(1).max(253),
}).strict()

// BrowserSignInCardRecordSchema gains:
  sites: z.array(BrowserSignInSiteSchema).max(BROWSER_SIGN_IN_MAX_SITES).optional(),

// BrowserLoginCardPresenterSchema gains:
  sites: z.array(BrowserSignInSiteSchema).max(BROWSER_SIGN_IN_MAX_SITES),
  doorway: z.enum(['here', 'self']),
  /** The conversation `here` opens; null for `self`. */
  channelId: z.string().uuid().nullable(),
  /**
   * `waiting`: nobody has taken the controls on this session since the card.
   * `open`: this person has a live browser on it now.
   * `signed_in`: they took the controls since the card and no browser of
   * theirs is open on it, so Done will be accepted.
   */
  state: z.enum(['waiting', 'open', 'signed_in']),
```

`state` is computed at read time from the login's `lastSignedInAt`, the card's
creation time and the person's live sessions on that store. It is never
stored.

### Hand back

Ending the resumed browser is the hand-back. `DELETE
/api/browser-sessions/:sessionId` already captures the tabs and, for a
person's direct browser, presses every open sign-in card naming that session
(`findSignInCardsForSession`). The same press now follows the end of a
**person-resumed agent browser**, for cards whose agent and store are that
session's. The card's own **Done** stays, for a person who signed in some
other way.

`assertBrowserSignInDone` accepts either proof:

1. the person took the controls on this store since the card was posted, and
2. no browser of theirs — direct, or resumed from this agent — is still open
   on it.

Its two refusals keep their codes (`BROWSER_SIGN_IN_MISSING`,
`BROWSER_SIGN_IN_STILL_OPEN`).

### What the continuation is told

The response message is the ordinary card press. The card's state note adds
one server-written line: which tabs were restored, by label. The agent then
calls `browser_open`, observes each tab and reports per site what it found —
signed in, or still asking. Nessie cannot see a sign-in happen, so the card
never claims one per site.

### Failure and resume

| Event | Result |
| --- | --- |
| The person closes the tab or the app while driving | The control lease lapses in 90 s; the resumed browser ends on its idle window (five minutes) and captures its tabs. The card stays open, `state` returns to `signed_in` or `waiting`, and Open computer works again. |
| The person never comes back | The run stays parked. The card has no expiry; cancelling the run cancels it. |
| The browser cannot be resumed (no connection, rejected Browserbase key, revoked grant) | The existing distinct refusals render on the Browser tool's resting face. The card stays open. |
| A team session in the private home | The claim asks "shared with the whole team" (`TeamShareConfirmDialog`) exactly as it does today. |
| The worker restarts while the run is parked | Nothing is running; the press starts the continuation as usual. |
| The site signs the agent out again later | The agent posts a new card. Each is independent. |

## A continuation keeps its browser

Found while reading for this plan, and a prerequisite for everything below.
A run finds its browsers by its own id (`findLiveSessionsForRun`). A run that
parks — on a card, or on an approval — is not terminal, so nothing releases
its browser; and the press starts a **new** run (`continuationOfRunId`) that
no session row names. Nothing in `@nessie/browser-cloud`, the worker's browser
verbs or `run-resume-core.ts` reads `continuationOfRunId`. The continuation
is told "No browser is open", and the browser it left bills until its
lifetime ends.

**Rule.** `resumeSuspendedRun` moves the parked run's live
`cloud_browser_sessions` rows to the continuation in the transaction that
creates it. A session whose lifetime ended while the run was parked is
released there instead, with its tabs captured, so `browser_open` brings them
back. One database test pins both: park on a card with a browser open, press
inside the lifetime and after it, and observe from the continuation.

This is what lets an agent ask a choice question in the middle of an order
history and carry on from the same page.

## Secure entry into a page

For a password re-prompt, where taking over the whole browser is more than
the moment needs. The person types into a masked field on the card; the value
goes into the page; the model never holds it.

### Flow

```
agent          worker                      API                     person
  │ browser_secret_request(tab, nodeId, label)
  ├──────────────▶ verify the node is a password input
  │                record the page's origin
  │                postAgentCard(secret → browser_field)
  │                park (waiting_input) ─────────────────────────▶ card
  │                                                                 │ types
  │                                         press ◀─────────────────┘
  │                                         seal value → browser_secret_fills
  │                                         resume
  │ continuation: "provided for https://www.amazon.co.uk — fill id …"
  │ (browser still open → same page; lifetime ended → browser_open, observe)
  │ browser_secret_fill(fillId, tab, nodeId)
  ├──────────────▶ re-verify origin and node
  │                decrypt, Input.insertText, mark consumed
  │ ◀───────────── "Entered into the password field on www.amazon.co.uk."
```

### Tools

Both follow the `browser_open` grant; neither is separately grantable.

```ts
// browser_secret_request — input
{ tab?: BrowserTabHandle; nodeId: number; label: string /* ≤ 80 */ }
// output
{ cardId: string; output: string }   // parks the run on the card

// browser_secret_fill — input
{ fillId: string /* uuid */; tab?: BrowserTabHandle; nodeId: number }
// output: one sentence. Never the value, its length or a prefix.
```

`browser_secret_request` refuses, with a sentence the model can act on, when:

- the node is not an `<input type="password">` (read with `DOM.describeNode`;
  the AX role alone is not trusted) — *"Only a password field takes a secure
  entry. For anything else ask for a sign-in."*;
- the field's frame is not same-origin with the top-level page;
- the page is not `https:`;
- the run has no live requester, or the session is a team session in a
  shared room (a password belongs to one person; the card goes only to them).

The card is server-written, like the sign-in card: title *"Password for
`<host>`"*, one `secret` block, one action **Send**, respondent the requester
alone, expiry fifteen minutes.

### Destination

```ts
// packages/schemas/src/agent-card-secret.ts — a fifth destination
z.object({
  kind: z.literal('browser_field'),
  agentBrowserId: z.string().uuid(),
  /** Scheme, host and port of the page, as the worker read it. */
  origin: z.string().url(),
}).strict()
```

`card_post` refuses a `browser_field` destination. Only
`browser_secret_request` writes one, through `postAgentCard`, so a
model-authored card can never name an origin.

The presenter gives the secret block two fields the renderer needs:

```ts
// PresentedSecretBlockSchema gains
delivery: z.enum(['store', 'page']),   // absent on an older card means 'store'
// destinationLabel is the host for 'page'
```

### Where the value lives

```prisma
model BrowserSecretFill {
  id                String    @id @default(uuid()) @db.Uuid
  organizationId    String    @db.Uuid
  cardId            String    @unique @db.Uuid
  agentId           String    @db.Uuid
  agentBrowserId    String    @db.Uuid
  requestedByUserId String    @db.Uuid
  origin            String
  /** AES-256-GCM under the deployment key ring, as connector secrets are. */
  sealedValue       Bytes
  keyVersion        String
  attempts          Int       @default(0)
  consumedAt        DateTime?
  /** The live session it was entered into; the scrub reads by this. */
  consumedSessionId String?   @db.Uuid
  expiresAt         DateTime
  createdAt         DateTime  @default(now())
}
```

- Written inside the press transaction. `secretOutcomes[key]` is
  `{ kind: 'browser_field', fillId, origin }`.
- Readable by exactly two code paths: `browser_secret_fill` and the scrub.
- Deleted when the session it was entered into is released (the same place
  release is fused to the run's status), and by the card sweep at `expiresAt`
  when it was never used. A consumed row whose session has gone is deleted on
  sight.
- Three failed attempts (wrong origin, node gone) burn the row. The agent asks
  again.

### The fill

Under `withCloudBrowserSessionControlLock`, in this order:

1. the row is unexpired, unconsumed, and belongs to this agent and this store;
2. the tab's top-level origin equals `origin`;
3. the node is an `<input type="password">` in a same-origin frame;
4. focus it, select its contents, `Input.insertText` the decrypted value;
5. set `consumedAt` and `consumedSessionId`; overwrite the buffer.

Any failed check before step 4 returns a sentence naming which, increments
`attempts`, and enters nothing.

### The scrub

A page can put a password where an observation reads it: a "show password"
control turns the field into text, and some pages mirror what is typed.

What a model can read from a browser is small and closed: the page channel
is an allow-list of eleven CDP commands (`PAGE_COMMANDS`), no verb returns an
image, HTML or page text, and an observation is the address, the title, the
tab list and at most 200 accessibility nodes of 256 bytes each. That leaves
four places a value can surface — a node's `value` or `name`, the address,
the title, a tab's address — and one indirect one, a downloaded file.

- `observeBrowser` drops `value` for every node whose DOM element is a
  password input. Today it passes through whatever Chrome reports.
- For a session with a consumed fill, every model-visible string a browser
  verb returns — node names and values, the address, the title, tab lists, a
  download's file name — has each exact occurrence of a filled value replaced
  with `[secure entry]`. One function, `scrubSecureEntries(sessionId, text)`,
  called where the tool result is assembled (`renderObservation` and its
  siblings), so a new verb cannot forget it.
- `browser_download` refuses on a tab whose document holds a filled field,
  until that tab navigates.

The scrub is exact-match. A page that transforms the value before showing it
defeats it; that is risk 2 in the overview and the canary suite measures it.

### The guarantee, stated so it can be tested

The plaintext exists in: the person's browser memory until the press settles;
the request body of that press; API memory during the press; the sealed row;
worker memory during the fill; the page it was typed into.

It does not exist in: the `AgentCard` row, its spec or resolution; any
message; the run transcript or `RunCheckpoint.crashState`; a tool call's
arguments, `inputSummary` or `outputPreview`; a realtime frame; audit
metadata; a log line; any request to a model provider.

### Proof

A real-stack suite, `admin/e2e/secure-entry/`, on its own ports, with the
content-keyed mock model that keeps a request log
(`admin/e2e/agent-conversations/mock-server.mjs`) and a browser the suite
owns.

1. Type a canary (`Canary-<uuid>`) into the card. Drive the mock model
   through request → fill → observe on four pages: a plain sign-in form; one
   with a "show password" control the model then clicks; one that mirrors the
   field into visible text; one that submits by GET.
2. Assert the canary is absent from every mock-model request body; from every
   text and JSON column of every table (a generic scan over
   `information_schema`, the sealed column excepted); from the recorded
   realtime frames; from API and worker output.
3. Assert the page's field holds the canary (read by the suite, not the
   model).
4. Assert a fill against another origin, and against a text input, enters
   nothing and says why.
5. **Red first:** with the scrub disabled the mirroring page must fail step 2.
   A suite that passes without the scrub proves nothing.

The provider cannot reach a local page, so the suite needs a CDP endpoint it
controls. If `@nessie/browser-cloud` has no test-only local provider, wave 2
adds one behind a flag that production builds reject.

## What a person can reach (Rule zero)

- **Home:** the conversation's Browser tool (`/channels/:channelId/tools/browser`,
  `ChatToolDock` → `AgentScreenPanel`), unchanged.
- **Doorways:** the sign-in card's *Open computer*; the secure-entry card in
  the conversation where the agent asked.
- No settings page, no new grant. Both follow the browser grant on the
  agent's Access tab.

## Standards this changes

`docs/standards/agent-cards.md` (the `browser_field` destination, the sign-in
card's doorway and state), the browser plan's step 6 as-built notes,
`docs/standards/disclosure-boundaries.md` (a filled value is never a source),
and `docs/standards/personal-assistant-tools.md` for the two new verbs.

## Seams

| What | Where |
| --- | --- |
| The sign-in tool and its release before parking | `worker/src/run/browser-cloud/login-request.ts` (`requestBrowserLogin`, :92-99) |
| The one door for cards, with its `browserLogin` step | `worker/src/run/pa-tools/agent-card-post.ts` (`postAgentCard`) |
| Done's check | `api/src/services/agent-card-response.ts` (`assertBrowserSignInDone`, ~:196) |
| Cards pressed when a browser is closed | `api/src/services/browser-login-card-selection.ts` (`findSignInCardsForSession`) |
| Who may drive | `packages/browser-cloud/src/session-control.ts` (`userMayClaimCloudBrowserSessionControl`, `isPrivateBrowserHome`) |
| The presenter | `api/src/services/agent-cards.ts` (`presentAgentCard`, :132-229) |
| A person resumes an agent's browser | `POST /api/threads/:threadId/agents/:agentId/browser/resume`; ends with `DELETE /api/browser-sessions/:sessionId` |
| Resume of a parked run | `api/src/services/run-resume-core.ts` (:169-216) |
| The secret destinations | `api/src/services/agent-card-secret-placement.ts` (`resolveAgentCardSecretPlacements` :113-337 — a new kind goes **before** the connector fall-through — and `storeAgentCardSecrets` :340-470) |
| The page channel and typing | `packages/browser-cloud/src/target-page.ts` (`PAGE_COMMANDS`), `browser-actions.ts` (`observeBrowser` :95, `type` = `DOM.focus` + one `Input.insertText` :163-166, `renderObservation` :211-227) |
| The session lock | `withCloudBrowserSessionControlLock` (`session-control.ts`) |
| Where a session is released | `packages/browser-cloud/src/session-release.ts` (`releaseCloudBrowserSession` :152-212) |
| The connector key ring, for sealing | `packages/mcp-manage/src/mcp-oauth-secret-store.ts` (`createPgSecretStore`) |

## Integration status — Sol handoff completion

Sign-in cards now resolve `sites` against the caller's owned live tab handles
before releasing the browser. The presenter computes the private-home doorway
and the current control/hand-back state at read time. Direct browsers and this
card agent's person-resumed browsers both keep Done blocked until closed;
hand-back of a resumed browser presses only that agent's cards on its store.
Continuations atomically inherit unexpired active/allocating sessions. Expired
sessions currently remain assigned to the parked run for the existing reaper to
capture and release; immediate expiry capture during continuation is still an
acceptance gap, and must not be reported as H7 proved.

The continuation worker now captures/releases the parked run's expired leftover
sessions before tool setup. Live sessions have already moved atomically in the
API transaction, so this cleanup cannot close an inherited live browser.
Release has a purpose-specific capability read that allows expiry for capture,
while the driving lookup continues to reject expired capabilities. This is a
small timing deviation from the chapter: provider I/O occurs at continuation
execution, outside the database claim transaction, rather than holding that
transaction open across provider I/O. A provider that already ended the browser
cannot supply a final capture; the per-action saved tabs remain the restore source.
