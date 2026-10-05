# Admin surfaces

The surfaces of the [finance agent plan](overview.md), specified to the row.
They are built first, against fixtures, and the server work is briefed from
the shapes they consume. Every string is translated in all seven locales in
the same change (`pnpm lint:translations`). English below is `en-GB`.

Rules that hold for every surface here:

- One card system. Each surface is a block inside `AgentCardMessage` or a
  small component it mounts; none is a new card kind.
- Colour is tokens only (`admin/src/styles.css`). New classes sit beside
  `.agent-card-*`.
- A phone gets 44 px targets on coarse pointers; nothing relies on hover.
- A settled card is a record, never a disabled form.
- Files stay under 500 lines; `AgentCardBlocks.tsx` and
  `AgentScreenViewer.tsx` are near it, so new work lands in new files.

## 1. Choice block

`AgentCardChoice.tsx`, mounted by `AgentCardBlocks` for
`block.type === 'choice'`. Contract in
[answer-cards-and-steering.md](answer-cards-and-steering.md).

### Anatomy, open and answerable

```
Which of these are business expenses?                    ← legend, 12px, --tx
Choose any that apply                                    ← hint, 11px, --tx3
┌──────────────────────────────────────────────────┐
│ [A]  Makita drill — £189.00                      │   ← option row
│      Screwfix, 14 March 2024                     │   ← description, 11px, --tx3
├──────────────────────────────────────────────────┤
│ [B]  Garden hose — £24.99                        │
├──────────────────────────────────────────────────┤
│ [C]  Printer ink — £41.50                        │
└──────────────────────────────────────────────────┘
[ Type your own answer                             ]     ← unless allowOwnAnswer is false
```

- **Layout.** Rows by default, full width, gap 6 px. **Chips** — inline,
  wrapping pills — when there are at most six options, none has a
  description and every label is at most 24 characters.
- **Letter.** `A`, `B`, `C` … from the option's position, in a 20 px square,
  `aria-hidden`. It lets a person answer "B" in the composer.
- **Option.** 1 px `--sep` border, `--radius-md`, `--overlay-weak`
  background, minimum height 34 px (44 px on a coarse pointer). Hover and
  focus-visible: border `--tx3`. Selected: border `--accent`, background
  `--accent-soft`, letter square `--accent` on `--on-accent`.
- **Hint.** `Choose one` or `Choose any that apply`.
- **Own answer.** A text input, placeholder `Type your own answer`, 500
  characters, `aria-label` *"Your own answer: `<label>`"*.

### Two behaviours, decided by the card's structure

- **Quick answer.** The card's only field is one `single` choice. An option
  is a button: pressing it answers the card through the card's submitting
  action, whose own button is not drawn. The own-answer input gains a send
  button (and Enter) that answers with the typed text. Options are
  `role="button"` inside a labelled `role="group"`.
- **Form.** Anything else — a `multiple` choice, or a choice beside other
  fields. Options are selections and the card's submitting action sends
  them; it is disabled until every choice has an answer. `single` is a
  `radiogroup` with a roving tab stop and arrow keys; `multiple` is
  checkboxes, each a tab stop, Space toggles. In a `single` choice the own
  answer and the options exclude each other: typing clears the selection,
  selecting clears the text.

### States

| State | What is drawn |
| --- | --- |
| Pressing | The pressed option shows selected; every control is disabled until the press settles. |
| Refused | A line in `.agent-card-error` saying the action could not be completed, in the reader's language; the form still open. |
| Not a respondent | Options visible and disabled; footer reads *Waiting for `<names>`*. |
| Answered by a press | Question above, answer below: the chosen labels joined by commas; an own answer in quotation marks. |
| Answered in chat (`chatAnswer`) | The pill reads **Answered in chat**; no value row; footer *`<name>` · `<time>`*. A card words cannot answer reads **Closed — answered in chat**. |
| Expired, cancelled | Question only, with the existing status pill. |

Test ids: `agent-card-choice-<key>`, `agent-card-choice-option-<key>-<value>`,
`agent-card-choice-other-<key>`, `agent-card-choice-send-<key>`.

## 2. Sign-in card — Open computer

`AgentCardSignIn.tsx`, mounted by `AgentCardMessage` when
`card.browserLogin` is present. It replaces today's notice paragraph and the
"Open my browser" button. Contract in
[handoff-and-secure-entry.md](handoff-and-secure-entry.md).

```
I need you signed in to three shops before I can read your orders.   ← card.message
──────────────────────────────────────────────────────────────────
🖥  Sign in to Amazon, eBay and Screwfix              [Waiting for you]
    To read your order history

    Amazon        www.amazon.co.uk
    eBay          www.ebay.co.uk
    Screwfix      www.screwfix.com

    🔒 You sign in yourself. CFO can't see the screen or what you
       type while you have the controls.
       Saved in your personal browser — only you and your own agents use it.

    [ Open computer ]   Done
```

