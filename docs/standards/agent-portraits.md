# Agent portraits — a team style, free shop stock, billed drawings

Authoritative standard for how agent portraits are drawn, paid for and reused.
`AGENTS.md` carries a one-sentence signpost; **this file is the rule**.

## The style is the team's

- `agentAvatar.style` is a `ScopedSetting` at the **organisation and team**
  levels only ([scoped settings](scoped-settings.md)). There is no person
  level: a team's agents are drawn alike whoever made them. The scoped
  settings route refuses a `user`-scope write and any value that is not an
  `AgentAvatarStyle` (`packages/schemas/src/agent-avatar-style.ts`).
- A style is a house preset — `friendly-professionals`, `photo-professionals`, `woodland-guides`,
  `retro-helpers`, `enchanted-desk`, `little-nessies` — or
  `{ preset: 'custom', custom }` with the team's own words (at most 200
  characters). Nothing chosen resolves to `friendly-professionals`.
- `resolveAgentAvatarStyle` (`@nessie/team-admin`) is the one reader. Every
  face that draws a portrait uses it: agent creation (form and Designer), a
  hire, an install, the avatar dialog's Generate, a team redraw. The Personal
  Assistant serves the whole organisation and follows the organisation level.
- A person may draw **one** portrait in another style (the dialog's one-off
  choice, or `style` on `agent_avatar_generate`). `styleForGeneration`
  ignores it whenever any level locked the style: the lock decides the
  picture, not only what is stored. A one-off style is never remembered.
- Custom words are data. They travel only in the prompt writer's user
  message; the system prompt carries the preset's fixed description and, for
  the Designer, only the preset's name.
- In Appearance, a failed style read offers Retry. It reloads the style without
  writing settings or redrawing anything. The team redraw offer waits for the
  style. Readers and teams under an organisation lock see the current choice
  with its controls disabled.

## The prompt

The conversation picker passes explicit human appearance choices to the
portrait prompt. Each choice replaces the corresponding random variation.
Optional notes travel in the user message as descriptive data.

`agent-avatar-prompt.ts` builds the writer's messages. Each preset fixes the
kind of character and the technique; the agent's role and purpose choose the
character and at most one small prop, understood by the model, never by a
keyword list. Code draws the variety a writer would not: a pose, an accent
colour and, for any style that can draw a person, skin tone, hairstyle, hair
colour, age, clothing colour and one detail. The gender counter-stereotype
rules apply only to styles that can draw a person. Photorealistic Professionals
always carry a large polished metal lightning bolt on the forehead, so a face
that looks real still reads as an AI colleague in a small avatar. Every image request opens
with `IMAGE_PROMPT_PREFIX` ("cute, friendly and approachable") whatever the
writer returned, and asks for a flat background in the agent's palette colour
(`AGENT_AVATAR_BACKGROUND_COLORS`), chosen at random per portrait.

A portrait is OpenAI end to end, on Ledger's OpenAI service route, and never
touches the deployment's chat model:

- The prompt writer is `gpt-6.1-sol` on `/v1/openai/responses` (`PROMPT_MODEL`
  in `agent-avatar-generation.ts`), through the shared Ledger OpenAI
  connector. Nessie's Ledger key grants its OpenAI models on `responses` only;
  `chat/completions` is refused. It used to be the deployment's default chat
  model, so when DeepSeek's account ran dry on 2026-11-17 every portrait
  failed before an image was asked for.
- The image is `gpt-image-2` on `/v1/openai/images/generations`. A configured
  image purpose is ignored, because a purpose route may choose another
  provider.

Nessie's Ledger key must keep both models and both endpoints granted (Ledger
admin → the key → Direct providers → OpenAI). Ledger meters and bills both
calls; neither is written to Nessie's own token ledger.

## Who pays

