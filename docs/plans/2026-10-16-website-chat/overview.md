# Website chat — a speech bubble on the team's own website

Status: built, 17 October 2026. The admin page, the widget, its place on the
Nessie landing page, the shared contract and the server side — the `web`
channel, the admin and public routes, intake, replies, the public-run
boundary, the Support template and the CRM capture — are built to this plan.
Revised 19 October 2026: the AI disclosure (decision 9), the CRM capture
saying when it stops (decision 7), the agreement's words kept with it, the
stylesheet a strict Content-Security-Policy allows, and what the domain list
does and does not lock (decision 4; [api.md → Threats](api.md#threats)).
What is left is under "Not built" and "Going live on nessie.works".

Ondrej asked for: a configurable chat bubble (colours, mark, shape,
corner), optionally asking for a name, an email and agreement to terms
before a visitor writes; an email given becomes a person in the CRM; the
output is "a little bit of JavaScript"; allowed domains so a key cannot
be pasted anywhere; answered by a person from the Inbox or by an agent;
security boundaries for a live model (how many answers a minute); a
built-in, shared **Support** agent with clear boundaries; the Nessie
landing page as the first test; screenshots of everything; an install
step that works for a person and for an AI assistant editing the site.

## Table of Contents

| File | Concern |
|---|---|
| [overview.md](overview.md) | What this is, the decisions, who sees what, what is built, and going live on nessie.works |
| [admin.md](admin.md) | The Add channel card and the widget's page: every step, control, word and state |
| [widget.md](widget.md) | The embeddable widget: its API, look, states, accessibility, words and the wire it speaks |
| [api.md](api.md) | The server side: data, admin and public routes, intake, replies, the public-run boundary and the CRM capture |
| [support-agent.md](support-agent.md) | The built-in Support agent template, its boundaries and its instructions |

## The shape in one paragraph

A website chat is one more **Clients channel** (`CommsEndpoint.provider =
'web'`), beside a shared mailbox, a Facebook Page or an SMS number. Its
conversations land in the Clients Inbox like every other channel's, people
answer them there with the same reader and composer, and an agent added to
the channel answers them with the same three roles every channel has
(Helps when asked, Drafts for approval, Replies automatically). What is
new is the channel's own page — where the bubble is designed, where the
visitor's first screen is decided, which document folders an agent may
answer from, where the script may load, and the one snippet to paste —
and the public widget the snippet loads. A visitor who gives an email is
written to the team's CRM through the customer facade that already backs
Records, so the Inbox names them and the CRM knows how they arrived.

## Decisions

1. **A widget is a channel, not a product of its own.** Everything after
   the first message is the Inbox: assignment, notes, resolve, saved
   replies, translation, the activity room, the agent roles, the take-over
   and hand-back, the per-conversation reply caps. Nothing is forked.
2. **Instead of evaluating what an agent could leak, the channel decides
   what a public run may touch.** A run woken by a visitor holds only the
   Clients reply tools and reads only the document folders listed on the
   widget's page (**Answers from these folders**). The agent's wider
   access — its other folders, its mailbox, a browser, a computer, the
   CRM — never enters a public run. That is a structural rule the server
   enforces at run setup, so there is nothing to score and nothing a
   prompt can talk its way around. The page says it in one sentence and
   lists the folders; an agent with no folders can only hand over.
3. **The built-in Support agent is a team agent made from a template**
   ([support-agent.md](support-agent.md)) — one press on the widget's page
   makes it in the widget's team, with instructions that answer from the
   channel's folders, say plainly when they do not know, and hand the
   conversation to the team. A global agent would need team checks every
   other channel relies on to be widened; a template needs none. A team may
   add any shared agent instead; the same channel boundaries apply.
4. **The key is public; the domain list locks browsers, and the limits
   bound everything else.** The snippet carries `wc_…`; it is not a secret
   and appears in page source. The API answers a key only for a request
   whose `Origin` hostname matches **Allowed domains** by label
   (`*.example.com` for subdomains), on every call, never by suffix. An
   empty list loads nowhere, so a freshly created widget cannot be live by
   accident. A refused origin is remembered and shown on the page, because
   the common failure is a typo. That stops another website's pages from
   showing the bubble: a browser sets `Origin` itself and a page's script
   cannot change it. It does not stop a script or a server that calls the
   API directly, because a caller outside a browser can send any `Origin` it
   likes. What bounds those is the same as what bounds a browser: the fixed
   per-address and per-conversation limits, the widget's automatic replies
   per day, and the public-run boundary ([api.md → Threats](api.md#threats)).
5. **Live-model boundaries are settings where a person needs them and
   constants where they do not.** Per widget: automatic replies per day
   (a budget, with today's count beside it) and a pause switch. Fixed on
   the server and named on the page: 10 visitor messages a minute in a
   conversation and 30 from one address, 2000 characters a message, 20 new
   conversations an hour from one address, 3 open conversations per
   visitor, and the Clients caps every channel has (8 automatic replies an
   hour and 30 a day per conversation).
6. **One widget code, three places.** The widget is a vanilla TypeScript
   package (`@nessie/website-chat`) with no framework dependency: the
   admin page's live preview mounts it, the Nessie landing page mounts
   it, and the standalone `chat.js` a customer's site loads is the same
   code behind a loader. A preview is the live thing, scaled, never a
   picture of one.
7. **The visitor becomes a CRM person through the facade, as a named
   person.** Every DeepCRM call acts for one person and an intake has
   none, so the widget records its creator as its CRM identity and the
   page says so. On a first message with an email, a worker job finds or
   creates the person as that identity (`source: inbound`, which
   DeepCRM's `standard_crm` person already has), links the contact, logs
   an inbound `message` activity and, when terms were accepted, a note
   with the terms URL, the time and, quoted, the sentence beside the tick
   box. A first-class consent object in DeepCRM
   (purpose, text version, evidence) is the right long-term home for the
   agreement and is listed under "Not built". When the CRM identity can no
   longer act for the team (they left it, or UnlikeOtherAI refuses to let
   them act), the capture stops and says so: the widget records why and
   since when, its page shows the problem with **Add visitors as me**, its
   owner and admin managers are told once (from the next release; see "Not
   built"), and only that press — never a sign-in — clears it
   ([capability health alerts](../../standards/capability-health-alerts.md)).
8. **No empty conversations.** The visitor's first message starts the
   conversation; the pre-chat form, when there is one, submits with it.
9. **A visitor is always told when an AI answers.** Whenever an agent is
   answering, the panel says under its header that the visitor is chatting
   with an AI assistant and that a person from the team can take over
   (`aiDisclosure`, in the widget's own words in every language). No team
   setting changes or hides it: the welcome is the team's to rewrite and
   "Powered by Nessie" is branding a team may switch off, so neither can be
   what discloses it. A person taking the conversation over ends it.

## Who sees what

| Person | Where | What |
| --- | --- | --- |
| Organisation owner or admin | Admin › Clients › Channels › Add channel › **Website chat** | Creates the widget (name, first domain), lands on its page |
| Channel manager | the widget's page (`/comms/accounts/:id`, a `web` endpoint) | Designs the bubble with a live preview, sets the visitor's first screen, adds people and an agent, picks the folders, sets domains and limits, copies the snippet or the AI instructions, sees where it is live; told when visitors stop reaching Records, and takes the CRM identity over there |
| Responder | Clients › Inbox | A web conversation like any other, named by the visitor's name, else "Website visitor"; the page they wrote from in Customer details |
| Everyone on the team | Clients › Dashboard, the setup guide, the menu's Accounts | Once Nessie has seen the code load on an allowed website, the channel counts as a Clients channel: the guide's step 1 is done and the menu lists it with the speech-bubble mark. Until then the guide's step 1 names it as waiting for its code, with Finish setting up |
| A visitor | the team's website | The bubble, the panel, their conversation, resumed on reload in the same browser |

## Built here

- `packages/schemas/src/website-chat.ts` — the contract: appearance,
  intake, limits, answer sources, the admin's widget record and patch,
  the public config, the visitor wire.
- `CommsEndpointProvider` gains `web`; the admin's provider mark, provider
  names and customer naming know it.
- `packages/website-chat/` — the widget: bubble, panel, pre-chat form,
  conversation, composer, states, seven languages, demo transport, API
  transport (long-poll), loader (`dist/chat.js`). [widget.md](widget.md).
- Admin: the **Website chat** card in Add channel; the widget's page with
  its five steps and the scaled live preview; the help rail; the facade
  (`admin/src/facades/comms/website-chat.ts`); the `websiteChat` catalog in
  seven locales; the browser fixture `admin/e2e/website-chat/`. A web channel
  joins the Clients menu and the setup guide's first step only once its code
  has loaded on an allowed website. [admin.md](admin.md).
- Server: the widget, visitor and event tables; the admin routes, the
  Support route, the CRM identity take-over and the public routes under
  `/api/widget/v1/`; intake into the Clients store and the agent wake;
  `sendCommsWebReply` for a person's and an agent's reply; the public-run
  boundary in the worker; the CRM capture as the widget's CRM identity, the
  problem it records on the widget when that person can no longer act, and
  every reader of that problem's `crm_identity_lost` alert.
  The API also accepts a start naming the sentence the widget showed
  (`consentText`, `409 CONSENT_CHANGED`) and the widget asks again on it.
  [api.md](api.md), [support-agent.md](support-agent.md).
- Landing page (`web/`): the widget mounted on nessie.works in the bottom
  right, in demo mode for the pictures (`?chat=demo`) and in live mode once
  `VITE_NESSIE_CHAT_KEY` is set.

## Not built

- A team's own picture as the bubble's mark (the third choice in the same
  row, through `POST /api/uploads`).
- Typing: the contract carries the event and nothing emits it yet.
- An email transcript to the visitor on resolve, and office hours.
- A first-class consent object in DeepCRM; the agreement is a note today.
- **The bell alert when the CRM identity stops — turned on in the following
  release.** This release records the problem on the widget and shows it on
  the page and in its status pill, and ships every reader of the alert: the
  `comms.attention.alert` payload, the worker's cause and push title,
  `visibleUserAlertWhere`, the bell summary and `AlertRow`. Nothing queues
  the job yet, because two builds overlap on one database, and the previous
  build's worker refuses the reason while its bell cannot show it
  ([readers ship before writers](../../standards/horizontal-scaling/overview.md)).
  The following release queues it when the problem is recorded, and from a
  capture that finds one already standing, so a problem recorded in this
  release is told once too ([api.md → When the CRM identity
  stops](api.md#when-the-crm-identity-stops)).
- **The widget naming the sentence it showed — turned on in the following
  release.** The API accepts `consentText` and answers a stale one with
  `409 CONSENT_CHANGED`, and the widget asks again on that answer, but the
  widget does not send the sentence yet: the previous API build's strict
  start schema refuses it, and it can still answer during a deploy's swap
  and after a rollback, while browsers hold the hour-cached loader. Until
  then an agreement is recorded with the live sentence ([api.md →
  Starting](api.md#public-routes)).

## Going live on nessie.works

Nessie's own website chat is the first one, and its conversations belong to
the UnlikeOtherAI team. The widget is made through the product, never written
into the production database by hand, and the landing page carries its key
as a build value because the web image is static.

1. Sign in to app.nessie.works and switch to the UnlikeOtherAI team.
2. Admin › Clients › Channels › Add channel › **Website chat**: name
   `nessie.works`, website `nessie.works`, Create.
3. Make it yours as the landing page draws it: colour `#0b172a`, With text,
   button text "Ask us anything", panel heading "Nessie support".
4. Before they write: Email required, Name optional, agreement on with the
   link `https://nessie.works/terms`.
5. Who answers: **Let Support answer automatically**, then add the folders
   Support may answer from (public product documentation only).
6. Keep it safe: allowed websites `nessie.works` and `www.nessie.works`.
7. Copy the key (Put it on your website › Advanced › Key) and commit it as
   `VITE_NESSIE_CHAT_KEY=<key>` in `web/.env.production`; Vite reads that file
   for the production build, so no workflow or Dockerfile carries it. The key
   is public: it is in the page source of every site that embeds a widget.
8. When that commit is deployed, nessie.works shows the bubble, the widget's
   page says **Live on nessie.works**, and the channel joins the Clients menu
   under Inbox › Accounts.

## Verification built here

- `pnpm --filter @nessie/schemas test` — the contract's own tests
  (`src/__tests__/website-chat.test.ts`).
- `pnpm --filter @nessie/website-chat test` — state, transport, the poller,
  the language table (every key in every language), the loader's guards,
  who the panel says is answering (the AI disclosure's cases), and what the
  browser remembers of an agreement.
- `pnpm --filter @nessie/website-chat check:csp` (local, headless Chromium)
  — the built `chat.js` on a page whose Content-Security-Policy is
  `style-src 'self'` with no `'unsafe-inline'`: no violation, and the bubble
  and panel drawn by the widget's own stylesheet.
- `pnpm --filter @nessie/admin test:e2e:website-chat` — the admin fixture at
  1280 and 390 px. Pictures in `e2e/screenshots/website-chat/`.
- `node web/e2e/website-chat.mjs` — the landing page with the bubble closed,
  opening, the pre-chat form, a conversation and a hand-over, at 1280 and
  390 px. Pictures in `e2e/screenshots/website-chat-landing/`.
- On a migrated database with `DATABASE_URL` and `TZ=UTC`:
  `test:website-chat-admin` and `test:website-chat-public` on `@nessie/api`,
  `test:website-chat-crm` and `test:website-chat-agent` on `@nessie/worker`
  ([focused gates](../../testing/focused-gates.md)).
- Translations: `pnpm lint:translations`.