- **Sites.** `browserLogin.sites`, one row each: label in `--tx`, host in
  `--tx3`. No per-site status: Nessie cannot see a sign-in happen. The list
  is absent when the agent named none.
- **Privacy lines.** Always the first sentence. The second is by session:
  *"Saved in your personal browser — only you and your own agents use it."*
  or *"Saved in the team browser — every agent of this team can use this
  sign-in."*
- **Pill.** `waiting` → *Waiting for you* (accent); `open` → *Computer open*
  (warning); `signed_in` → *Ready to hand back* (success); resolved →
  *Handed back* (success).
- **Actions.** *Open computer* is primary while `state` is `waiting` or
  `open`; **Done** is secondary. When `state` is `signed_in` they swap.
  - `doorway: 'here'` → `/channels/<channelId>/tools/browser?handoff=<cardId>`.
  - `doorway: 'self'` → today's path: the person's conversation with
    themselves at its Browser tool, `?session=<session>`.
- **Refusals** from Done keep their place under the body:
  *"Take the controls and sign in first, then hand the computer back."*
  (`BROWSER_SIGN_IN_MISSING`) and *"The computer is still open. Press Hand
  back there, which closes it and finishes this."*
  (`BROWSER_SIGN_IN_STILL_OPEN`).
- **Not the respondent.** No actions, no session line; *Waiting for
  `<name>`*.

### In the Browser tool

`BrowserHandoffBar.tsx`, mounted by `AgentScreenPanel` above the viewer while
the address carries `?handoff=<cardId>` and that card is open for this
person.

```
Sign in to: Amazon · eBay · Screwfix          [ Hand back to CFO ]
```

- Arriving with `?handoff=` and no live browser starts the resume once,
  without a second press; the panel then goes full screen and claims the
  controls, as a resume does today. A refusal renders on the resting face as
  it does now, and the bar stays.
- **Hand back to `<agent>`** replaces the viewer's own *Done* while the bar is
  shown. It ends the resumed browser (`useEndResumedSession`), then returns
  to the conversation. The server presses the card; the client only
  re-reads it.
- The bar is not shown to anyone else, and disappears when the card closes.
- The parameter is removed from the address when the card closes, so Back
  does not reopen a finished hand-off.

## 3. Secure entry field

The existing `secret` block, in `AgentCardSecret.tsx` (moved out of
`AgentCardBlocks`). One treatment for both deliveries.

```
🔒 Amazon password                                  www.amazon.co.uk
[ ••••••••••••                                                      ]
Goes straight into the password field on www.amazon.co.uk.
CFO never sees it and it is not kept in this chat.
```

- `delivery: 'page'` — help: *"Goes straight into the password field on
  `<host>`. `<agent>` never sees it and it is not kept in this chat."* The
  host also sits at the right of the label row.
- `delivery: 'store'` — help: the agent's own `help`, else *"Stored securely
  in `<destination>`. `<agent>` never sees it and it is not kept in this
  chat."*
- `type="password"`, `autoComplete="off"`, no reveal control.
- Settled: *`<label>`* → *Provided* or *Not provided* — translated, which
  today's English literals are not.

## 4. Drafts-only boundary

### On the agent's Access tab

A first section, **Money**, in `AgentAccessTab.tsx`, drawn by
`AgentMoneyBoundary.tsx`.

- **On** (`agent.financialBoundary === 'drafts_only'`): a locked row.
  *"Drafts only"* with a lock mark, and *"This agent can prepare bills and
  records. It can never approve, pay, buy or send money, and nothing it
  starts can either. This cannot be turned off."* No control.
- **Off, and the viewer may edit the agent:** a switch, *"Drafts only"*, off,
  with *"Turn this on for an agent that works with money. Once on, it stays
  on for this agent."* Turning it on opens the shared `ConfirmDialog`:
  *"Make `<agent>` drafts only? It will never be able to approve, pay, buy or
  send money, and this cannot be undone for this agent."* — **Turn on**.
- **Off, read only:** the section is absent.

### In the conversation

`BoundaryNotice.tsx`, rendered by `ChannelMessageBody` for
`metadata.boundaryNotice`. A compact `ChatCardShell`, no actions.

```
🛡 Stopped by the drafts-only boundary
   CFO tried to open a payment page on www.amazon.co.uk.
   It can prepare drafts. It can never approve, pay or buy.
```

The second line is chosen by `reason`:

| `reason` | Sentence |
| --- | --- |
| `payment_page` | *`<agent>` tried to open a payment page on `<target>`.* |
| `blocked_site` | *`<agent>` tried to open `<target>`, which it may not use.* |
| `write_tool` | *`<agent>` tried to use `<target>`, which can change money or records.* |
| `write_request` | *`<agent>` tried to send data to `<target>`.* |
| `risky_action` | *`<agent>` tried an action on `<target>` that could buy, pay or approve.* |

