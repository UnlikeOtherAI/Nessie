---
name: ui-design
description: How to design or redesign an admin screen in Nessie so a first-time person understands it — what goes on a page, what gets its own page, which shared parts to use, and how to prove it before showing Ondrej. Use for any new page, tab, dialog, table or flow in admin/.
---

# Designing a screen for people

Read this before laying out any screen in `admin/`. The design tokens, components
and geometry are in [`docs/standards/design-system.md`](../../docs/standards/design-system.md);
this file is about what goes on a screen and why.

## 1. The person decides the structure, not the data

- Split screens by what a person is trying to do, never by how the data is
  stored. "Install the app", "see my computers" and "connect a new one" are three
  jobs; one API record does not make them one page.
- Design every screen in each state a person can be in, and show them
  separately. At least: **first time** (they have set nothing up themselves;
  things other people set up or shared do not count) and **returning** (they
  have). A first-time person lands on the explanation and the first step; a
  returning person lands on their things.
- One job per screen. When a page starts to hold two jobs, use tabs (the
  `ScreenHeader` tab slot) or a separate page. Do not stack sections until the
  page scrolls past what the person came for.
- A flow is steps a person would say out loud: "Have you installed it?", "Get
  the code", "Type it in", "Connecting…", "Share it?". Ask the question the
  person is actually answering. Do not make them compare codes or fingerprints;
  wait with a spinner and confirm when the thing happened.
- Say what to do next, where the person is. A page that begins a flow ends with
  the button for the next step, not a reference to a button elsewhere.
- Connecting something that lives outside Nessie — a computer, an AI app, an
  account — is a setup flow: one home holds the steps, every other surface
  shows a doorway that names it, and the dialogs share their parts. Follow
  [setup flows](../../docs/standards/setup-flows.md).

## 2. Every element must justify itself

- For each element, write one sentence that starts "A person needs this here
  because…". If the sentence cannot be written, remove the element.
- Nothing goes on a screen because it was in the prompt, in the API response,
  or in an older screen. That is the AI slop Ondrej means: it reads as filler
  and it teaches nobody anything.
- Header actions are for the one or two things most people do on the page.
  Rare actions go in a menu; rare *information* goes on the detail page or
  behind a fold.
- Counts, badges and notices appear only when they carry news. A "Reviewed
  drafts (0)" button is clutter; "Scout edited copies of 2 folders on Studio
  Mac" is news.

## 3. Words

- Use the words a first-time person would use, and say what the product words
  mean the first time they appear. Avoid: executor, pair, fingerprint, lease,
  session, draft, promote, descriptor, scope. Prefer: computer, connect, code,
  task running now, copy of a folder, approve, who may use it.
- Status words are explained somewhere on the same screen (a help rail, a
  tooltip, a "what the words mean" list): Online, Offline, Turned off.
- Name the thing, not the mechanism: "Studio Mac is connected", not "pairing
  confirmed"; "last seen 2 min ago", not "heartbeat".
- Say who did what and where: "Someone pressed Decline in Nessie Computer on
  Studio Mac", not "pairing was rejected".
- Never show something that does not exist yet. A download button for an
  installer that is not published, or a command that fails, is worse than
  nothing. Hide that platform and say so.

## 4. Shared parts, the same everywhere

- A list is the shared `DataTable`, with the same column style on every page.
  A clickable row shows a chevron pointing right at its end, and opens a
  **separate** page (`ScreenHeader` with Back); detail never expands inline.
- A table at the bottom of a page pages with `PaginationFooter` inside
  `PageFooter`, after `PageBody`, so the controls stay at the visible bottom.
  Same component, same position, every page.
- A titled group of controls is a `Section` (no frame). A card is only for
  something that must read as one object. No nesting: a card never contains a
  card, a box never sits in a box.
- **The title row holds exactly four things: Back, the thing's icon, the
  title, and the action buttons. Nothing else.** No eyebrow, no status pill,
  no description, no tab strip. The header's rule sits directly under that
  row. The status pill, the one-line description and the tab strip go
  **below** the rule, at the top of the page body, in that order. Pass nothing
  to `ScreenHeader`'s `eyebrow`, `subtitleContent` or `tabs` slots.
- The icon is the thing's own mark — a person's or agent's avatar, a project's
  mark, a computer's OS logo — on every detail page, never on some.
- A status and a time never contradict: something that is Online has no
  "last seen"; last seen appears only when it is not connected.
- A picture of another app's screen is an example and must look like one: draw
  it inside `ExampleScreen` (a tiny old-fashioned desktop with a green hill and
  a blue bar), with the example's values blanked, so nobody mistakes it for
  this page or types the example in.
- Choosing people is one control everywhere, the one that addresses a message
  (`RecipientBar`): chips and an autocomplete, never a bespoke dropdown.
- A tab strip keeps its choice in the address with `useTabParam`, never in
  component state, so Back, a reload and a shared link land on the same tab
  (`admin/test/tab-param.test.ts` enforces it).
- Controls that share a row — inputs, selects, buttons, token fields — share
  one height and one baseline, with their labels on one line above them. A
  control whose helper text sits under it beside one without is misaligned:
  put helper text below the whole row, or give every control the same shape.
- Help lives in a rail on the right, open by default on a wide screen. It
  slides in and out and pushes the content; where the page cannot give up the
  width (below the `lg` breakpoint) the same rail slides over the content as a
  drawer with a scrim. Closing it is remembered per page. The shared screen header owns one Help/chat
  action at the far right of the title row; on narrow bars it can move into
  the existing More menu. Never add a Help button in the body or tab row.
  Every page offers Chat when the site agent is enabled. Only pages with
  written guidance show the Help/Chat switch; other pages open Chat alone. The
  page's own specialist, when available, is a third option contributed through
  `HelpRail.assistant`, highlighted with the shared TabBar primary tone. Opening
  a closed rail selects that specialist. Never give it a separate dock or open button.
  rail explains what the thing is for, who decides what, how it connects, and
  what the status words mean. It never repeats the page.
- Pages run edge to edge with the one `--page-gutter`; colours are tokens
  only; 44 px targets wherever a finger arrives. Details in the design-system
  standard.

## 5. Phones

Design at 390 px as a first-class case, not a reflow. Ask what the person is
doing on a phone: for a computer install, they are reading instructions and
typing a code, so instructions and the code field lead and downloads follow.
Dialogs must fit or scroll with their buttons reachable.

## 6. Prove it before showing it

1. Draw the screens over mock data in a fixture (`admin/e2e/<name>/`, a
   `NESSIE_<NAME>_E2E_FIXTURE` flag, query switches for every state) and
   test each relevant state at 1280 and 390 px. Screenshot only the most
   significant visible changes for the PR; the final evidence set has at most
   20 images unless the user approves more. Discarded drafts and retakes do
   not count toward that limit. Run the UI tests in a local or
   test environment; headless is the default, with desktop and phone visual
   verification.
2. Hand every screenshot to an Opus subagent briefed as a naive first-time
   user, in each state, and ask for ranked problems with exact replacement
   wording. Adopt the wording and flow fixes; list what you did not adopt and
   why.
3. Share the pictures and a clickable preview, with any open decisions stated
   plainly. Continue routing, data wiring and translation (all seven locales)
   without waiting for UI approval, unless the user explicitly asks for an
   approval checkpoint. Visual verification and fixing discovered problems
   remain required before delivery.