| Portrait | Paid by |
| --- | --- |
| A new agent, a Generate press, a team redraw that draws | The team whose agent it is, as the person who asked |
| A Custom-style hire | The hiring team |
| A listing's stock, drawn when it is listed | Whoever listed it: the publishing team, or the reviewer's team for an approved public listing |
| A recruit's stock | Nobody per team: it ships in `packages/team-admin/assets/recruit-portraits/<key>/<preset>.webp`, or `portrait.webp` for a family helper |
| A template's stock, drawn when it is published | The publishing superuser's selected team ([agent templates](agent-templates.md#pictures)) |
| The one-off redraw of every agent | The super-admin's own selected team |
| A stock copy into a hire, an install or a redraw | Nobody: it is a copy |
| A portrait confirmed from chat | The selected team, attributed to the person who confirmed |

Both the prompt writer and the image are attributed to the paying
organisation and team (`agent-avatar-prompt`, `agent-avatar-image`). Storage
is accounted to the team that keeps the file (`storeIn`).

## Origin and style on the agent

`Agent.avatarOrigin` is `generated`, `stock` or `uploaded`;
`Agent.avatarStyle` is the style the portrait was drawn in. A confirmed
preview names its style in `PATCH /api/v1/agents/:id/avatar` (`avatarStyle`);
a picture confirmed without one is the person's own upload. A portrait older
than these columns has a null origin and is treated as a possible upload,
except by the one-off redraw.

`Agent.avatarStockDigest` is the `sha256:<hex>` of the shipped picture a
recruit's stock portrait is a copy of. It is read only while the origin is
`stock`, and is null for a listing's or a template's stock and for a copy made
before the column existed.

## Stock portraits

- **Recruits** ship one portrait per house style with their tile colour in
  `RECRUIT_PORTRAITS`. The shelf shows the one a hire in the
  reader's team style would receive (`GET /api/v1/agents/recruits/:key/portrait`).
- **Family helpers** ([Nessie recruits](nessie-recruits.md#audience)) ship
  one portrait each, `portrait.webp`, a copy of
  `admin/public/family/helpers/<key>-512.webp`; the registry test fails when
  the two differ. Every hire copies it whatever the team's style, Custom
  included, so no helper is drawn or billed at hire. It is recorded as drawn in
  `little-nessies`, and a redraw copies the same picture.
- **Listings** keep `AgentListingPortrait` rows (one per listing and preset,
  stored in the publishing organisation). Listing a version enqueues the
  missing presets. The listing picture route serves the stock in the viewer's
  team style when it exists, else the publisher's own picture.
- A hire or install copies the stock for the team's style into the team's own
  storage, free (`avatarOrigin: stock`). With no stock in that style — Custom,
  or a listing still waiting — an install copies the publisher's own picture
  and a recruit hire draws one, billed.
- **A redrawn recruit picture reaches the agents already hired.** The reconcile
  job that follows each deploy's migrations
  (`refreshRecruitStockPortraits`) looks at every recruit agent whose portrait
  is a stock copy, finds the shipped picture a hire would receive today in the
  style the copy was drawn in, and copies it again when its digest is not the
  one recorded. A copy with no recorded digest is replaced once. Drawn and
  uploaded portraits, and a copy of a published template's own picture, are
  left alone. A copy that fails is logged and tried again by the next run.
  Replacing a file under `assets/recruit-portraits/` is therefore all a redraw
  takes.

## Redrawing

`agent_portraits.draw` is one portrait per queue job
(`AgentPortraitDrawJobPayload`: who pays, and one agent or one listing preset),
so a drain loses only the portrait in hand and a retry redraws only that.
Jobs allow two attempts. An agent job writes only over the portrait it read,
so a picture set meanwhile wins.

- `GET|POST /api/v1/agents/agent-portraits/redraw` — an organisation owner or admin in
  the selected team, as for the team's setting. Covers the agents they may
  edit (`canEditAgent`); uploaded pictures and portraits already in the style
  are kept; a shop agent with stock in the style takes a free copy; the rest
  are drawn and billed to the team.
  The summary returns integer counts. Only `free + billed` go on the redraw
  button. Without a selected team the client reads just the organisation
  style and skips the redraw request.
- `GET|POST /api/v1/agents/super/agent-portraits/redraw` — a platform super-admin, freshly
  read. Every ordinary agent in its own team's style, including untracked
  portraits, plus every listed listing's missing stock.

## Portraits in conversations

After a person asks to change an agent’s appearance, `agent_portrait_offer`
posts a card for that person. A locked style limits the styles offered, and
the job checks that the lock still matches before it draws. **Generate
avatar** records the choice and queues one job. **Use default** gives the
agent its fallback icon and skips generation. Shared agent profiles follow
their existing edit rules.

Each member’s Personal Assistant starts with the fallback icon. The assistant
is shared by the organisation and the selected portrait is a private product
preference tied to the member. Sign-in and conversation setup do not draw an
image.

The press uses the ordinary agent card claim. Its job checks the requester’s
current team and edit authority. The generated attachment and the portrait
binding commit together. A newer confirmed choice takes precedence and a job
recovered after an uncertain provider dispatch stops with a retry invitation.

## Verification

`pnpm exec turbo run test:agent-portraits` with `DATABASE_URL` exported runs
the API generation tests and the team-admin seam, style cascade and recruit
hire database tests. `test:family-helper-tools` covers the copy a redrawn
picture replaces (`family-helpers-db.test.ts`).