## 5. Connecting Xero

The existing `AppSetupCard`, with the own-app step added. Contract in
[xero-evidence-and-cfo.md](xero-evidence-and-cfo.md).

- **Managed** (the deployment has a Xero app): today's card — *Connect Xero*,
  the provider's consent window, *Connected*.
- **Your own Xero app** (`status: 'needs_client'`): two fields and the value
  to paste back.

```
Xero                                                  [Needs your Xero app]
Create a Web app in Xero's developer portal, then paste its details here.

Redirect URI   https://api.nessie.works/api/mcp/oauth/callback   [Copy]
Client ID      [                                                 ]
Client secret  [ ••••••••                                        ]
               CFO never sees the secret and it is not kept in this chat.

[ Save and connect ]
```

- **A classified failure** replaces the opaque `failureCode` fold with a
  sentence and the action that fixes it:

| `failureCode` | Sentence | Action |
| --- | --- | --- |
| `oauth_invalid_client` | *Xero did not accept that client ID and secret.* | The two fields again |
| `oauth_redirect_mismatch` | *The redirect URI in your Xero app does not match.* | The URI with **Copy**, then **Try again** |
| `oauth_access_denied` | *The connection was cancelled in Xero.* | **Try again** |
| `oauth_no_organisation` | *No Xero organisation was chosen.* | **Try again** |

## 6. Progress card

`TodoProgressCard` moves onto `ChatCardShell` and shows its steps.

```
VAT catch-up 2023–25                                        [Running]
4 of 9 steps finished
✓ Sweep Gmail for receipts                                  212 found
✓ Amazon orders                                             148 of 148
◐ eBay orders                                     37 of 61 · 3 failed
    Three invoice downloads timed out; I will retry them.
○ Screwfix orders
▸ 5 more
```

- A row: status mark, title, and at the right the count — *`done` of
  `total`*, or *`done`* with the step's `unit` when there is no total, then
  *· `failed` failed* in `--danger` when it is above zero.
- The note shows under a `running` or `failed` step, clamped to two lines.
- Every step that is not `pending` is shown, then the first two pending;
  the rest fold under *`n` more*.
- Marks are text glyphs with an `aria-label` (*Done*, *Running*, *Failed*,
  *Skipped*, *Not started*), not colour alone.

## 7. Talking to a working agent

In a conversation whose only person is the reader and whose agent has a run
in progress:

- The composer's placeholder becomes *"Message `<agent>` — it reads this at
  its next step"*.
- The thinking bubble (`ThinkingBubble.tsx`) gains **Pause** before its
  **Stop** (`RunPauseButton`, a sibling of `RunStopButton`). While the pause
  is pending it reads *Pausing…*.
- A paused run's notice carries the existing **Continue** button
  (`RunStopContinue`) and reads *"Paused. Continue, or reply to carry on."*

Seams and rules in [answer-cards-and-steering.md](answer-cards-and-steering.md).

## Fixture suite

`admin/e2e/finance-cards/` — a pure fixture suite
(`NESSIE_FINANCE_CARDS_E2E_FIXTURE`, script `test:e2e:finance-cards`) over the
real `AgentCardMessage`, `TodoProgressCard`, `BoundaryNotice`, the Access
tab's Money section and `AppSetupCardView`, at 1280 and 390 px, in `en-GB`
and German. One script, three pages, each added by the slice that owns its
surface: `index.html` (cards, the to-do card, the sign-in card, the secure
field and the hand-off hook), `boundary.html` and `connect.html`. Pause is
pinned where Stop already is, in `admin/e2e/run-stop`. It pins: chips against rows; a quick answer posting
exactly `{actionKey, values}` on one press; a form posting an array for a
multiple choice; the own answer excluding a selection; Tab and arrow order;
every state in the tables above; the sign-in card in each `state` and both
doorways; the hand-off bar; the secure field's two deliveries and that the
typed value is in the posted body and nowhere in the DOM after the press; the
boundary notice per reason; and the progress card before and after.

It runs before the server work exists and stays as the surface's regression
suite. Real-stack and live cases are in
[waves-and-verification.md](waves-and-verification.md).

Fixture screenshots can be retained outside a disposable worktree with
`NESSIE_FINANCE_ARTIFACTS_DIR`; finance-cards and run-stop use separate
subdirectories there. The working-agent composer hint appears only in a
one-person agent DM with a live run for that composer’s reply scope.

The working-agent composer placeholder is rendered with the shared `ChannelComposer`
in `pnpm --filter @nessie/admin test:e2e:working-composer`: desktop and phone
show the next-step hint while that scoped run is live and restore the ordinary
recipient placeholder when it ends.
