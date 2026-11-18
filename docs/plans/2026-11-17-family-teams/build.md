# Nessie Family: build contract

The contract every agent building Nessie Family works to. Read it with
[the plan](overview.md) and [parents and children](parents-and-children.md);
where they disagree, this file wins, because it carries Ondrej's later
rulings. The orchestrator owns this file. An agent that finds it wrong says so
in its report; it does not work around it.

## Rulings that shape the build

Ondrej, 17 November 2026:

1. **Family is a simplified interface, not a second product.** Everything a
   person can do in a family they can also do in a work team. A capability
   added for families is a capability of Nessie, with a doorway in the work
   interface too.
2. **Change the API as little as possible, and only universally.** No
   endpoint, table, column, setting or tool may be named for, or limited to,
   families. If a family screen needs data, first look for the route the work
   screen already uses. A new route is justified only by a new capability, and
   it serves both interfaces.
3. **Every adult has a Personal Assistant** that does everything the work
   Personal Assistant does (email, calendar, sorting things out). In a family
   it has instructions, and where needed a tool set, written for a household.
4. **Children are ordinary members**, parents are admins, other grown-ups are
   ordinary members. Children are free; two adults are in the plan; each more
   adult is a paid seat.
5. **English and Czech** for everything new that only the family interface
   shows. Anything shown in the work interface is translated into every admin
   language, as always.
6. **Helper portraits and the family logo are generated images** (Codex's
   image tool). The drawn characters are placeholders.
7. **One address.** The website is the root of `family.nessie.works` and the
   app is `/app` on the same host, routed by the web server. No family ever
   has a subdomain.

## How "family" is represented

One fact: **a team's interface**, `work` or `family`. It is the only thing
that makes a team a family.

- Stored once per team, as Nessie's own setting (UOA owns the team itself).
- Readable for every membership in `/api/auth/me`, so the admin picks the
  shell before first paint.
- Set when the team is created; an admin can read it; changing it later is
  not offered in either interface.
- Server code that must behave differently reads the same fact through one
  function. Allowed uses: which recruits the store lists, that a family has no
  tenant host and lands on the family address, and which Personal Assistant
  instructions apply. Nothing else branches on it without the orchestrator's
  agreement.

A family is created as an organisation with one team, as the plan says; the
organisation is never shown.

## Universal capabilities the family interface needs

Each is a capability of any team. Names are the contract; the wave 0 agent
may adjust them to the codebase and records the result in "As built".

| Capability | What it is | Family words | Work doorway |
| --- | --- | --- | --- |
| Supervised member | An admin marks a member as supervised. Admins of the team can then read, read-only, that member's conversations with agents, and any group conversation holding that member and an agent. The member sees a notice in those conversations. Turning it on or off is audited. | Child; "Mum and Dad can read this chat" | Admin › People › the member |
| Member guidance | Admin-written instructions that every agent follows when working for one member, or for every supervised member. Text for the model; code never interprets it. | House rules | Admin › People › the member |
| Agent hours | Days and times between which a member's agents answer. Outside them the agent replies with one fixed line. A structural check. | Helper hours | Admin › People › the member |
| Agents a member may use | The agents a supervised member can talk to. Empty means all. | "Children only get the helpers you pick" | Admin › People › the member |
| Tell a supervisor | A run for a supervised member can end with a structured "a supervisor should know" outcome and one line of reason, judged by the model. It alerts the team's admins and opens the conversation. | Alert to parents | The same alert |
| Safeguarding review | A run for a supervised member can instead end with "a supervisor may be the source of harm". No admin is alerted; the conversation is withheld from supervisors and goes to the platform's safeguarding reviewers, who record a decision. See [parents and children](parents-and-children.md#when-a-child-says-someone-at-home-is-hurting-them). | The same, unseen by the family | Super users › Safeguarding |
| Calendar visibility | What teammates see of a person's connected calendar: everything, only busy, or nothing. | "What the family sees of your calendar" | Settings › the person's own |
| Recruit audience | A Nessie recruit names the interface it is offered in. | Helpers in the family store | The work store lists work recruits |

Everything else the family interface shows is an existing capability under a
family name: chats are channels and direct messages, lists are boards, notes
are documents, the Safe is the secret store and documents of a parents-only
project, helpers are agents, the store is the Agent Store.

