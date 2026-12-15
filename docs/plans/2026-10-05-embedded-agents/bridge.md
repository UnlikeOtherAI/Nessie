# The Bridge — a system that has no API

Part of [Nessie Embedded](overview.md). "Imagine a widget that's going to
live as a sidebar on an existing page. The sidebar, using JavaScript, is
going to be able to navigate through the website, learn how to use it, and
communicate with the clients." This chapter designs the script, its two
halves, the protocol between them, and what the agent may do to a page.
Learning is the next chapter, [site-learning.md](site-learning.md).

## What exists

- **A closed browser grammar.** Agents drive a cloud browser and an
  executor's browser with the same verbs: observe returns an
  accessibility-shaped list of nodes with ids; act is one of `navigate`,
  `click`, `type`, `press`, `scroll`
  (`ExecutorBrowserActArgumentsSchema`, `executor/packages/protocol/src/executor.ts`).
  The model never supplies a selector, a coordinate or a script. The plan
  that introduced it says: one browser vocabulary, N transports.
- **A grant and gate model for it.** One explicit grant per transport;
  writes gated in code; page content framed as untrusted; reads stamped for
  disclosure; a person's control lease that refuses the agent while they
  hold it.
- **No in-page code of any kind.** No content script, page SDK or widget.
  The admin and the API both refuse framing (`X-Frame-Options: DENY`,
  `frame-ancestors 'none'`), and CORS admits only Nessie's own origins.

In sibling repositories, as reference implementations:

- **An in-page navigator that works.** HugoPOS's admin has a browser-side
  executor (`VoicePOS/Admin/src/hugo/navigator.js`, `commands.js`,
  `pulse.js`) driven by a server-side model over a WebSocket: commands with
  ids, acknowledgements, a closed error list, a destructive-action guard
  checked on both sides, thirty commands a minute, a visible ring where it
  clicks, and a root it will not act outside. It depends on attributes its
  own developers put on every control, which a partner's product will not
  have.
- **An embeddable widget.** `VoicePOS/Widget/src/embed.ts`: a script tag
  with data attributes, a floating launcher, a closed shadow root, a global
  object with `open`, `close`, `mount`, a short-lived widget token.
- **Page-side techniques.** Kelpie's injected snippets — a unique-selector
  builder, a hit-tested click that fails when something covers the element,
  a form fill that works with React's value tracking — and AppReveal's
  token-efficient DOM summaries (`interactiveJS`, `formsJS`). Both live as
  strings inside native apps and use only standard DOM APIs.

## Three parts

```
 host page — partner's origin                         Nessie's origin
┌───────────────────────────────────────────┐   ┌────────────────────────┐
│ loader (bridge.js, ~2 kB)                 │   │ sidebar frame          │
│   reads data-key, creates the frame,      │   │  embed.nessie.works    │
│   imports the page agent                  │   │                        │
│                                           │   │  holds the session     │
│ page agent                                │   │  renders the sidebar   │
│   observes the DOM, acts on it            │   │  talks to the API      │
│   draws the ring and the "working" bar    │◄─►│  relays page commands  │
│   holds no credential                     │   │  and results           │
│   never calls Nessie                      │   │                        │
└───────────────────────────────────────────┘   └───────────┬────────────┘
        MessageChannel, after an origin-checked handshake    │ bearer
                                                             ▼
                                                        Nessie API
```

**Why three and not one.** The agent must touch the page, so something must
run in the page. The session must not be readable by the page, because any
other script there — an analytics tag, an injected advert, a cross-site
scripting bug in the partner's product — could take it. So the member signs
in inside a frame on Nessie's origin, which the page cannot read, and the
DOM access lives in the page, which the frame cannot reach. No token, code
or key ever crosses between them. Each half has exactly the power its job
needs (D16).

What the page can still do is lie: it can feed the page agent false
observations or ignore a command. That is inherent — it is the partner's
page — and it is why observations are untrusted data and every decision is
made in the frame or on the server.

## Installing it

