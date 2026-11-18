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
| B | Parents | `family/w2-parents` | `admin/src/family/parents`: each child's chats, house rules, helpers and hours, people and invitations with the seat notice, the plan. | Supervision, Member rules |
| B | Lists | `family/w2-lists` | `admin/src/family/lists`: boards drawn as lists, photo to list, order approval by a parent. | Starting set |
| B | Notes and Safe | `family/w2-notes-safe` | `admin/src/family/notes` and `admin/src/family/safe`. | Starting set |
| A | Me | `family/w2-me` | `admin/src/family/me`: picture, colour, form of address, language; a person's colour and form of address as settings of any team. | Wave 1 |
| B | Helper tools | `family/w2-helper-tools` | What each helper needs to do its job, granted by the parent who adds it; list tools for an agent that is not a Personal Assistant; reading the team's week. | Helpers, Calendar |
| B | Setup | `family/w2-setup` | `admin/src/family/setup`: the first-run steps (people, email and calendar, helpers). | Helpers, Supervision |
| B | Home | `family/w2-home` | `admin/src/family/home`. | Every section |

Rules added for wave 2:

- A tranche that adds a capability from the table above builds it for every
  team and gives it the work doorway named there in the same branch,
  translated into every admin language. Family screens only rename it.
- Reading whether a team is a family is allowed in the three places this file
  already names, and in one more: choosing a new team's starting set.
- "As built" gets one `### Wave 2: <tranche>` section of at most 40 lines per
  tranche, appended at the end of this file; the detail goes in the standard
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

## Open items from wave 2

Things a finished tranche left for a later one. The tranche named picks it up.

- Calendar: a new dated item is a task with no project. Lists places it on the
  family's To do list once the starting set says where that is.
- Calendar: "For" lists every family member. Parents narrows it to children
  once a member can be supervised.
- Calendar: people's colours rotate through the four family colours. Me stores
  the colour a person chose.
- Calendar: helpers cannot read the team's week (`calendar_events_list` reads
  only the asker's own calendar) although the helper skills say they can.
  Helpers or Home adds the tool, under the same visibility rule.
- Calendar: a calendar connection that stops working raises no alert to its
  owner. Setup adds it through the capability health alerts.
- Helpers: Basil cannot keep the family's lists (board tools are held only by
  a Personal Assistant), and Tick's calendar tools and the browser for Basil
  and Clip need a grant nobody is offered. Helper tools makes the grant part
  of adding the helper.
- Chat: links built elsewhere (alerts, push, search) still name work
  addresses such as `/channels/…`, which a family sends to Home. Home maps
  each work address a family can meet to its family screen, in the
  navigation gate.
- Chat: a helper's reply, a hired helper in a group chat and a reply thread
  were not exercised in a browser. The orchestrator's final journey does.
- Helpers: the stored assistant is still named "Personal Assistant"; only the
  prompt and the Helpers page say Nessie. Home shows the same name wherever
  a family sees it.
- Helpers: the child version of the assistant's instructions is unused until
  a member can be supervised. Member rules applies it.
- Chat: the composer shows the work controls (channel mention, search,
  translate). Home keeps mention, emoji, attach and voice for a family.