## The family interface

- Code lives in `admin/src/family/`. One folder per section:
  `home`, `chat`, `lists`, `calendar`, `notes`, `helpers`, `safe`, `parents`,
  `me`, `setup`, plus `shell` (shared parts) owned by the shell tranche.
- Sections are registered once, by the shell tranche, through the one
  navigation framework (`docs/navigation/overview.md`). A section tranche
  edits only its own folder and its own translation namespace.
- Translations: one namespace per section, `family-<section>`, in English and
  Czech only. The admin translation check is taught the same scoping the
  website has (`web/src/i18n/site-languages.json` is the precedent).
- Shared controls are reused: `TabBar`, `IdentityTile`, the composer,
  `Dialog`, `RecipientBar`, `DataTable`. A family screen wraps existing
  feature components where they exist; it does not re-implement chat,
  documents, boards or the store.
- The look follows `mockups/` in this folder and the family website
  (`web/src/family/family.css`): paper background, large radii, the logo's
  four colours, chunky buttons. Colours are tokens under
  `[data-shell="family"]` in `admin/src/styles.css`.
- Words: family, parent, other grown-up, child, helper, chat, list, note,
  safe, house rules. Never team, organisation, agent, channel, board or
  secret in family copy. Identifiers keep the existing names.
- Phone first: every screen is designed at 390 px and at 1280 px.

## Waves and ownership

Integration branch: `t3/family-foundation`. Every agent works in its own
worktree on its own branch cut from the integration branch, commits only its
own scope, pushes every commit, and reports its branch and commit hashes. No
agent opens a pull request or merges. The orchestrator integrates.

| Wave | Tranche | Owns |
| --- | --- | --- |
| 0 | Interface contract | The team interface fact: storage, the one read function, `/api/auth/me`, the admin hook, tests. Fills in "As built". |
| 1 | Shell | `admin/src/family/shell`, section registration, `data-shell` theme, placeholder page per section, scoped admin translation check, the local family fixture and base browser journey. |
| 1 | Address and creation | The Family choice in the create dialog and its API, generated organisation address, no tenant host for a family, the admin under `/app` on the family host, sign-in carrying the family answers. |
| 2 | One per section and capability | Listed below. |

Images (helper portraits, avatars to pick from, logo) and the helper and
Personal Assistant instructions are produced in parallel and wired in wave 2.

### Wave 2 tranches

Group A starts from wave 1 and its tranches do not depend on each other.
Group B starts when the group A tranche it names has been integrated.