```html
<script async src="https://embed.nessie.works/v1/bridge.js"
        data-key="npk1_live_8f2c…"></script>
<script>
  window.Nessie = window.Nessie || { q: [] };
  Nessie.q.push(['init', { merchant: 'm_10422', locale: 'en-GB',
                           appVersion: '2026.10.1' }]);
</script>
```

That is the whole of tier 0. There is no backend endpoint to write: the
member signs in to their own Nessie account inside the sidebar.

| Call | Does |
|---|---|
| `init({ merchant, locale?, appVersion?, launcher?, root? })` | Starts the Bridge. `merchant` is the partner's own id for the business on screen — a hint for which account to open, not a claim |
| `open({ hire?, listing?, task?, context? })`, `close()` | Opens the sidebar, optionally on an employee, the hire screen or a task, with context such as `{ order: '1042' }` |
| `on(event, handler)` | `ready`, `open`, `close`, `signed_in`, `link`, `hire`, `working`, `idle`, `waiting`, `attention` |
| `page({ route?, title? })` | For single-page applications that want to name a route explicitly |
| `shutdown()` | Removes everything; for the partner's own sign-out |

`on('link', …)` gives the page a one-time link id when an owner asks to link
and the partner has not declared them; the partner's page passes it to its
own backend to confirm ([partner-api.md](partner-api.md) → "Declaring and
linking a merchant"). It is the only value the Bridge ever hands the page,
and it is not a credential.

The script tag belongs on every page of the product, because a full
navigation destroys the page agent and the next page must start one.

## The handshake

1. The loader creates the frame at
   `https://embed.nessie.works/v1/frame?key=npk1_…`.
2. The frame document is served with `frame-ancestors` set to exactly the
   origins that partner registered — the one deliberate exception to
   Nessie's refusal to be framed, on a route of its own, on an origin that
   serves nothing else. The admin and the rest of the API keep `DENY`.
3. The page agent posts a hello to the frame carrying one end of a
   `MessageChannel`. The frame checks the message's origin against the
   partner's registered origins and answers on the port. Everything after
   that travels on the port — never as a broadcast `postMessage`.
4. The frame looks for the member's session. If there is none it shows who
   it is and offers sign-in, which opens UOA's own sign-in in a top-level
   window. The session it gets is held in the frame, in storage partitioned
   to the partner's site, and is bound to the embedding origin.

Nothing in the handshake gives the page anything. What crosses the port
from frame to page is page commands; what crosses from page to frame is
observations, results and the merchant hint.

A frame on another company's site is a third-party context, and browsers
partition or block its cookies. The session slot the embed surface uses is
partitioned to the embedding site on purpose
([tenancy-and-identity.md](tenancy-and-identity.md) → "Signing in inside the
frame"); a design that needed an unpartitioned third-party cookie would
work in some browsers.

## The sidebar frame

The frame is a small application on its own origin, built from the chat
package extracted from the admin
([product-and-journeys.md](product-and-journeys.md) → "The sidebar's
rules"). It calls the allowlisted routes with the embedded session, opens
the thread and user event streams with `fetch` and a bearer — the way the
admin already does — and its origin is one more exact entry in the API's
CORS allowlist. No partner origin is ever added to CORS.

Because it is a real frame, it cannot overlap the page arbitrarily: the
loader sizes and positions it (a docked column 320–480 px wide, or a bottom
sheet on a phone) and, when docked, offers the page a class on `<html>` so
the partner can make room instead of being covered.

## The page transport

### The tools

| Tool | Arguments | Returns |
|---|---|---|
| `page_observe` | `{ scope?: nodeId, cursor? }` | `{ url, route, title, nodes: [{ nodeId, role, name, value, state }], truncated, cursor? }` |
| `page_act` | The existing union: `navigate {url}` · `click {nodeId}` · `type {nodeId, text}` · `press {key}` · `scroll {nodeId?, deltaY}` | `{ ok, error? }` and a fresh `route` |
| `page_fill` | `{ fields: [{ nodeId, text }] }` — at most 20 | One result per field; stops at the first failure |
| `page_extract` | `{ nodeId, kind: 'table' \| 'form' \| 'text' }` | Rows and headers, fields and values, or text — bounded |

All four are `requiresExplicitGrant` under one key, `page_observe`, in the
`browser` category: one switch, like the one Browser switch on the Access
tab, and a different key from the cloud and executor browsers, which are
different transports with different reach (D17).

**They are admitted only where their person is.** A page tool is offered to
a run only when its requester is live, the conversation is that member's
own with the employee, and that member has acknowledged page reading — the
shape of the Agent Designer's identity tools, which are admitted only in
their own home on an interactive turn. A routine, an event, a task and a
work thread never hold them. The reason is disclosure as much as safety: a
page shows what one person may see, and what a person asks for on their own
turn becomes the conversation's
([security-and-compliance.md](security-and-compliance.md) → "Disclosure").

`page_act` takes the same argument schema the other transports take.
`page_observe` adds `scope` and `cursor` because a business product's page
is a table of four hundred rows more often than an article; `page_extract`
exists for the same reason. `page_fill` is several `type` actions in one
call, each validated exactly as a single one is, because a model turn per
field makes an eight-field form a minute of waiting. All three additions
are vocabulary the other transports could adopt, not a page-only dialect.

### How a command travels

```
worker ── tool call ──► API ── realtime ──► frame ── port ──► page agent
worker ◄── result ───── API ◄── POST result ─ frame ◄─ port ── page agent
```

A tool call writes a request row addressed to one member's Bridge — the
member the run acts for, enforced on the row, so a command can never be
served by a colleague's tab. The frame receives it on its stream, relays it
across the port, and posts the result back; the worker's wait is
on the row, not on memory, so any replica can serve either leg — the
horizontal-scaling rule. A request the page does not answer in time returns
a typed result, not an error the model has to interpret:

| Result | Means | The agent's usual next step |
|---|---|---|
| `no_open_page` | This member has no Bridge connected | Park: "open <page> and I'll continue" |
| `page_hidden` | The tab is in the background | Wait briefly, then park |
| `user_active` | The person is typing or clicking | Stop and say so |
| `stale_observation` | The node id is from before a change | Observe again |
| `element_hidden`, `element_disabled` | Covered or disabled | Observe; scroll; reconsider |
| `outside_root`, `redacted` | Not something it may touch or read | Reconsider |
| `origin_ceiling` | The navigation would leave the registered origins | Refuse |
| `rate_limited` | More than thirty commands in a minute | Slow down |
| `navigation_pending` | The page is unloading | Wait for the next hello |

### Observing

The page agent walks the DOM inside its root and returns what an assistive
technology would be told, not the markup:

- **Role** — the explicit `role`, or the implicit one for the element.
- **Name** — `aria-labelledby`, `aria-label`, an associated `<label>`,
  `alt`, `title`, then visible text; capped at 256 bytes, the cap the other
  transports use.
- **Value and state** — for inputs, the current value; disabled, checked,
  expanded, selected.
- **Only what is perceivable** — elements with layout that are not hidden,
  with what is in the viewport first.

At most 200 nodes return per call, with `truncated` and a `cursor` when
there is more. A node id is a handle the page agent maps to an element for
the life of that observation; it means nothing after the page changes, and
the model is told so.

There are no screenshots. A script in a page cannot take a faithful one, and
the libraries that approximate it re-render the document and get business
tables wrong. The agent works from structure; the person watching sees the
real page.

### Acting

- **Click** scrolls the element into view, hit-tests its centre, and
  dispatches the pointer and mouse sequence there. If something else is at
  that point, it fails with `element_hidden` and never clicks through.
- **Type** sets the value through the element's native setter and dispatches
  input and change events, so frameworks that track values see the change;
  content-editable regions get input events.
- **Press** sends one key from the closed list the other transports accept.
- **Navigate** takes a URL inside the registered origins; where a link to
  it exists the agent is expected to click the link, as a person would.
- **Scroll** moves a region or the page.

Every action draws a ring on its target for a moment and is counted against
the rate limit. While a run holds the page, a bar across the top of the
sidebar says so and offers Stop.

### What it will not touch

| Never | How |
|---|---|
| Passwords, card numbers, one-time codes | Inputs of type `password`, and fields whose autocomplete is a credit-card or one-time-code token, are omitted from observations and refused by `type` |
| Anything the partner fences off | `data-nessie="off"` on an element excludes its subtree from observation and action; `data-nessie="redact"` keeps the control and withholds its value |
| Its own interface | The loader's elements live in a closed shadow root outside the page agent's root |
| Other origins | Cross-origin frames are opaque to a script; payment frames stay untouched by construction |
| A CAPTCHA | It reports that one is present and stops |
| Anything while the person is using the page | A key or pointer event from the person pauses the run with `user_active` |

Some things a synthetic event cannot do, and the agent is told so in the
transport's guide rather than left to discover it: open a file picker, open
a pop-up window, write to the clipboard, trigger anything a browser reserves
for a real user gesture, or reach inside a closed shadow root or a canvas.
For those it asks the person to do the one step.

### Asking first

Whether an action needs agreement is decided on the server, never in the
page, from three inputs: the action class recorded for that control in the
site map (`navigate`, `edit`, `submit`, `destructive`), the offer's approval
policy, and the model's own statement of what it is about to do. A submit
under an `ask` policy and every destructive action park the run on an
approval card in the frame. The card shows the page, the control and the
values as fields. An unknown control on an unmapped page is treated as a
submit.

The page shows the filled, unsubmitted form while the card waits. Nothing
the page agent draws can approve anything; the frame is the only place a
decision is made (D19).

### Navigation and resuming

A single-page application changes route without unloading; the page agent
hears the History API and reports the new route. A full navigation unloads
everything: the page agent says `navigation_pending`, the next page's loader
starts a new one, it reconnects to the same frame session — the Bridge
keeps an instance id in session storage — and reports where it is. The run
was parked on a row the whole time; it continues if this is the page it
needs.

A member can have several tabs. Commands go to the tab that member last
used; a second tab's page agent is idle and says so.

### Presence

The page transport works only while its member has the product open, and
only on work that member started. That is its nature, not a defect to
engineer around with a hidden browser acting as that person — Nessie
already refuses an authenticated browser to an unattended run, because "a
schedule quietly acting inside a person's account is a different consent
from 'help me now'".

Work that needs a page and has none parks with `waiting_for_page` and names
the page. The launcher shows how many things wait, the partner hears
`work.waiting_for_page`, and when the member opens that page the sidebar
offers **Continue** — the work resumes on that press, in their
conversation, and not by itself (D21). The unattended transport is a cloud
browser with the merchant's own sign-in, later, under a consent of its own
([site-learning.md](site-learning.md) → "The same map in a cloud browser").

## What a partner can do to make it better

Nothing is required. Each of these raises reliability:

| Attribute or option | Effect |
|---|---|
| `data-nessie-id="expenses.save"` | A stable handle for a control; the site map prefers it over role and name |
| `data-nessie-label="Save this expense"` | A description for a control whose accessible name is poor (an icon button) |
| `data-nessie-action="destructive"` | Marks a control destructive without waiting for the map to learn it |
| `data-nessie="off"` / `"redact"` | Fences a region; withholds a value |
| `appVersion` in `init` | Lets a site map tell which release of the product it was learned on |
| `Nessie.page({ route })` | Names a route where the URL does not |

These are the attributes HugoPOS's navigator requires on every control; here
they are optional, because a product nobody annotated is the case the
Bridge exists for. A product with good accessibility — real roles, real
labels — is already most of the way there.

## What the partner must allow

A partner with a content security policy adds two entries: `script-src
https://embed.nessie.works` and `frame-src https://embed.nessie.works`.
Because the page agent never calls Nessie, no `connect-src` entry is needed.
The script uses no `eval`, creates no inline script and works under Trusted
Types. The loader is small and loads the page agent only when a session
exists; the frame loads when the sidebar is first opened or a run needs the
page.

## Without the sidebar

A partner may prefer its own launcher, its own badge and its own place on
the screen. `launcher: false` hides Nessie's; the partner opens the sidebar
from its own controls with `Nessie.open`, and reads `on('attention')` for a
count.

What a partner cannot do is replace the frame. The conversation, the hire
screen and every decision are drawn by Nessie, on Nessie's origin, because
that is where the member's session is and because the party integrating
must not be the party that can say the customer agreed (D19). The frame can
be presented as a docked column, a sheet or a panel the partner sizes, and
it takes the partner's accent; it is still Nessie's frame, and while a run
holds the page its "working on this page" bar and Stop are visible.

A partner that wants to draw the conversation itself is asking for a
member-delegated integration, which is later work
([partner-api.md](partner-api.md) → "Later: a partner's own interface").

## Other ways to deliver the same transport

| Route | When | Status |
|---|---|---|
| The script tag | The partner controls the product | This plan |
| A browser extension | The system belongs to a third party — a bank's portal, a supplier's ordering site — and nobody can add a script | Later. The repository has an MV3 extension whose connected-browser handler is a stub; the page protocol here is the one it would speak |
| A cloud browser | Nobody is present | Later |
| The executor's browser | The merchant runs Nessie's executor | Not an embedded case |

## In-session operations (later, by agreement)

Many products with "no API" have one: the JSON calls their own pages make.
Discovery can draft operations from a network capture
([api-connections.md](api-connections.md) → "What it reads"), but Nessie's
servers cannot call them — they authenticate with the member's own session.
The page agent could, with a same-origin `fetch`, under that session.

This is recorded as a later option and not designed here, for three reasons
that would each need the partner's written agreement: the endpoints are
undocumented and change without notice; a call made this way bypasses
whatever the page's own interface would have validated; and it ends the
property that the page agent makes no network calls at all. Where a partner
wants it, the better answer is usually the partner accepting signed calls on
those same endpoints.

## Failure, stated

| Situation | What the member sees |
|---|---|
| The member is not signed in to Nessie | The sidebar says what it is and offers sign-in |
| The business is not linked yet | An owner sees the link screen; anyone else sees who can link it |
| The member is not on that business's Nessie team | "Ask <owner> to invite you" |
| The browser blocks the frame's storage | The sidebar explains it must sign in each visit, and still works |
| The partner's origin is not registered | Nothing loads; the Console's Install page shows the refused origin |
| The frame is blocked by the page's policy | The loader reports it to the partner's console and to Install's diagnostics |
| A flow no longer matches the page | The agent says it cannot find the control, stops before any write, and the flow is marked suspect |
| The tab closes mid-task | The run parks; the next open offers to continue |
| The partner is suspended | The sidebar says the service is paused and by whom to contact |

## Size, access, language

- The loader is the only cost on every page view; the budget for it and the
  page agent together is 35 kB compressed.
- The sidebar meets the admin's own standard: keyboard reachable, a focus
  order that enters and leaves the frame predictably, 44 px targets under a
  finger, and a launcher with a real name.
- Strings are translated in every language the admin supports. The agent's
  own replies follow the person's language because the model infers it.

## Verification

A fixture partner page — a small product with tables, forms, a modal, a
single-page route change and a full navigation — is served on its own
origin beside the frame's origin, so the suite crosses a real origin
boundary. It asserts what a screenshot cannot: that nothing credential-shaped
ever crosses the port (a script in the fixture records every message it can
see), that a hello from an
unregistered origin gets no port, that a password field is absent from an
observation, that a covered element is not clicked, that a person's
keystroke pauses a run, that a command addressed to one member is not
served by another member's tab, that a routine is never offered a page
tool, and that an approval rendered in the page by a hostile fixture script
approves nothing. HugoPOS's own admin is the second
target: a real product with several hundred routes.