- Sign-in: the page that follows Get in (UnlikeOtherAI's, themed by the
  API's sign-in config) still shows the work mark. Setup covers it.
- Supervision: the reader opens in a dialog from Admin › People. Parents
  places the same component (`SupervisedConversationsReader`) as a screen of
  its own.
- Supervision: the supervision layer of the helper instructions is not added
  to a run for a supervised member. Member rules adds it, with the age band.
- Supervision: an agent working for a supervised member loses the whole
  email and calendar category, so a child's helper cannot read the family's
  week. Member rules keeps reading the calendar and withholds the rest.
- Supervision: files attached in a readable conversation are not served to
  supervisors, and what agents remembered comes from Nessie's own store, not
  from the memory service. Parents closes both.
- Supervision: the live role check for a team bound to the sign-in service
  ran against neither the service nor a fake of it. The orchestrator's final
  journey covers it.
- Outcomes: the member's guidance does not reach the judgement, so the
  "guidance" kind cannot be raised. Member rules passes it in.
- Outcomes: a conversation is readable by supervisors for as long as the run
  takes, before the judgement can withhold it, and memories taken from the
  member's messages before the judgement can still be recalled in their other
  chats. Parents closes both: hold a supervised member's newest messages out
  of the reader until the judgement has run, and drop those memories when a
  case opens.
- Outcomes: a reviewer who belongs to the family only in the sign-in service,
  and has never signed in here, is not excluded from that family's cases.
  Parents checks the service's roster.
- Outcomes: reviewers get a bell row and no push; nothing was sent to a real
  device; no real model judged real messages. The orchestrator's final
  journey runs the judgement against a model in English and Czech.
- Outcomes: how long a case is kept, and whether deleting the conversation
  may delete it, is a decision for people (Ondrej, with legal advice).
- Create dialog: the selected-tab highlight does not sit under "Family".
  Me fixes it.
- Member rules: Parents places `MemberAgentRulesPanels` (or its three panels)
  on each child's page, words from `family-shell` → `memberRules.*`; Home says
  "Your parents have set some rules for helpers" once, from
  `GET /api/channels/:channelId/supervision` → `guidanceForYou` or its own read.
- Member rules: New chat's `newChatChoices` (`new-chat.ts`) still offers a
  child every helper; it should list only `GET /api/agents` (already narrowed
  to the agents the child may use). Parents or Home changes that one function.
- Member rules: the team's-week read Helper tools adds must declare
  `calendarRead: true`, or a child's helpers lose it with the rest of
  `email-calendar`.
- Member rules: the composer still offers to @mention an agent bound to a room
  that the member may not use; the server does not run it. Home narrows the
  mention list for a family.

## As built

Filled in by the wave 0 and wave 1 agents: exact names, paths and commands.

### Wave 0: the team interface

Branch `family/w0-interface`, built on Maxis.

**Storage.** A team-scope `ScopedSetting` row, key `team.interface`
(`TEAM_INTERFACE_SETTING_KEY`), value the JSON string `"work"` or `"family"`.
No row means `work`. No migration and no column: the existing table already
holds one row per team per key (partial unique index
`scoped_settings_team_scope_key`), the row is deleted with the team, and it is
Nessie's own extension data beside UOA's team. The key is fixed:
`writeScopedSetting` (`packages/runtime/src/scoped-settings.ts`) throws
`RESERVED_SETTING` for it, and `PUT /api/settings/scoped/team.interface`
(`api/src/routes/scoped-settings.ts`) answers 400 `SETTING_KEY_RESERVED` at
every scope before reading anything. So no organisation or personal row can
exist, and the team's row is the cascade's whole answer. The generic
`GET /api/settings/scoped` still reads it for owners and admins.

**Shared contract** (`packages/schemas/src/team-interface.ts`, exported from
`@nessie/schemas`): `TeamInterfaceSchema` (`z.enum(['work', 'family'])`),
`type TeamInterface`, `DEFAULT_TEAM_INTERFACE`, `TEAM_INTERFACE_SETTING_KEY`,
`TeamInterfaceFieldSchema` (the schema with `.default('work')`, used on the
wire) and `parseTeamInterface(value)` (`family` only for exactly that, `work`
otherwise).

**Server read and write** (`packages/team-admin/src/team-interface.ts`,
exported from `@nessie/team-admin`, usable from the API and the worker):

- `readTeamInterface(db, teamId)`: the one function server code branches on,
  for the three uses this contract allows.
- `readTeamInterfaces(db, teamIds)`: the same read for a list, as a `Map`.
- `readUoaTeamInterfaces(db, [{ organizationId, teamId }])`: the same read for
  teams named by their UOA ids (a UOA session's directory). It returns a lookup
  function, matches both UOA ids and reads no local identity rows.
- `writeTeamInterface(db, { teamId, interface, updatedByUserId })`: one
  `INSERT … ON CONFLICT` statement. It takes a `PrismaClient` or a transaction
  client, so team creation calls it inside its own transaction. It throws
  `TeamInterfaceTeamNotFoundError` for an unknown team. Nothing calls it in
  product code yet: the address-and-creation tranche calls it when a family is
  created. A work team needs no write.

**`/api/auth/me`** (`packages/schemas/src/identity.ts`,
`api/src/services/auth.ts`):

- `memberships[].projects[].teams[].interface`, written by
  `loadUserMemberships`, so `GET /api/auth/accounts` carries it too, through
  `signed-in-scope.ts`.
- `uoaTeams[].interface` (`UoaTeamDirectoryEntrySchema`), from the local team
  that mirrors each UOA team, `work` when there is none yet.
- `context.teamInterface`, the session's own team. The contract does not name
  this field. It exists because a UOA session's `memberships` is always empty,
  so the admin needs it to pick the shell for the selected team.

All three use `TeamInterfaceFieldSchema`, so an answer without them parses as
`work`. The admin does not schema-parse the live `/me`, so its selector
applies the same default itself. Hand-built objects updated: the three
builders in `auth.ts`; the admin e2e fixtures
`e2e/audit-remediation/mutations-fixture.tsx` and `e2e/live-entitlements/data.ts`;
and the fake Prisma clients in `api/test/auth-display-name.test.ts`,
`auth-debug-login-assurance.test.ts` and `auth-uoa-directory.test.ts`, which
now need `scopedSetting.findMany`.

**Admin** (`admin/src/facades/team/interface.ts`):
`selectedTeamInterface(me)` (pure) and `useTeamInterface()` (the hook, `work`
while signed out). `ThemeProvider` (`admin/src/providers/ThemeProvider.tsx`)
writes `document.documentElement.dataset.shell` (`data-shell="work"` or
`"family"`) in the same layout effect that writes `data-theme`, before it
mounts children, so the first content frame already has it. Nothing is styled
on it yet.

**Making a local team a family** (development and tests only, no route):

```sh
export DATABASE_URL=postgresql://…   # the local database
pnpm --filter @nessie/api team:interface --team <team id>               # prints "<id>: work"
pnpm --filter @nessie/api team:interface --team <team id> --set family  # prints "<id>: family"
pnpm --filter @nessie/api team:interface --team <team id> --set work
```

It runs `api/src/db/team-interface-cli.ts`, which calls `writeTeamInterface`
and records the organisation's oldest active owner as the writer, or
`--by <user id>`. The shell follows on the next `/me`: a reload, or the
15-second poll. In a test, call `writeTeamInterface(prisma, …)` directly.

**Focused gates**: `test:team-interface` on `@nessie/team-admin`,
`@nessie/api` and `@nessie/admin`, and the local-only
`@nessie/admin test:ui:team-interface`
([details](../../testing/focused-gates/team-interface.md)). The route refusal
also runs in `@nessie/api test:scoped-settings`.

**Installing and testing a worktree on Maxis** (Git Bash; times as measured):

1. `git fetch origin t3/family-foundation`, then
   `git worktree add -b <branch> C:/Users/ondre/Projects/Nessie/.worktrees/<name> origin/t3/family-foundation`.
   The checkout writes about 21,600 files and takes more than two minutes, so
   run it in the background, not under a two-minute timeout.
2. In the worktree: `git submodule update --init --recursive`, then
   `pnpm.cmd install --store-dir C:/Users/ondre/.pnpm-store-nvme --frozen-lockfile`
   (1 min 37 s with a warm store). pnpm skips Prisma's build scripts, so then
   run `pnpm.cmd prisma:generate` and
   `pnpm.cmd --filter @unlikeotherai/billing-statement-protocol build`.
3. Postgres: check the container with
   `ssh ondre@Minis.local "docker ps --filter name=nessie-local-postgres"`, then
   keep a tunnel open in the background with
   `ssh -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -N -L <port>:127.0.0.1:55432 ondre@Minis.local`.
   The SSH shell on Minis is Windows PowerShell 5, so separate remote commands
   with `;`, not `&&`:
   `ssh ondre@Minis.local "docker exec nessie-local-postgres psql -U nessie -d postgres -c 'CREATE DATABASE <db>'; docker exec nessie-local-postgres psql -U nessie -d <db> -c 'CREATE EXTENSION IF NOT EXISTS vector'"`.
4. `export DATABASE_URL='postgresql://nessie:nessie@127.0.0.1:<port>/<db>?connection_limit=3&pool_timeout=120&connect_timeout=60'`,
   then in `api/` run `pnpm.cmd exec prisma migrate deploy --schema prisma/schema.prisma`
   (2 min 10 s). Do not use the `prisma:migrate:*` package scripts: their
   `${DATABASE_URL:-…}` defaults are POSIX shell syntax and fail under Windows
   cmd. For the same reason, a new `tsx` script should read `DATABASE_URL`
   from the environment, as `team:interface` does.
5. Typecheck through Turbo with
   `pnpm.cmd exec turbo run typecheck --filter=<pkg> --output-logs=errors-only`.
   The first run builds every workspace dependency: 9 min 20 s cold for
   schemas, runtime and team-admin, then 5 min 12 s for api, admin and worker.
   The API typechecks against its dependencies' built declarations. After
   editing a package the API imports, rebuild that package first, for example
   `pnpm.cmd exec turbo run build --filter=@nessie/team-admin`.
6. Tests: run one file with
   `node --test --test-concurrency=1 --import tsx test/<file>.test.ts` in the
   package directory, with `DATABASE_URL` and `TZ=UTC` exported. Run the
   focused gates with `pnpm.cmd exec turbo run <task> --filter=<pkg> --concurrency=1`.
   In the admin, run one file with `node scripts/run-tests.mjs unit|ui test/<file>`.
   API tests that start the built worker also need CI's test key ring:
   `NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION=ci-test` and
   `NESSIE_ENCRYPTION_KEY_RING='{"ci-test":"ci-test-dedicated-encryption-root-material"}'`.
   The whole API suite takes over two hours in one process over the tunnel.
   Run it as three `--test-shard=<n>/3` processes, each with its own migrated
   database, as CI does. On Windows these always fail, whatever the change:
   the executor native-helper suites, the `deployment-*` shell-script tests
   (they need WSL bash) and the tests that call `psql`.
7. When you finish, drop your database with
   `ssh ondre@Minis.local "docker exec nessie-local-postgres psql -U nessie -d postgres -c 'DROP DATABASE <db>'"`,
   then stop the tunnel.

### Wave 1: the family shell

Branch `family/w1-shell`, built on Maxis. Rules for the frame and the gate are
in [navigation → Family shell](../../navigation/overview.md#family-shell); the
look and the shared parts in [the family look](../../standards/family-shell.md);
the scoped translations in
[localization](../../standards/localization.md#interface-scoped-namespaces).

**Sections and routes.** Declared once, in order, in
`admin/src/navigation/family-sections.json` and `family-sections.ts`:

| Section | Route | Surface section | Folder | Namespace | Who |
| --- | --- | --- | --- | --- | --- |
| Home | `/family` | `family-home` | `admin/src/family/home/` | `family-home` | everyone |
| Chat | `/family/chat` | `family-chat` | `admin/src/family/chat/` | `family-chat` | everyone |
| Lists | `/family/lists` | `family-lists` | `admin/src/family/lists/` | `family-lists` | everyone |
| Calendar | `/family/calendar` | `family-calendar` | `admin/src/family/calendar/` | `family-calendar` | everyone |
| Notes | `/family/notes` | `family-notes` | `admin/src/family/notes/` | `family-notes` | everyone |
| Helpers | `/family/helpers` | `family-helpers` | `admin/src/family/helpers/` | `family-helpers` | everyone |
| Safe | `/family/safe` | `family-safe` | `admin/src/family/safe/` | `family-safe` | parents; hidden from a supervised member |
| Parents | `/family/parents` | `family-parents` | `admin/src/family/parents/` | `family-parents` | parents; hidden from a supervised member |
| Me | `/family/me` | `family-me` | `admin/src/family/me/` | `family-me` | everyone, from the person's picture |
| Setup | `/family/setup` | `family-setup` | `admin/src/family/setup/` | `family-setup` | everyone, no navigation entry |

The shell's own words are `family-shell`. "Parents" means the team's admins
(`isAdminRole` on the session's roles). `familyViewer` in `family-sections.ts`
reads `supervised: false`; the supervised-member tranche sets it there and
nothing else changes. At 1280 px the rail shows Home to Parents with the
family's mark (`public/family/logo/mark.webp`) above and the person's picture
below; at 390 px the tab bar shows Home, Chat, Lists, Calendar and More, and
More lists Notes, Helpers, Safe, Parents and Me.

**What a section agent does, and must not touch.**

1. Replace the contents of `admin/src/family/<section>/` and of
   `admin/src/i18n/locales/{en-GB,cs}/family-<section>.json`, nothing else.
2. A new screen is a route in the folder's `routes.tsx` (declared with `lazy()`
   from `./index`, mounted with `lazyElement`) and a row in its `surfaces.ts`;
   keep the section's root row and its address.
3. Build with the parts in `admin/src/family/shell` (`FamilyPage`, `FamilyCard`,
   `FamilyButton`, `FamilyEmptyState`, `HelperPortrait`) and existing feature
   components; colours only from the `--family-*` tokens.
4. Do not edit `family/shell`, `navigation/`, `router.tsx`, `styles.css`,
   another section's folder or the lint scripts; a change there goes through
   the orchestrator.
5. Verify with `test:family-shell`, `pnpm lint:navigation-surfaces`, the
   translation lint and the journey below, extended or copied for your screens.

**Native tabs.** `NativeNavigationTabsBridge` publishes the family list through
the existing message: `{ type: 'nessie:navigation-tabs', tabs: [{ id:
'family-home', path: '/family', title: 'Home' }, { id: 'family-chat', path:
'/family/chat', title: 'Chat' }, …, { id: 'family-me', path: '/family/me',
title: 'Me' }] }`, in the reader's language, with Safe and Parents only for
parents. iPhone shows the first four and its own More; Android adds More past
four when the list is longer than six. The mobile app's `parseNavigationTabs`
(`mobile/src/lib/navigation-tabs.ts`) now accepts the closed family list with
fixed paths and native icons, requiring `family-home`; the existing work list
still requires `channels`. Mixed lists, duplicate or unknown ids, and paths
that do not belong to their id are refused. This needs an updated native build.
The native More button already opens the family's More sheet
(`__nessieToggleTabMenu`).

**A local family, from a fresh worktree** (Git Bash on Maxis, as measured on
17 November 2026):

1. Worktree, install, Prisma generate and the billing protocol build: steps 1
   and 2 of wave 0 above.
2. Postgres: step 3 of wave 0, with your own database and tunnel port. Then
   migrate (step 4): 2 min 4 s.
3. Build what the API and its embedded worker import:
   `pnpm.cmd exec turbo run build --filter=@nessie/api^... --filter=@nessie/worker --output-logs=errors-only`
   (3 min 3 s with the admin typecheck's packages already built). Without it
   the API stops at a missing `@nessie/*/dist` file.
4. With `DATABASE_URL`, `NESSIE_API_PORT` and `NESSIE_ADMIN_PORT` exported
   (your own ports): `pnpm.cmd --filter @nessie/admin family:local`. It starts
   the API in local mode and the Vite admin (or reuses them when they answer),
   signs in through the owner bootstrap on a fresh database (owner
   `family-local@example.test`, password `family-local-password`) or the
   localhost dev-login otherwise, runs
   `pnpm --filter @nessie/api team:interface --team <id> --set family` and
   prints the sign-in address. Ready in 33 s with warm caches. Sign in at
   `http://127.0.0.1:<admin port>/login`; you land on `/family`. Ctrl+C stops
   the servers it started.
5. The journey, with `FAMILY_SHELL_EVIDENCE_DIR` set to an absolute folder
   outside the checkout: `pnpm.cmd --filter @nessie/admin test:e2e:family-shell`
   (2 min 42 s to 2 min 58 s, starting and stopping its own servers; stop
   `family:local` first or it reuses those). It leaves the team a family.
   If the API prints nothing for minutes, `tsx`'s shared cache in `%TEMP%`
   is contended by another worktree's processes: export `TSX_DISABLE_CACHE=1`
   (Node start-up went from over two minutes to under a second on Maxis).
6. Focused checks: `pnpm.cmd exec turbo run test:family-shell --filter=@nessie/admin`
   and the rest of [the family shell gates](../../testing/focused-gates/family-shell.md).

**Nothing new on the server.** No endpoint, table, column or setting was added.
Product usage analytics does not count family sections yet: they are not in its
closed list of areas (`ProductUsageProvider` sends no area for them). The
family frame has no Help rail, so family routes are deliberately outside the
site agent's route allowlist (`SITE_AGENT_ROUTE_TEMPLATES` in `@nessie/schemas`;
`admin/test/site-agent-pilot.test.ts` holds both). Bringing Help to a family
means listing its routes there.

### Wave 1: address and creation

Branch `family/w1-address`, built on Maxis. The rule is in
[team hosts](../../standards/team-hosts.md#a-family-has-no-address-of-its-own)
and [the team model](../../standards/team-model/family.md);
checks are in [focused gates](../../testing/focused-gates/family-address.md).

**The setting.** `NESSIE_FAMILY_ORIGIN`, a bare origin
(`https://family.nessie.works`; http only on `localhost` and `*.localhost`),
read by `api/src/lib/family-origin.ts` and refused at start when malformed.
The app's folder is the constant `INTERFACE_APP_BASE_PATH` (`/app`) in
`@nessie/schemas`, beside `InterfaceAppSchema`. What it changes and what it
needs outside the repository is in the
[configuration reference](../../deployment/configuration.md).

**Creating a family.** `POST /api/teams/organizations` takes an optional
`interface` (absent is `work`, so a request from an older admin is
unchanged). With `family` the route refuses a `slug` (`400
ADDRESS_NOT_CHOSEN`), generates the organisation's label
(`generated-organisation-address.ts`) and records `teamInterface: "family"`
on the provisioning ledger's audit row (`provisionOnce`). A retry with the
same key replays the first result; the same key asking for another interface
is `409 IDEMPOTENCY_KEY_REUSED`. The response gains `interface`. Billing is
what any new organisation gets: the dialog sets the detected billing region
after the switch, as the organisation flow does.

**Where the team becomes a family.** `materializeTeamTargetInTransaction`
(`api/src/services/team-target.ts`) takes the entering person's UOA subject;
when it creates the local team it calls `applyProvisionedTeamInterface`
(`provisioned-team-interface.ts`), which reads the creator's own audit row
through the `[organizationId, resourceType, resourceId]` index (filed under an
organisation the creator belongs to) and calls `writeTeamInterface` in the
same transaction. Somebody other than the creator entering first gets a work
team; nothing a client sends decides it.

**No host for a family.** `api/src/services/team-app-address.ts`:
`organisationHasTenantHost`, `teamHasTenantHost` (refusals in
`/api/hosts/tls-check`, `/api/hosts/resolve`, `/api/hosts/team`,
`/api/hosts/address?orgId=` and `verifyHandoffTarget`), and
`resolveTeamAppUrl` / `interfaceAppUrlOfTeam` (the family address for a
family, in `/api/hosts/address`, `issueTeamAddressHandoff` and the landing's
tiles and entries, through the new optional `resolveInterfaceAppUrl` dep).
`readUoaOrganisationInterface` is a sibling of `readUoaTeamInterfaces` in
`@nessie/team-admin`. The admin's team profile no longer shows a family's
address (`TeamProfilePage.tsx`).

**The admin under `/app`.** `/api/hosts/resolve` answers the family host with
`interfaceApp` and `signInOrigin`; `AppProvider.tsx` takes `basePath` as the
router's basename (no change to `router.tsx`), swaps the manifest for
`public/family.webmanifest` (`lib/interface-app.ts`) and leaves the service
worker on its existing basename scope. `externalAuthRedirectUri` is now under
the basename (`/app/login`). The family host is not the shared entry
(`ExternalAuthProvider.tsx`), and `HostedBrowserEntry.tsx` keeps a family
session there and sends a work session to its team's address. nginx's family
block sends `/app`, `/admin-assets/`, `/illustrations/`, `/family/` and the
admin's root files to `nessie-admin`; proved in a throwaway `nginx:alpine` on
Minis.

**Sign-in from the family website.** `admin/src/lib/family-sign-up.ts` reads
and bounds the website's answers, keeps them in `sessionStorage`
(`nessie.admin.family-sign-up`) and gives the setup screen
`readKeptFamilySignUpAnswers()` and `forgetFamilySignUpAnswers()`. The setup
route is the constant `FAMILY_SETUP_PATH = '/family/setup'` there, the
shell's Setup section. `LoginPage.tsx` launches a family sign-up with `returnPath:
'/login?intent=family'` and marks the kept answers `launched`; signed in it
renders `FamilyEntryStep` (`pages/login/FamilyEntrySteps.tsx`): open the
person's family, or, after a sign-in this tab launched, create one named from
the answers (or "<name>'s family") and open `/setup`. Opening the link while
already signed in shows the name and creates nothing until the person
presses Create family. The code arrives on `/app/login`: the ordinary
callback is recognised under the app's folder (`currentAppFolder()`,
`lib/team-path.ts`, set only on an interface address, never for a team
path), and a code that this origin's pending sign-in launched is never
discarded as an orphan team arrival (`discardOrphanTeamArrival`). A new
person (`firstSignIn: true` on the UOA code exchange, added to
`POST /api/auth/session` and `SessionPayload`) with no doorway goes to
`/login?intent=choose-use`, "What will you use Nessie for?". The create
dialog's Family choice, the renamed doorway "Add a team or a family" and the
sign-in steps are translated into all seven admin languages.

**Gates.** `test:family-address` on `@nessie/api` and `@nessie/admin`, the
local UI test `test/create-team-dialog-scope.test.ts` (repaired: it had lacked
a `ThemeProvider` since 2 November) and the local journey
`@nessie/admin test:e2e:family-address`.

### Wave 2: Calendar

Branch `family/w2-calendar`, built on Maxis. Rules in
[the team calendar](../../standards/team-calendar.md) and
[Microsoft calendar](../../standards/microsoft-calendar.md); gates in
[family calendar](../../testing/focused-gates/family-calendar.md).

**Calendar visibility.** The setting `calendar.teamVisibility`
(`CALENDAR_VISIBILITY_SETTING_KEY`, `@nessie/schemas` `team-calendar.ts`):
`everything`, `busy` (the default) or `nothing`, a person-scope
`ScopedSetting` row written through `PUT /api/settings/scoped/:key` at
`scope: 'user'` only. Organisation, team and locked writes are refused by the
route (`SETTING_PERSONAL_ONLY`) and by `writeScopedSetting`
(`PERSONAL_SETTING`); `readCalendarVisibilities` (`@nessie/team-admin`) reads
the personal row alone. The row is per organisation, so one choice per family.
One control, `CalendarVisibilityChoice`
(`admin/src/components/features/calendar-sharing/`): work doorway Settings ›
Connected accounts › Email (`CalendarSharingPanel`), family doorway the
Calendar page.

**The read.** `GET /api/calendar/team-week?from&to` (`api/src/routes/team-calendar.ts`,
`api/src/services/team-calendar-week.ts`), for any team: the selected team's
people as each allows, their own accounts on the reader's row, and dated
tickets. No cache, `no-store`. Admin hook `useTeamCalendarWeek`
(`admin/src/facades/team-calendar/`).

**Microsoft calendar.** Catalog `packages/schemas/src/microsoft-capabilities.ts`
(`mail.read`, `calendar.read`, `calendar.write`); `/start` takes Microsoft
capabilities (`resolveStartCapabilities`, `oauth-config.ts`); Graph calls in
`@nessie/comms-microsoft` `calendar.ts`; one calendar per person across both
providers, `selectUserCalendarConnection` / `loadUserCalendarCredential`
(`@nessie/team-admin` `calendar-connections.ts`); worker tools
`worker/src/run/pa-tools/calendar-tools.ts` (the reply tool moved there).
"Allow calendar" and "Allow changes" widen an existing account. No real
Microsoft account was exercised.

**The page.** `admin/src/family/calendar/`: `week.ts` (layout, pure), the week
at 1280, the day under a strip at 390, `PeopleCard`, `YourCalendarCard`,
`AddToCalendarDialog` (a projectless dated ticket through `POST /api/tasks`).
Person colours are the family's four in turn (`personColours`).

### Wave 2: Helpers

Branch `family/w2-helpers`, built on Maxis. Detail in
[Nessie recruits](../../standards/nessie-recruits.md#audience),
[Agent Store](../../standards/agent-store.md#interfaces) and
[personal-assistant tools](../../standards/personal-assistant-tools.md#in-a-household);
gates in [family helpers](../../testing/focused-gates/family-helpers.md).

**Recruit audience.** `NessieRecruit` (`recruits/types.ts`) gains `interface`,
`offeredTo` (`everyone`, `adults`, `supervised`), `minimumAge`, `setupSteps`
and optional `toolCategories`. `GET /api/recruits` lists the selected team's
interface only and its summaries carry `offeredTo` and `minimumAge`; a hire of
another interface's recruit is `404 RECRUIT_NOT_FOUND`. The eight keys are in
`NESSIE_RECRUIT_KEYS`; the entries in `recruits/family/registry.ts` use the
instruction files as written. Portraits: `assets/recruit-portraits/<key>/portrait.webp`,
copies of `admin/public/family/helpers/<key>-512.webp`, one for every style.

**Listings.** `agentListingVisibleWhere` and its SQL twin take an
`AgentStoreReader` (`readAgentStoreReader`): a family reads only its own
team's listings; a work team never reads a family's.

**Household assistant.** `personalAssistantInstructionsFor(interface)`;
`loadRunContext` reads the interface only for a Personal Assistant run and the
prompt says "You are Nessie." plus the household addendum. The stored row keeps
its name. The child addendum waits for `familyViewer.supervised`.

**Helpers page.** `admin/src/family/helpers`, namespace `family-helpers`.
`?tab=mine|add` on the shared `TabBar`. Data: `useAgents`, `useNessieRecruits`
(its `hiredAgentId` names which agent is which helper), `usePersonalAssistant`.
Add uses `useHireNessieRecruit`, Rename `useUpdateAgent`, Remove
`useDeleteAgent` in a `ConfirmDialog`. Chat uses the work `useAgentDmDoorway`,
whose destination is now an option; the family's address is
`familyConversationPath` in `useHelperChat.ts`, `/family/chat?conversation=<channel id>`
until the Chat tranche settles its own: change that one function then. Nessie
opens the assistant's home channel, bootstrapping it when missing. The work
shelf (`AgentStoreProvided.tsx`) skips keys it has no words for.

**Bent.** Add, Rename and Remove are parents-only in the family screen; the
server still lets any member hire, as in a work team.

### Wave 2: Starting set and Chat

Branch `family/w2-chat`, on Maxis. Rule: [team model](../../standards/team-model/family.md#what-a-family-starts-with); checks: [gates](../../testing/focused-gates/family-chat.md).

**Find functions** (`@nessie/schemas`, `team-starting-set.ts`; pure, for
screens and the server alike; `readTeamStartingSet(db, teamId)` in
`@nessie/team-admin` applies them to loaded rows):

- `findTeamMainChat(channels)`: the family chat, from `GET /api/channels`. Its
  `projectId` is the family's own project (`Team.projectId` on the server).
- `findTeamLists(boards)` → `{ toDo, shopping }`, from
  `GET /api/projects/<family project>/boards`. To do is the default board.
- `findTeamAdminProject(projects, familyProjectId)`: the parents' project
  (protected), from `GET /api/projects`. For the Safe.
- `findTeamNotesSpace(spaces, familyProjectId)`: the family notes space
  (`metadata.projectDocuments`). Personal notes are each person's My Docs.

**Made by** `applyTeamInterface` → `ensureTeamStartingSetInTransaction`, called
by `applyProvisionedTeamInterface` and by `team:interface --set family`
(which gained `--name` and `--language`). `POST /api/teams/organizations`
takes an optional `language`; the admin sends the reader's language.
`createBoardInTransaction` and `createProjectInTransaction` are the in-transaction
halves of `createBoard` and `createProjectForUser`. No table or column.

**Chat routes**: `/family/chat` (the list; wider than a phone it opens the
family chat), `/family/chat/:channelId`,
`/family/chat/:channelId/threads/:threadId/replies/:rootMessageId`, and
`/family/chat/new` (`familyNewChatPath({ userIds, agentIds })` opens it with
people or a helper chosen; pass `state.returnTo`). A chat's free-text name is
its room's `topic`. A group chat is a protected room in the family project.

**Shared seams**: `ChannelWorkspaceScope` gained `messagesOnly` and `placeholder`;
`ConversationRouteBase` opens reply threads under `/family/chat`; the work
shell's `onSelectAgent` is read null-safely ("Open activity" hides without it).

**Seams left for later tranches.** Supervision: the "Mum and Dad can read
this chat" notice shows directly below the chat's header, from the shared
surface (`FamilyConversation.tsx`). Member rules: what a child may add is
narrowed in `newChatChoices` (`new-chat.ts`) and nowhere else.

### Wave 2: Supervision

Branch `family/w2-supervision`, built on Maxis. The rule is
[member supervision](../../standards/member-supervision.md); the exception is
named in [disclosure boundaries](../../standards/disclosure-boundaries.md#supervised-members-the-one-exception);
checks are in [focused gates](../../testing/focused-gates/family-supervision.md).

**Names.** Setting `member.supervision` (`MEMBER_SUPERVISION_SETTING_KEY`), a
person-scope `ScopedSetting` row whose value maps team id → `{ ageBand }`; no
table. Read `readMemberSupervision` / `readSupervisedMemberIds`, write
`writeMemberSupervision` (`@nessie/team-admin`). `/me` field
`context.supervised`, read by `familyViewer.supervised`. Age bands
`SUPERVISION_AGE_BANDS`. Audit `member.supervision.marked` / `.unmarked`.

**Routes.** `GET|PUT /api/people/:userId/supervision`;
`GET /api/people/:userId/supervision/conversations`, `…/:threadId/messages`,
`…/memories`; `GET /api/channels/:channelId/supervision` (the notice). The arm
is `buildSupervisedConversationChannelWhere` / `…ThreadWhere` in
`agent-record.ts`; the safeguarding withholding goes in the thread predicate.

**Refusals.** `SUPERVISED_MEMBER_REFUSED_ROUTES` and
`registerSupervisedMemberHook` (`api/src/lib/supervised-member-hook.ts`);
`SUPERVISED_MEMBER_WITHHELD_CATEGORIES` and the connector toolset in
`worker/src/run/execute/supervised-run-confinement.ts`.

**The doorway.** Admin › People › a member › Supervision: in the member dialog
on a provider-bound team's roster, and in the row's More menu on an unbound
install's team roster. Read conversations opens
`SupervisedConversationsReader` (one component taking `{ userId, name }`) in a
full-size dialog; the family Parents section places the same component on its
own page. Its words follow the interface: `settings` → `supervision.*` (seven
languages), `family-shell` → `supervision.*` (English and Czech).

**For the Parents tranche.** Import `SupervisedConversationsReader` from
`admin/src/components/features/supervision/`; the member list is the team's
people with `supervised` from `GET /api/people/:userId/supervision`.

### Wave 2: Native sign-in

Branch `family/w2-native-auth`, on the Mac. Contract:
[native shell](../../navigation/native-shell.md#native-sign-in-callback).

**Callback per app.** `AUTH_CALLBACK_URL` (`mobile/src/app-variant.ts`, from
the variant's `scheme`) is `nessie://auth/callback` or
`nessie-family://auth/callback`. The shell publishes it as `authCallbackUrl`;
the admin's `nativeAuthRedirectUri()` asks for it and names it as `callbackUrl`
in `nessie:external-auth`; the auth session waits for exactly that, and a page
naming none (live web before this deploy) gets `nessie://` as before. The API
registers `familyNativeSignInRedirectUrl()` (from `INTERFACE_NATIVE_APP_SCHEMES`
in `@nessie/schemas`) beside the family web sign-in. An own-scheme callback the
OS opens the app with is queued too.

**The family app is the family address.** The page skips the host lookup on the
shell's own origin, so the family app got basename `/` and the work sign-in.
The shell now publishes `app` (`family`); `nativeInterfaceApp()` gives the page
the family interface app (basename `/app`, family manifest) and the family
sign-in brand. iOS skipped nothing: its cached admin release read the pointer
at the host root, the family website, and fell into connection recovery; the
cache is now used only when the admin owns the origin. A new family's
`/family/setup` is an in-app route in the native shell, so it follows the
basename.

**Also:** `nessie:screen` accepts the family sections (`SCREEN_SECTIONS`);
recovery reloads stay under `/app`; the Android dictation keyboard opens its
own app's scheme; `build-android.mjs` follows the variant; the installer knows
`works.nessie.family`; the family app has its own iOS build number (26).

**Seen.** Simulator: build 26 loads the live address beside Nessie; the live
admin (pre-deploy) shows "not found" under `/app` with work tabs, the bug
fixed here. `nessie-family://auth/callback` resolves only to
`works.nessie.family`. Android emulator, Nessie installed: the family app
resolves `nessie-family://auth/callback` alone, receives it and its page
answers it ("Sign-in expired", no pending sign-in). Devices: iPhone and iPad
have 0.1.3 (26).

### Wave 2: Supervisor outcomes

Branch `family/w2-outcomes`, built on Maxis. The rule is
[the safeguarding review](../../standards/safeguarding-review.md); checks are in
[focused gates](../../testing/focused-gates/family-outcomes.md).

**Names.** Outcome `SupervisionOutcome` (`nothing`, `tell_supervisor`,
`safeguarding_review`), kinds `SUPERVISOR_CONCERN_KINDS` (`safety`, `distress`,
`guidance`, `rule_workaround`), in `@nessie/schemas` `supervision-outcomes.ts`.
Tables `supervisor_concerns`, `safeguarding_cases` (partial unique index
`safeguarding_cases_open_thread_key`), `safeguarding_case_events`,
`supervision_check_failures`; column `users.safeguarding_reviewer`. Alert kinds
`supervisor_concern`, `safeguarding_case`. Jobs `supervisor.concern.deliver`,
`supervisor.concern.push`. Preference `supervisorAlertKinds`.

**The judgement** rides on the completion review (`CompletionReviewOptions.supervision`,
`worker/src/run/supervision-judgement.ts`), set by run setup only for a
supervised member (`RunContext.supervision`, `run-supervision.ts`); Jev is not
asked. Recorded in `completeRunExecution`, or by the failure path.

**The seam.** `supervisorsMayReadThreadWhere` in
`buildSupervisedConversationThreadWhere`; `listSupervisedMemories` filters by
thread. Writers in `@nessie/team-admin`: `supervision-judgements.ts`,
`supervisor-concern-delivery.ts`, `safeguarding-review.ts`.

**Routes and pages.** `GET /api/safeguarding/cases`, `…/:caseId`,
`…/:caseId/conversation`, `POST …/:caseId/decision`. Admin:
`/admin/advanced/safeguarding` and `/:caseId` (namespace `safeguarding`), the
reader as a page at `/admin/people/:userId/conversations?conversation=`
(`supervisedConversationPath`), and Settings › Notifications › Supervised
members. The flag is set with `pnpm --filter @nessie/api safeguarding:reviewer`.

**For later tranches.** Member rules: pass the member guidance to the reviewer
(`SupervisionReviewInput` has no field for it yet). Parents and Home: map
`supervisedConversationPath` to the family's own screen, show the bell rows in
the family interface, and pass the reader an `alertSettingsPath`. The
supervision layer's "When a supervisor should know" now says the platform
decides after each reply (`assistant-instructions.ts`).

### Wave 2: Member rules

Branch `family/w2-rules`, built on Maxis. The rule is
[member agent rules](../../standards/member-agent-rules.md); checks are in
[focused gates](../../testing/focused-gates/family-rules.md). Closes the open
items on the child addendum, the supervision layer and a child's calendar.

**Names.** Settings `member.agentRules` (`MEMBER_AGENT_RULES_SETTING_KEY`,
person scope, team id → `{ guidance, hours, allowedAgentIds }`) and
`supervision.teamGuidance` (`SUPERVISED_MEMBERS_GUIDANCE_SETTING_KEY`, team
scope, `{ lines }`); no table. Contract in `@nessie/schemas`
`member-agent-rules.ts` (`GuidanceLine`, `AgentHours`, `applicableGuidance`)
and `agent-hours.ts` (`agentHoursState`, `agentHoursAwayLine`). Reads and
writes in `@nessie/team-admin` (`readMemberRunRules`, `addGuidanceLine`,
`updateGuidanceLine`, `removeGuidanceLine`, `setMemberAgentHours`,
`setMemberAllowedAgents`, `agentsRefusedToMember`), standing
`resolveSupervisionStanding` (moved there). Column
`runs.member_instructions_snapshot`. Audit `member.guidance.*`,
`supervision.guidance.*`, `member.agent_hours.updated`,
`member.allowed_agents.updated`.

**Routes.** `GET|POST /api/people/:userId/guidance`, `PATCH|DELETE …/:lineId`;
`GET|POST /api/supervision/guidance`, `PATCH|DELETE …/:lineId`;
`GET|PUT /api/people/:userId/agent-hours` and `…/allowed-agents`;
`guidanceForYou` on `GET /api/channels/:channelId/supervision`. Assistant tool
`member_guidance_add`.

**For a screen.** Import from `admin/src/components/features/member-rules/`:
`MemberAgentRulesPanels`, or `MemberGuidancePanel`, `AgentHoursPanel` and
`AllowedAgentsPanel`, each taking `{ member: { userId, name } }`. Hooks in
`admin/src/facades/member-rules/hooks.ts`. Words: `settings` and
`family-shell` → `memberRules.*`, chosen by `useMemberRulesCopy`.

**Bent.** Nessie has no team time zone, so hours carry their own
(`timeZone`), filled from the admin's device. The away line is posted only
when the member wrote the message that started the run; a wake or trigger
outside hours posts nothing. The age is the band, read as "8 to 9".

### Wave 2: Me

Branch `family/w2-me`, built on Maxis. Rules in
[person settings](../../standards/person-settings.md); gates in
[family Me](../../testing/focused-gates/family-me.md).

**Two personal-only settings, for every team.** `person.colour`
(`PERSON_COLOUR_SETTING_KEY`, one of `PERSON_COLOURS`: orange, blue, green,
violet, pink, sun) and `person.formOfAddress` (`FORM_OF_ADDRESS_SETTING_KEY`,
one line of up to 60 characters), in `@nessie/schemas` `person-settings.ts`.
Nothing existing did either: the memory card's `form_of_address` slot is
learned, not set. The writer and `PUT /api/settings/scoped/:key` now consult
one list, `personal-only-settings.ts`, which also holds
`calendar.teamVisibility`; the route also refuses a `userId` naming anybody
else. Readers `readPersonColours` and `readFormOfAddress` (`@nessie/team-admin`)
share `readPersonalSettingRows` with the calendar visibility reader.

**Who reads them.** The team's week gives each person on the roster `colour`
(null for none). A run sets up `loadFormOfAddress` for the person whose
authority it carries and `buildModelPrompt` adds one system sentence behind
the clock (`worker/src/run/execute/form-of-address.ts`).

**Admin.** `usePersonSettings`, `useSetPersonColour`, `useSetFormOfAddress`
(`facades/person-settings/`); one `PersonColourChoice` and one
`FormOfAddressField` (`components/features/person-settings/`), drawn by
Settings › Profile (`PersonSettingsSection`, seven languages) and Me. The
picture's save moved from `AvatarPanel` into `useMyAvatar`
(`facades/auth/avatar.ts`), which both call; a portrait is drawn to PNG and
saved through it. No route writes a name, so Me shows it, as Profile does.
The palette is `--person-<name>` in `styles.css`: an edit outside this
tranche's folders, made because the work doorway needs the swatches too.

**Me** (`admin/src/family/me/`): picture card, colour, what helpers call
you, language (`useLocalization`), email and calendar (`ConnectionsCard`, with
`CalendarVisibilityChoice`), and the account card (the existing `TeamSwitcher`
for somebody with a work team, Sign out). `viewer.ts` holds the one
supervised-member check (`showsOwnConnections`). Calendar: `personColours`
uses the chosen colour, else the family's turn, skipping chosen colours.
Journey: `FAMILY_ME_EVIDENCE_DIR=… pnpm --filter @nessie/admin test:e2e:family-me`.

### Wave 2: Lists

Branch `family/w2-lists`, on Maxis. Gates: [family lists](../../testing/focused-gates/family-lists.md).

**Routes.** `/family/lists` (every list; wider than a phone it opens the first,
Shopping) and `/family/lists/:boardId` (one list; `splitInline` beside the
lists at 1280, its own screen at 390). New list, the item sheet, Rename,
Remove and Clear ticked are dialogs over the page.

**What a list is.** A board of the family project (`findTeamMainChat(...).projectId`,
`useProjectBoards`); `orderFamilyLists` (`lists/list-model.ts`) puts
`findTeamLists`'s Shopping and To do first. An item is a ticket from
`useBoardTasks`, ticked when it sits in a done-category column. Add is
`useCreateTask` onto the board; a tick is `useMoveTask` into the first done
column and an untick back to the first other column, drawn at once
(`PendingTicks`) and put back on a refusal with one line, its error claimed
(`claimError`) so no toast repeats it. The sheet uses `useUpdateTask`,
`useAssignTask` and `useStartTaskUpload`; Remove archives the item. Clear
ticked waits for ticks in flight, then `useArchiveDoneTasks` for the board.
New list is `useCreateBoard` copying To do's two columns; Rename and Remove
list are `useUpdateBoard` and `useRemoveBoard` (`delete`), parents only here,
never for Shopping or To do. People: `useTaskAssignees`, colours from the
Calendar's `personColours`.

**Dated items.** The Calendar's Add creates on To do (`useFamilyLists().toDo`),
closing the Calendar's open item; every list shows an item's day.

**From a photo.** The camera on Shopping uploads the picture, opens the hired
`basil` helper's conversation or the person's own assistant's home, sends it
with one prepared line (`useSendMessageToThread`) and opens
`familyConversationPath`.

**Live.** The family frame mounts no work shell, so the page joins the tab's
activity socket itself (`useAgentRealtime({})`), as the work board does.

**Server, universal.** `POST /api/tasks` now publishes `task.updated`; board
create, rename and remove and a non-empty archive-done publish `board.updated`
through one helper, `repaintProjectBoards`. `BoardRecord` gains optional
`createdAt`, which `findTeamLists` needs and the boards read had dropped. No
endpoint, table or column.

### Wave 2: Helper tools

Branch `family/w2-helper-tools`, built on Maxis. Rules in
[Nessie recruits → Access](../../standards/nessie-recruits.md#access),
[global agents](../../standards/global-agents.md#bounded-ordinary-agent-project-collaboration)
and [the team calendar](../../standards/team-calendar.md#an-agent-reading-the-week);
gates in [family helper tools](../../testing/focused-gates/family-helper-tools.md).

**Access.** `NESSIE_RECRUIT_ACCESS` (`lists`, `calendar_read`,
`calendar_write`, `browser`, `email_read`) and `NESSIE_RECRUIT_ACCESS_TOOLS`
in `@nessie/schemas`; `NessieRecruit.access` names a recruit's. Basil:
lists, calendar_read, browser. Tick: calendar_read, calendar_write, lists.
Clip: browser, email_read. Tutors and the Sales Director: none. Basil and Tick
also keep `knowledge` (their notes). Shelf: `access[].canGrant`. Hire:
`POST /api/recruits/:key/hire` `{ access }`, granted after the hire by
`grantConfirmedRecruitAccess` (`api/src/services/nessie-recruit-access.ts`).
Later: `PUT /api/recruits/agents/:agentId/access/:access` `{ enabled }`. One
`access` setup row each. No table, column or setting.

**List tools.** Nothing new: the lent board tools already worked for an
ordinary agent with an explicit allow, in a project conversation, including a
person's own chat with it (`Team.projectId`). What was missing was the allow,
which `lists` now grants.

**Team week.** `readTeamCalendarWeek` moved to `@nessie/team-admin`;
`calendar_events_list` takes `scope: "team"` (`team-week-read.ts`).

**Family screen.** Add asks first, listing the access in family words; each
helper card shows "What … may do" with a switch for whoever may change it
(`HelperAccess.tsx`). Work: the shelf lists the access before Hire, Getting
started has a switch per access, in all seven languages.

**Bent.** Add is now every grown-up's in the family screen (`!supervised`), as
the server always allowed; Rename and Remove stay parents'. This settles the
two open items about Basil's lists and the helpers' week.
