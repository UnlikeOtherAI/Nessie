# The admin — designing the widget

Status: built here, 16 October 2026, against
[the UI design skill](../../../skills/ui-design/SKILL.md) and
[the design system](../../standards/design-system.md). Every string is in the
`websiteChat` catalog, and the new provider's words in `comms`.

## Home and doorways (Rule zero)

- **Home:** the widget's page, `/comms/accounts/:id` for a `web` endpoint.
  Admin › Clients › Channels renders it full-width instead of the
  list-beside-detail frame, with Back to Channels, because designing a
  bubble beside a live preview needs the width a side pane cannot give.
- **Doorways:** Add channel › **Website chat** card (creates and opens the
  page); the Channels list row, which says "Waiting for the code on your
  website" until the code is seen and "Live" after; the Clients setup
  guide's step 1, which lists a waiting chat with Finish setting up; once
  installed, the Clients menu › Inbox › Accounts row with the speech-bubble
  mark, whose inbox (like any inbox narrowed to one channel) carries
  **Channel settings** back to this page; Customer details on a web conversation names the page the visitor
  wrote from.
- **Installed is what makes it a Clients channel.** The endpoint exists from
  creation, because the snippet needs its key, but `useCommsTeams` leaves a
  `web` endpoint out of every Clients surface until its `activatedAt` is set
  — which the server does on the first config load from an allowed origin.

## Add channel › Website chat

The card reads: **Website chat** — "A chat bubble on your own website.
Visitors write to you here; you answer from the Inbox or let an agent." Its
action, **Add website chat**, swaps the catalogue for the one-step form:
**Name** (`Website`, "Only your team sees this.") and "Which website is it
for?" (`yourcompany.com`, optional, "You can add more websites later"), with
"Choose another channel" leading back. **Create** makes it and opens its
page. Only an organisation owner or admin sees the action; a
member sees the card with "An administrator adds channels."

## The page

Title: the channel's name, renamed where it stands (press, type, Enter).
Icon: the speech-bubble mark. Header action on narrow layouts only:
**Preview**, which opens the preview in a sheet with its own heading and
close control. The status pill under the rule says what needs a person
first, naming the step that fixes it: **Automatic replies paused · turn them
back on in step 4**, **Live on nessie.works · a website was refused (step
4)**, **Live on nessie.works · no agent answers visitors (step 3)** (or
**No agent answers visitors yet (step 3)** before it is live) while no agent
drafts or replies, **Live on nessie.works · no folders to answer from (step
3)**; else
**Live on nessie.works**, or **Not on any site yet · it becomes a channel once
the code from step 5 is on your website** — the one place that says why the
chat is not yet in the Inbox menu.

On a wide layout the body is two columns: the steps (max 640 px) and the
preview, sticky, in the remaining width. The help rail stands to the
right of both, open by default on `lg` and up.

Every control saves as it changes (`useAutosave`), one `SaveStatus` line
beside the status pill, in its `automatic` form: "Changes save automatically"
while quiet and "Saved automatically" after a save, because a whole page of
controls with no Save button otherwise leaves a person looking for one. A patch carries the revision the page read; a
`REVISION_STALE` refusal reloads the live widget and says "Updated by
someone else just now".

### The preview

A small browser window (three dots, an address bar naming the first
allowed domain or `your-website.com`, a page of grey lines) with the real
widget mounted inside it in `container` placement, laid out at 480 × 600
and CSS-scaled to the column, as a dashboard tile is. A strip above it
chooses what the visitor is seeing — **Bubble**, **First screen**,
**Conversation** — and the widget jumps there through its preview handle
with the demo script. Every autosave calls `update` on the handle, so the
preview is never behind the controls. It is `inert`: nothing in it can be
pressed, and a line under it says "This is how it looks to a visitor."

### Step 1 — Make it yours

Rows in one `SettingsGroup`:

