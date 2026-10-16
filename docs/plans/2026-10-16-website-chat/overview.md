# Website chat — a speech bubble on the team's own website

Status: design and interface, 16 October 2026. The admin page, the widget
itself, its place on the Nessie landing page and the shared contract are
built in this change (the "Built here" column below). The server side —
the channel, the public API, the agent wake and the built-in Support
agent — is specified here for the next implementer and is **not built**;
every surface built here reads the contract in
`packages/schemas/src/website-chat.ts` and waits for it.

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
4. **The key is public and the domain list is the lock.** The snippet
   carries `wc_…`; it is not a secret and appears in page source. The API
   answers a key only for a page whose origin's hostname matches **Allowed
   domains** by label (`*.example.com` for subdomains), on every call,
   never by suffix. An empty list loads nowhere, so a freshly created
   widget cannot be live by accident. A refused origin is remembered and
   shown on the page, because the common failure is a typo.
5. **Live-model boundaries are settings where a person needs them and
   constants where they do not.** Per widget: automatic replies per day
   (a budget, with today's count beside it) and a pause switch. Fixed on
   the server and named on the page: 10 visitor messages a minute, 2000
   characters a message, 20 new conversations an hour from one address,
   3 open conversations per visitor, and the Clients caps every channel
   has (8 automatic replies an hour and 30 a day per conversation).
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
   with the terms URL and time. A first-class consent object in DeepCRM
   (purpose, text version, evidence) is the right long-term home for the
   agreement and is listed under "Not built".
8. **No empty conversations.** The visitor's first message starts the
   conversation; the pre-chat form, when there is one, submits with it.

## Who sees what

| Person | Where | What |
| --- | --- | --- |
| Organisation owner or admin | Admin › Clients › Channels › Add channel › **Website chat** | Creates the widget (name, first domain), lands on its page |
| Channel manager | the widget's page (`/comms/accounts/:id`, a `web` endpoint) | Designs the bubble with a live preview, sets the visitor's first screen, adds people and an agent, picks the folders, sets domains and limits, copies the snippet or the AI instructions, sees where it is live |
| Responder | Clients › Inbox | A web conversation like any other, named by the visitor's name, else "Website visitor"; the page they wrote from in Customer details |
| Everyone on the team | Clients › Dashboard, the setup guide, the menu's Accounts | Once Nessie has seen the code load on an allowed website, the channel counts as a Clients channel: the guide's step 1 is done and the menu lists it with the speech-bubble mark. Until then the guide's step 1 names it as waiting for its code, with Finish setting up |
| A visitor | the team's website | The bubble, the panel, their conversation, resumed on reload in the same browser |

## Built here

- `packages/schemas/src/website-chat.ts` — the contract: appearance,
  intake, limits, answer sources, the admin's widget record and patch,
  the public config, the visitor wire.
- `CommsEndpointProviderSchema` gains `web`; the admin's provider mark,
  provider names and customer naming know it.
- `packages/website-chat/` — the widget: bubble, panel, pre-chat form,
  conversation, composer, states, seven languages, demo transport, API
  transport (long-poll), loader (`dist/chat.js`). [widget.md](widget.md).
- Admin: the **Website chat** card in Add channel; the widget's page with
  its five steps and the scaled live preview; the help rail; the facade
  (`admin/src/facades/comms/website-chat.ts`) over the routes below;
  the `websiteChat` catalog in seven locales; the browser fixture
  `admin/e2e/website-chat/` (`test:e2e:website-chat`) with every state at
  1280 and 390 px. [admin.md](admin.md).
- Landing page (`web/`): the widget mounted on nessie.works in the bottom
  right, in demo mode for the pictures (`?chat=demo`) and in live mode
  once the server side exists (`VITE_NESSIE_CHAT_KEY`).

## Not built — the server side, for the next implementer

Read [api.md](api.md) for the routes and rules and
[support-agent.md](support-agent.md) for the blueprint. In one list:

1. Prisma: `CommsEndpointProvider` gains `web`; a `CommsWebsiteChatWidget`
   row (1:1 with the endpoint: key, appearance, intake, limits, answer
   sources, seen/refused, revision) and `CommsWebsiteChatVisitor`
   (visitor id, token hash, name, email, consent, conversation).
2. Admin routes: create, read, patch (revision-guarded), rotate key,
   delete; folder candidates from the existing spaces list.
3. Public routes under `/api/widget/v1/:key/…` with the origin check,
   the fixed limits, the visitor token, long-poll events, and
   `GET /api/widget/v1/chat.js` serving the built loader with a long cache.
4. Intake: the message into the Clients store as an inbound `web` stream
   message (contact identity `web:<visitorId>`, email identity when
   given), the CRM write through the facade, `onEligibleInbound` and the
   agent wake exactly as a Meta message does.
5. The public-run boundary at run setup: Clients tools and reads of the
   listed folders only; the per-widget daily budget and pause counted in
   `claimCommsReply` beside the per-conversation caps.
6. `support` global agent blueprint, `customerFacing: true`, eligible in
   `setCommsEndpointAgentAccess` and listed first among candidates.
7. Outbound: a person's or agent's reply becomes an event the widget
   hears; typing from the reader's existing typing route; resolve as a
   `state` event.
8. Follow-ups: a team's own picture as the bubble's mark (the third
   choice in the same row, through `POST /api/uploads`); email transcript
   to the visitor on resolve; office hours; a DeepCRM consent object.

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
  (`src/__tests__/website-chat.test.ts`): defaults, the domain pattern,
  the colour spelling, a patch that names nothing else.
- `pnpm --filter @nessie/website-chat test` — state, transport, the
  language table (every key in every language), the loader's guards.
- `pnpm --filter @nessie/admin test:e2e:website-chat` — the fixture at
  1280 and 390 px: Add channel with the new card, the widget page in its
  first-time and returning states, each preview state, a refused origin,
  automatic replies paused, an agent with no folders, the help rail open
  and closed, the phone preview sheet. Pictures in
  `e2e/screenshots/website-chat/`.
- `node web/e2e/website-chat.mjs` — the landing page with the bubble
  closed, opening, the pre-chat form, a conversation and a hand-over, at
  1280 and 390 px. Pictures in `e2e/screenshots/website-chat-landing/`.
- Translations: `pnpm lint:translations`.