| Group | Tranche | Branch | Owns | Needs |
| --- | --- | --- | --- | --- |
| A | Supervision | `family/w2-supervision` | Supervised member (mark, unmark, audit), the supervisors' read-only view of that member's conversations with agents, the notice in those conversations, what a supervised member and agents working for them may not do, the work doorway in Admin › People, `familyViewer.supervised`, the standard. | Wave 1 |
| A | Helpers | `family/w2-helpers` | Recruit audience, the eight family recruits with their instructions, skills and portraits, store listings by interface, the household Personal Assistant instructions, `admin/src/family/helpers`. | Wave 1 |
| A | Starting set and Chat | `family/w2-chat` | What a team created as a family starts with (the family chat, the Shopping and To do lists, the parents' project, the family notes space) and how a screen finds each; `admin/src/family/chat` with New chat. | Wave 1 |
| A | Calendar | `family/w2-calendar` | Calendar visibility, Microsoft calendar, the week view, `admin/src/family/calendar`, the work doorway in Settings. | Wave 1 |
| A | Website artwork | `family/w2-web-art` | Generated portraits and logo on the family website, masters converted to lossless WebP. | Wave 1 |
| A | Native tabs | `family/w2-native-tabs` | The mobile app accepts and draws the family tab list. | Wave 1 |
| B | Member rules | `family/w2-rules` | Member guidance, agent hours, agents a member may use, applied when a run is admitted; the Personal Assistant tool a supervisor uses to add a rule; the work doorway. | Supervision |
| B | Supervisor outcomes | `family/w2-outcomes` | Tell a supervisor, safeguarding review and its Super users page. | Supervision |
| B | Parents | `family/w3-parents` | `admin/src/family/parents`: each child's chats, house rules, helpers and hours, people and invitations with the seat notice, the plan. | Supervision, Member rules |
| B | Lists | `family/w2-lists` | `admin/src/family/lists`: boards drawn as lists, photo to list, order approval by a parent. | Starting set |
| B | Notes and Safe | `family/w2-notes-safe` | `admin/src/family/notes` and `admin/src/family/safe`. | Starting set |
| A | Me | `family/w2-me` | `admin/src/family/me`: picture, colour, form of address, language; a person's colour and form of address as settings of any team. | Wave 1 |
| B | Helper tools | `family/w2-helper-tools` | What each helper needs to do its job, granted by the parent who adds it; list tools for an agent that is not a Personal Assistant; reading the team's week. | Helpers, Calendar |
| B | Setup | `family/w3-setup` | `admin/src/family/setup`: the first-run steps (people, email and calendar, helpers). | Helpers, Supervision |
| B | Home | `family/w3-home` | `admin/src/family/home`. | Every section |

Rules added for wave 2:

- A tranche that adds a capability from the table above builds it for every
  team and gives it the work doorway named there in the same branch,
  translated into every admin language. Family screens only rename it.
- Reading whether a team is a family is allowed in the three places this file
  already names, and in one more: choosing a new team's starting set.
- [As built](as-built.md) gets one `## Wave 2: <tranche>` section of at most
  40 lines per tranche, appended at its end; the detail goes in the standard
  the tranche writes.
- A tranche's gates go in a file of its own,
  `docs/testing/focused-gates/family-<tranche>.md`. The orchestrator links it.
- No tranche writes a release note; the orchestrator writes one for the pull
  request.

## Rules for every agent

- Work on Maxis in the worktree you were given. Builds, typechecks, tests and
  dev servers run there, never on Minis and never on the Mac. Keep everything
  on `C:`.
- Read `AGENTS.md` and the standard for every area you touch before editing.
- Verify before reporting: the focused Turbo gates for what you changed
  (`docs/testing/focused-gates.md`), lint and typecheck for the packages you
  touched, and a headless Playwright journey for every screen you built, at
  1280 and 390 px. Screenshots go outside the checkout.
- Report: branch, commit hashes, what you built, the doorway in both
  interfaces for each new capability, what ran with results, what you did not
  verify, and anything in this contract you had to bend.
- A new focused gate is described in `docs/testing/focused-gates/family.md`,
  never in `docs/testing/focused-gates.md`, which is at its length limit.
- Never print or commit secrets. Never touch production.

## Verification owed

Checks an agent could not run where it worked. The orchestrator clears each
before the final pull request.

- Native strings (`family/n9-strings`, written on Minis): the mobile test
  suite passes with them (271 tests, 270 pass) and the connection-recovery
  journey passes. Still owed: a look at the update prompt in both apps.
- Native sign-in (`family/w2-native-auth`, written on the Mac), with
  `DATABASE_URL` exported: `pnpm exec turbo run typecheck lint --filter=@nessie/api
  --filter=@nessie/admin --filter=@nessie/schemas`, `pnpm --filter @nessie/api
  test:family-address`, `cd api && node --test --import tsx
  test/uoa-team-sign-in.test.ts`, `pnpm --filter @nessie/admin test` and root
  `pnpm lint`. Then, deployed, a family sign-in from the app on a device, and
  the signed release APK (the keychain asked for approval on the Mac).
- The connection-recovery instructions' `pnpm --dir tmp/recovery-web add …`
  step rewrites the root `pnpm-lock.yaml` when run inside a worktree. Not
  caused by this work; the instruction needs correcting.
- Helper instructions (`family/prompts`, written on the Mac): lint and
  typecheck of `packages/team-admin/src/recruits/family/`, and
  `node scripts/generate-platform-skills.mjs --check` with dependencies
  installed.
- Test files directly in `mobile/src/` never run (the package's test glob
  reaches only subfolders). Not caused by this work; needs its own fix.

## Open items

Things a finished tranche left for a later one. The tranche named picks it
up; an item is removed here when it is closed.

**Needs a person's decision**

- Helper tools: with the browser granted, nothing in the platform stops a
  helper pressing a shop's own order button; only its instructions and its
  approval card do. Until Ondrej decides whether that is enough, a helper's
  browser access starts switched off wherever it is added, in Setup and on the
  Helpers shelf (`accessStartsAllowed`), and a parent allows it on its card.
- Outcomes: how long a safeguarding case is kept, and whether deleting the
  conversation may delete it (Ondrej, with legal advice).

**Safe secrets** (`family/w3-safe-secrets`)

- A saved login's password cannot be shown or copied: no route returns a
  secret's value to a person. A person-only reveal, behind fresh
  re-authentication and an audit row, serves the work Access keys page too.
- A login's user name, address and note live as labelled lines in the
  secret's description, and nothing can change them after saving. Secrets
  get proper non-secret fields and a way to edit them.
- A member already in an admin-only project who is marked supervised
  afterwards stays a member; marking removes them.

**Home** (`family/w3-home`, the last tranche)

- The Home page itself (`mockups/a-home.html`), with the Setup doorway from
  `useSetupProgress` (`admin/src/family/setup/doorway.ts`) while a step waits.
- Maps each work address a family can meet (alerts, push, search: for example
  `/channels/…`) to its family screen, in the navigation gate. Two are known:
  an alert's `supervisedConversationPath` opens `familyChildChatPath`
  (`admin/src/family/parents/paths.ts`), and a connection alert's
  `/settings/accounts?tab=mail` opens `/family/me`.
- Me shows "Allow calendar" on a connected account whose `healthReason` is
  `calendar_not_allowed`, as Settings › Accounts does.
- After Google or Microsoft consent on the web a person lands on Home, not on
  Setup's email step: the consent callback always returns to
  `/settings/accounts`. The start route takes an optional return path inside
  the team's own app address.
- New chat (Chat): a child is offered only the helpers `GET /api/agents` gives
  them, so never one a parent did not allow, but `newChatChoices` keeps for a
  non-admin only `dmAddressable` agents, so a hired helper a parent did allow
  (Digit) is not offered either; only their own Nessie is. The server allows
  the conversation (`refuseAgentsNotAllowedForMember` passes it).
- Shows the assistant as Nessie wherever a family sees its stored name.
- Keeps mention, emoji, attach and voice in the family composer; drops the
  channel mention, search and translate controls, and offers no @mention of
  a helper the member may not use.
- Says "Your parents have set some rules for helpers" once, from
  `guidanceForYou`.
- The note editor's toolbar keeps bold, italic, headings, lists, quote and
  link for a family, and drops code, code block and page links; the Safe's
  "Who can open it" rows show each person's picture.
- Lists draws people in the colour they chose, and the Calendar's "You" row
  shows the person's picture.
- On a phone a screen title longer than the screen widens the page instead of
  being cut short, so the page is clipped on the right; People's title is cut
  to "Peo…" beside its two actions at 390 px.

**Smaller faults found on the way**

- Switching language and straight back saves the first choice
  (`LocalizationProvider`); the team menu opens partly over its own button at
  390 px; a person's name is read-only on Me because no route writes it.
- Agent hours carry their own time zone (a team has none), and the away line
  is posted only when the member wrote the message.
- A reviewer who is in a family only in the sign-in service may still get a
  case's bell row (it is written in a transaction that cannot ask the service);
  the case itself is not found to them.
- A connection alert is a bell row with no push, and a connection that fails
  for one reason and then another shows both rows while it is failing.
- The admin entry carries the member rules and supervision outcome schemas
  (3.4 kB) because the schemas index holds them and lazy pages use them;
  subpath exports, as the capability catalogs have, would take them out
  (`admin/scripts/check-bundle-budget.mjs`, the note of 2026-11-18).

**The orchestrator's final journey**

- A helper's reply, a hired helper in a group chat, a reply thread and a photo
  sent to a hired Basil, in a browser, against a model.
- The judgement against a model in English and Czech; an alert on a real
  device.
- The supervision role check and the reviewers' exclusion for a team bound to
  the sign-in service.
- The sign-in service's hosted page with the family look (its language stays
  English until the service is known to take Czech), a real Google and
  Microsoft consent with a provider's refusal, and a real invitation landing
  on Setup.

## As built

What each tranche built, with the names and commands the next one needs, is
in [as built](as-built.md).