- **Show on** — independent **Mobile**, **Tablet** and **Desktop** checkboxes.
  All start checked. Clearing all three hides the installed chat everywhere;
  the design preview stays visible. The website's viewport width decides
  the group, including after a resize or rotation
  ([widget behaviour](widget.md#what-it-looks-like)).

- **Colour** — `ColourField`. "Used for the bubble, the send button and
  the visitor's messages."
- **Icon** — six marks in a `radiogroup` (each drawn as the widget draws
  it) and, after "or an emoji", an emoji button (`EmojiField`); the chosen
  one is ringed.
- **Corner** — `TabBar` Bottom right · Bottom left.
- **Shape** — `TabBar` Circle · Rounded · With text. Choosing With text
  shows **Button text** (`Chat with us`) under it.
- **Size** — `TabBar` Small · Medium · Large.
- **Panel heading** — the heading at the top of the chat panel.
- **Welcome message** — a textarea, "The first thing a visitor reads," with
  **Team AI translation** opening the team's translation settings. The authored
  text stays here. Existing widgets without explicit localization settings
  retain that cached translation; Languages and translations takes ownership
  once configured.
- **More options** (`Disclosure`): **Appearance** Auto · Light · Dark;
  **Distance from the corner** (8–64 px);
  **"Powered by Nessie"** switch.

### Step 2 — Before they write

- **Name** — `TabBar` Don't ask · Optional · Required.
- **Email** — the same. Beneath, when not off: "A visitor who gives an
  email becomes a person in Records, with the conversation on their
  timeline."
- **Agreement** — a `Switch`, "Ask visitors to agree to your terms". On:
  **The sentence** (`I agree to the terms and the privacy policy.`) and
  **Link to the terms** (a URL, optional: "Shown as Read them").

### Step 3 — Who answers

- One line: "Messages land in the Clients Inbox. Anyone with access can
  reply there. When an agent answers, the chat tells visitors they're
  talking to an AI assistant and that a person can take over." — the second
  sentence so a manager knows the widget says it whatever the welcome says.
  Then the channel's existing **Who can answer** section
  (people and roles) and **Agents** section (add an agent with a role),
  reused as they are. Under an agent that drafts or replies, the Agents
  section has **Instructions for <agent> on this channel**, a box that saves
  as it is typed (at most 4,000 characters), which the agent reads with
  every visitor message it is woken for. The same box is on every Clients
  channel's Agents section.
- While the channel has no agent in Drafts or Replies automatically, a
  row offers Nessie's Support agent with its picture: "**Support** —
  Nessie's built-in support agent. Answers from the folders below and
  hands over to your team when it isn't sure." and the button **Let
  Support answer automatically**, which adds it in the `auto` role
  through the existing writer.
- **Answers from these folders** — the chosen folders as chips with a ×
  each, and **Add folder**, a select of the team's folders the manager
  can read that are shared with the whole team or organisation and are not
  restricted. Choosing one is what lets the channel's agent read it for a
  visitor, and only there. Under it, always: "The agent answers only from
  these folders and hands the chat to your team when the answer isn't
  there. Nothing else it can do elsewhere reaches a visitor." and "Only
  folders your whole team can read can be listed here." With no folders:
  "No folders yet, so the agent hands every chat to your team."

### Step 4 — Keep it safe

- **Allowed websites** — chips of hostnames with × each, an input with
  **Add** (Enter adds too), "Use `*.example.com` for every subdomain."
  A refused origin draws a warning line: "A page on **shop.acme.com**
  tried to load the chat 5 minutes ago and was refused. Add it here if
  it's yours." with **Add shop.acme.com** beside it.
- **Tell managers at this many replies a day** — a number field with "12
  sent today" beside it; the sentence "On a day the agent sends this many
  automatic replies, the channel's managers are told once. The agent keeps
  answering."
- **Pause automatic replies** — a `Switch`; "People keep answering."
- **Built-in limits** (`Disclosure`): the fixed limits as one short list.

### Step 5 — Put it on your website

- **Show on your website** — a `Switch`, on by default, stored as
  `limits.hiddenOnWebsites`. Off takes the bubble off every website within
  minutes (see [api.md → Public routes](api.md#public-routes-no-session-the-origin-check-on-every-one));
  the description says so, conversations stay in the Inbox, and the status
  pill reads **Turned off · not shown on any website (step 5)** ahead of
  every other state.
- The snippet in a code block with **Copy code**:
  ```html
  <script src="https://api.nessie.works/api/widget/v1/chat.js" data-key="wc_…" async></script>
  ```
  and the one sentence: "Paste it before `</body>` on every page that
  should show the bubble."
- **Using an AI assistant to edit your site?** — **Copy instructions for
  an AI assistant**: copies a short brief that contains the snippet,
  where it goes, the allowed-domain rule, the CSP note and how to check
  it worked. The text is `installPrompt` in the catalog, so it is
  translated with everything else.
- Status: "Not on any site yet. Once the page loads, this says where."
  or "Live on nessie.works · last seen 2 minutes ago."
- **If your site has a Content-Security-Policy** (`Disclosure`): the two
  directives to allow (`script-src` and `connect-src` for the API origin).
  `style-src` is not needed: the widget adopts its stylesheet rather than
  adding a `<style>` element, proved under `style-src 'self'`
  ([api.md → Threats](api.md#threats)).
- **Key** (`Disclosure`, "Advanced"): the key, and **Get a new key**,
  which asks first ("Pages with the old snippet stop showing the chat
  until you update them.") and then rotates it.

### Removing

At the end, **Remove website chat** with a confirm: "The bubble disappears
from your website. Conversations already in the Inbox stay." It calls the
delete route; a removed channel's page shows its name, "Removed", and the
Inbox link.

## Words the rail explains

Bubble, Panel, Key, Allowed websites, Responder, Folders, Hand over,
Automatic replies. The rail also says what the section is for (one
paragraph) and who decides what (administrators add; managers design and
decide who answers; responders answer).

## States drawn by the fixture

`admin/e2e/website-chat/` drives the real routed admin against the Clients
fixture with the website chat routes answered from one scenario at a time
(`fixtures.mjs`: `first`, `live`, `refused`, `paused`, `nofolders`,
`removed`). `run.mjs` walks, at 1280 and 390 px: the Channels list with the
web channel, the Add channel card and its form through to the created page,
the first-time page with a colour change, a restyle, Support added in one
press and a website added and one refused, the live page with each preview
state, every fold open and the help rail, the refused origin and its one-press
remedy, automatic replies paused, no folders, the removed page, and on the
phone the preview sheet and the help drawer — asserting each screen rendered
without an error and the bodies the admin patched. Pictures go to
`e2e/screenshots/website-chat/` as `<viewport>-<screen>-<state>.png`.

The help rail starts closed on this page (a deliberate exception to the
rail's wide-screen default): the preview is this page's explanation, and at
1280 px the rail and the preview cannot both have the width. The person's
choice is remembered per page as everywhere.

## Languages and translations

The disclosure between **Make it yours** and **Before they write** owns all
visitor-facing translations. Choose **In Nessie**, pick a language and enter
content translations; **Buttons, labels and messages** expands the remaining
slots. The language being edited also drives the real widget preview. Add a
BCP 47 language tag for another locale, and select a fallback language.

**On my website** uses the same fields for existing translation keys, with a
copyable i18next adapter under **Connect your website’s translator**. The host
owns catalogue loading and tells the widget when its language changes. Missing
website keys use saved Nessie text. Settings autosave with the widget revision.
The fixed language control moved from More options into this disclosure.
