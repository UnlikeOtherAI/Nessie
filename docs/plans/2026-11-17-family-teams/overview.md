# Nessie Family

Status: stage 1 (plan, design, landing page and sign-up page) on branch
`t3/family-team-mode-design`. Nothing here is deployed.

Nessie Family is Nessie for a household: one group chat for the family, with AI
helpers in it for homework, shopping, calendars and paperwork. Parents can read
every chat their children have with a helper and tell the helpers how to
behave. It is the same platform as Nessie for work, with a different face, a
different agent catalogue and one new access rule.

## Table of contents

- This file: decisions, plans and usage, the family shell, what is reused,
  email and notes, the helpers, sign-up and the family site, build tranches,
  open decisions, what was verified.
- [Build contract](build.md): the rulings that shape the build, how a family
  is represented, the universal capabilities, waves and ownership, rules for
  every agent, and what each tranche left open.
- [As built](as-built.md): what each tranche built, with the names, routes
  and commands the next one needs.
- [Store listings](store-listing.md): draft App Store and Google Play text in
  English and Czech, privacy answers to confirm and age rating notes.
- [Parents and children](parents-and-children.md): roles, what a parent can
  read, house rules, child sign-in, safety and the legal checks before launch.
- [Helper instructions](helper-instructions.md): what each helper's
  instructions and skill are for, the Personal Assistant's household and
  child addenda, the supervision layer, how they were tested and what an
  editor must keep true.
- [Native apps](native-apps.md): the Nessie Family iOS and Android app as a
  build variant of the Nessie mobile app, its identifiers, the native
  capabilities families need, the tranches, what only Ondrej can do and how
  to build and verify it.
- [Mockups](mockups/): the app screens as self-contained HTML, the design
  reference for the build tranches.
- The family site's code: `web/src/family/`, served from `dist/_family`.

## What we learned from the products Ondrej named

- **OpenAI dots** (launched 29 September 2026). Each dot is an always-on agent
  drawn as a small cartoon character, named by its owner ("start with your
  primary dot, give it a name, and make it your own"), and brought into group
  chats from the start. It is sold to professionals at $100 to $500 a month,
  is not available in the EU or the UK, and has no family or parental
  features. The character and the group chat are what attract people; the
  price and the absence of parents are the gap.
- **Grok**. xAI's companions and its Kids Mode were rated unsafe for children
  by Common Sense Media in January 2026, and parents cannot read a child's
  chats there.
- **GPTeen** (`/Users/dictator/Projects/GPTeen`, `GPTeen-WEB`; `GPTeen-Parent`
  is empty). A tutor for ages 8 to 16 with seven personas, a parent API, QR
  device pairing and a Family plan at $9.99 a month. It had no parent-written
  rules, no alerts, no family chat, lists or calendars. We reuse its personas
  and its teaching method, its "children have no email, a parent connects
  their device" join, and its price point.

Nessie Family therefore leads with three things the others lack together:
helpers as characters a child recognises, a real family group chat with the
helpers in it, and parents who see and steer.

## Decisions

Rulings from Ondrej on 17 November 2026 are marked (ruling); the rest are
defaults taken in this plan.

1. **A person creates a family, and that is all they see (ruling).** Behind it
   there is one organisation with exactly one team, because UOA's structure
   needs both, but the organisation is never shown, named or managed. The
   family has one name. It is not a team inside a work organisation: a work
   organisation's owners and admins manage everything in it and share one
   people directory, which would put the children in a company's directory.
2. **A family has no address of its own (ruling).** No `<family>.nessie.works`
   and no team subdomain; thousands of families would exhaust what the
   on-demand certificates allow. Everything is on `family.nessie.works`: the
   website is the root and the app is the `/app` folder. They stay two
   components, the static site and the admin, and the web server routes
   between them. The organisation's slug is generated, never shown, and is
   refused by `/api/hosts/tls-check` so no certificate is ever issued for it.
3. **A family is made in the family app** (superseded 18 November 2026: the
   create dialog's third choice, "Family", is gone, and the work app makes no
   family; [two apps](../../standards/two-apps.md)). The family app asks for a
   name and nothing else.
4. **The kind is stored once, on the organisation.** `Organization.kind` is
   `work` or `family`, written at creation and never changed. It is Nessie's
   own extension data: UOA still owns the organisation, its team and its
   members. `/api/auth/me` exposes it on each membership so the admin can
   choose the shell before first paint.
5. **Parents are admins and children are ordinary members (ruling).** No new
   role system: a parent is an organisation admin (the first is its owner), a
   child is a member marked as a child, and any other grown-up (a grandparent,
   an aunt, an uncle) is an ordinary member.
6. **Three fixed plans from 9.99 a month, with top-ups (ruling).** See "Plans and
   usage" below.
7. **Family sign-up starts on the family website** and ends in the app's
   sign-in at `/app/login`. The site passes `intent=family` and the visitor's
   three answers; the app creates the family after sign-in. A person who signs
   up from nessie.works is asked nothing: the work app offers no family
   (superseded 18 November 2026, [two apps](../../standards/two-apps.md)).
8. **One navigation framework, two section lists.** The family shell is the
   existing shell given a different list of sections and a different theme,
   chosen by organisation kind. No second router, no second layout tree.
9. **Family helpers are Nessie recruits with an audience.** A recruit says
   whether it is for work or for families; the list and the hire both check
   the organisation's kind. A work team never sees a maths tutor and a family
   never sees the Sales Director.
10. **Parents read children's chats with helpers, read-only, and children
    are told.** This is a new access arm with its own standard. It does not
    extend to messages between people.
11. **English and Czech for now (ruling).** The family website and the family
    app are published in British English and Czech, not in all 41 languages.
    The website declares this in `web/src/i18n/site-languages.json`, which the
    translation check honours. The app does the same when the family shell is
    built: its new words live in a `family` namespace required in those two
    languages, and a family's language choice offers those two. Screens the
    family shell reuses from the work app are already translated.
12. **User-visible words change; identifiers do not.** In a family the product
    says family, parent, child, helper, list, safe and house rules. Routes,
    tables and code keep team, agent, board and secret.

## Plans and usage

Ondrej's ruling: fixed plans, starting at £9.99, $9.99 or €9.99 a month for a
family.
Two adults are always included; every further adult is a seat at £1, $1 or €1
a month on top. Children are free (ruling). A plan must cover what the family's helpers cost in tokens
plus 30%. When a
family's usage goes past that, they are told they are using it a lot and need
a bigger plan. Credit top-ups are offered as they are for work teams.

How this plan reads the rule: a plan priced P covers model cost up to
P ÷ 1.3 in a month (about £7.68 on the £9.99 plan). Reaching it does not charge
anything by itself.

- **Before the limit.** At a threshold UOA sets, parents see one reminder
  below the screen bar: the family is close to what its plan covers.
- **At the limit.** Helpers stop answering until a parent moves to a bigger
  plan or adds a top-up. Messages between people keep working, because they
  cost nothing. Parents get the page with the two choices; children see a
  plain line that helpers are paused until a parent sorts it out.
- **Top-ups** are the existing UOA credit top-ups. A top-up is spent after the
  plan's own allowance.
- **Adult seats.** Parents and other grown-ups both count as adults. Inviting
  a third adult tells the parent it adds 1 a month before the invitation is
  sent, and the seat is charged from when that person joins, through the
  existing seat billing and its rule that an invitation is paid for before it
  activates. Children are free seats assigned by the family tariff.
- **Where it lives.** Tariffs, allowances, the 30% rule, currencies, trial
  length and top-ups are UOA's. Nessie renders what UOA says and stores no
  commercial state, as for work teams
  ([customer billing](../../standards/customer-billing.md),
  [payment admission](../../standards/payment-admission.md)).

### The plans (ruling)

Ondrej set the three plans on 17 November, after an earlier proposal of 9, 19
and 35:

| Plan | A month (£, $ or €) | Helper credit each month | For |
| --- | --- | --- | --- |
| Family | 9.99 | 9.99 | Everyday use: chat, lists, calendar, a homework session most days |
| Family Plus | 34.99 | 34.99 | Children on homework every day, the weekly shop ordered, paperwork chased |
| Family Max | 99.99 | 99.99 | A large, busy family with helpers working for everyone daily |

Ruled: credit is the equivalent of the money paid, so it differs by currency,
and everything above a plan is a top-up, automatic or by hand. The rest of
this list is how this plan applies those rulings:

- **Credit equals money.** Every pound, dollar or euro paid, for a plan, a
  seat or a top-up, becomes the same amount of helper credit in that
  currency. The 30% is in the rate: a helper's work is charged to the credit
  at its token cost plus 30%. A family paying in pounds therefore gets more
  use than one paying the same number in dollars, in line with what they paid.
- **Plan credit does not roll over.** It resets each month. Top-up credit
  stays until it is used, and is spent after the plan's.
- **Moving up.** Changing plan mid-month charges the difference and adds the
  difference in credit at once. Moving down takes effect at the next renewal.
- **Top-ups on every plan.** By hand (5, 10 or 20), or automatic: an amount
  the parent chooses (ruling), added each time credit runs out, up to a
  monthly limit the parent sets, with a notice each time. Above Family Max
  there is no bigger plan, only top-ups.
- **A nudge, never a switch.** If a family's top-ups in two months running
  cost more than the next plan would have, a parent is told the next plan is
  cheaper. Nothing changes plan by itself.
- **Extra adults** are 1 a month each on every plan, and that 1 is credit too.

The landing page shows all three plans. `mockups/j-plans.html` shows them in
the app.

Not yet decided: whether a currency follows the billing region or the
visitor's country.

## The family shell

Eight sections on the web, four tabs plus More on a phone
(`mockups/a-home.html`, `mockups/d-phones.html`):

| Section | What a person does there | Built on |
| --- | --- | --- |
| Home | Today's calendar, the shopping list, to-dos, what helpers did, and for parents a card per child | New page reading existing APIs |
| Chat | The family chat, chats between people, chats with helpers | Channels, direct messages, agent homes |
| Lists | Shopping, to-dos, chores | Boards and tasks, drawn as lists |
| Calendar | Everyone's week | Each person's connected calendar plus dated tasks |
| Notes | Family notes everyone shares, and each person's own | Documents: a family space and a personal space |
| Helpers | The family's helpers and the store | Agents page and Agent Store recruits |
| Safe | Shared logins and documents for parents | Secrets cascade and Documents |
| Parents | Each child's chats, house rules, helpers and hours; members; plan | New, see [parents and children](parents-and-children.md) |

Children do not get Safe or Parents, and their Home shows their helpers
first. Other grown-ups do not get Parents; whether they open the Safe is a
parent's choice per person, off by default.

Everyone, children included, has a **Me** page: their picture (one of the
family's portrait style, or a photo), their colour, what helpers call them and
their language (`mockups/i-people.html`). A picture and a name are profile
data, so the page writes them through UOA, as the work profile page does; the
colour and the form of address are Nessie's own.

Where the switch happens:

- `admin/src/providers/useSectionFeatures.ts` picks the section list from the
  selected membership's organisation kind. The family sections are declared
  beside `NAV_ITEMS` in `admin/src/navigation/nav-items.tsx` and use the same
  route registration, `useOpenRoute` and screen-bar descriptor, so the phone
  tab bar and the native wrappers follow without their own code.
- `admin/src/providers/ThemeProvider.tsx` sets `data-shell="family"` on the
  document; `admin/src/styles.css` gains one `[data-shell="family"]` block of
  tokens (paper background, larger radii, the four logo colours). Colours stay
  tokens; no component hard-codes one.
- Work-only sections (Clients, Finance, Dev, Projects, Workflows, Computers)
  are not registered for a family. Their URLs redirect to Home through
  `useRedirect`.
- Nothing switches between a work team and a family: Nessie Family and Nessie
  for work are separate apps with the same sign-in (ruling of 18 November
  2026, [two apps](../../standards/two-apps.md)). The family app lists only
  families, the work app only work teams, and a family is made in the family
  app. The shell and theme follow the kind of the team the session is in.

Shared controls are reused, not forked: `TabBar`, `IdentityTile`, the composer,
`Dialog`, `RecipientBar`. A helper's character is its avatar image, so
`IdentityTile` draws it everywhere an agent appears.

### Chats

A family says "chat", never "channel". There are three kinds, in one list
(`mockups/b-chat.html`):

- **The family chat.** Everyone and the family's shared helpers. Created with
  the family; it cannot be left or deleted.
- **Group chats.** Any people and helpers, with an optional name: "Parents",
  "Summer holiday". Each is an ordinary private channel.
- **One-to-one.** A chat with one person, or with one helper.

Creating one is **New chat** at the top of the Chat list, on the web and on a
phone (`mockups/h-new-chat.html`): pick people, add helpers, name it if you
like. One person makes a one-to-one chat; several make a group chat. The same
dialog opens from a person's picture ("Message Dad") and from a helper's card
on the Helpers page ("Chat"). Anyone in a group chat can rename it, add
people or leave it; a child can add only family members and the helpers a
parent gave them. It calls the existing channel and direct-message routes.

## What we reuse and what is new

| Family need | Existing piece | New work |
| --- | --- | --- |
| Family chat and chats with helpers | Channels, DMs, reply threads, agent homes, mentions, attachments, push | Family wording; default "family" channel created with the organisation |
| A helper for everyone | Personal Assistant per member | Family blueprint text; child profile layer |
| Tutors and household helpers | Nessie recruits, platform skills, Agent Store UI | `audience` on recruits; nine recruits; store page in the family look |
| Shopping list, to-dos, chores | Boards, tasks, task checklists, ticket tools | A list rendering of a board; default boards "Shopping" and "To do" |
| Photo of the fridge to a list | Vision attachments, ticket tools | A skill for Basil; nothing in code |
| Placing the order | Cloud browser, login store, approval cards | Approval restricted to parents in a family |
| Everyone's calendar | Google Calendar connector and calendar tools | Week view; per-person choice of what the family sees; dated tasks as family events; Microsoft calendar |
| Email | Google and Microsoft connections, any other mailbox by IMAP | The connect step in setup |
| Family notes and personal notes | Documents, the knowledge tools helpers already hold | Notes page over a family space and a personal space |
| To-dos from Google or Microsoft | None | New connectors, after launch; Lists are Nessie's own |
| Shared logins (council, broadband) | Secret scopes: organisation, team, project, personal | A "Parents" project created with the family; Safe page over its secrets and documents |
| Family address book | DeepCRM people records | A simplified Contacts list; later tranche |
| Apps | App Store | Hidden from children |
| Parent sees child's helper chats | Thread access predicates | Guardian read arm (new standard) |
| Parent guides helpers | Scoped settings, admin-authored personal keys, agent prompt assembly | House rules store and run-time injection |
| Alerts to parents | `UserAlert`, web push, capability alerts | Model-judged "tell a parent" outcome |
| Fixed family plans and top-ups | UOA tariffs, trial, credits and top-ups | Family tariffs with a usage allowance in UOA; the two notices |
| Child sign-in without email | UOA identity | Managed child accounts in UOA, joined by a code |
| Inviting parents, grandparents, aunts and uncles | Email invitations, resend and revoke, seat billing | Family wording; the choice of parent, other grown-up or child; the seat notice |
| A child's own picture and name | Profile page, avatar upload, portrait generation | The Me page; a managed account may edit its own profile |
| Native apps | Tauri and mobile wrappers of the hosted admin | A separate Nessie Family app wrapping the same shell (later) |

## Email, calendars, to-dos and notes

Ruling (Ondrej, 17 November): connecting each person's email comes first,
Gmail or another provider such as Outlook and Hotmail, because the calendar,
to-dos and notes come with it. Family notes and personal notes, which are
documents, are part of the product.

- **Asked in setup.** Every parent and other grown-up is asked to connect
  their email and calendar as a step of setup, when they create the family or
  accept an invitation (`mockups/k-connect-notes.html`). They can skip it and
  connect later from Me. Children connect nothing in version 1.
- **Providers.**

  | Provider | Mail | Calendar | Contacts | To-dos |
  | --- | --- | --- | --- | --- |
  | Google | Exists | Exists | Exists | Not built (Google Tasks) |
  | Microsoft (Outlook, Hotmail) | Exists | Not built | Not built | Not built (Microsoft To Do) |
  | Any other address | Exists (IMAP and SMTP) | Not planned | Not planned | Not planned |

  Microsoft calendar is the one gap that blocks the calendar for a large share
  of families, so it is built with the Calendar page.
- **Whose it is.** A connected mailbox is its owner's and stays private:
  helpers read it only for that person, and a send is approved by them, as the
  [connected mailboxes](../../standards/connected-mailboxes.md) standard
  already requires. Nothing in a family widens that; a parent cannot read
  another grown-up's mail.
- **Calendar sharing.** Each person chooses what the family's week view shows
  of their calendar: everything, only busy, or nothing. Children's events and
  events for the whole family are dated items on the family's own list.
- **Notes.** A Notes section with family notes, which everyone reads and
  edits, and my notes, which only their owner sees. Both are documents in the
  existing store: one family space and each person's personal space. Helpers
  read and write them with the knowledge tools they already hold, under the
  asking person's access. Notes from Google Keep or OneNote are not imported.
- **To-dos.** Lists are Nessie's own boards. Reading Google Tasks or Microsoft
  To Do is a later connector.

## The helpers

Each helper is a recruit: instructions, a personality, one always-read platform
skill and a portrait. Families rename them.

The landing page and sign-up use the approved generated portraits in
`web/public/media/family/helpers/`. The shared `helper.tsx` renders the
128-square WebPs with explicit dimensions, a helper-coloured background and
localised alternative text when no visible name accompanies the portrait.
Hero images load eagerly; other portraits load lazily. The header and footer
use small generated Family logo lockups on both pages. Lossless WebP masters
and pixel-equality evidence live in `assets/family/`.

The app's portraits use the shared recruit hire path from
`t3/openai-agent-images` and `t3/team-agent-portrait-styles`: a family's
default portrait style is one preset ("Little Nessies"), and each recruit gets
its portrait through that path.

| Helper | Job | For | Source |
| --- | --- | --- | --- |
| Nessie | Family helper (each person's Personal Assistant) | Everyone | Personal Assistant blueprint |
| Digit | Maths tutor | Children 8+ | GPTeen `math-teacher` |
| Lingo | Languages tutor | Children 8+ | GPTeen `languages-teacher` |
| Atom | Science tutor | Children 8+ | GPTeen `science-teacher` |
| Sage | History tutor | Children 8+ | GPTeen `history-teacher` |
| Coach | Study coach | Children 10+ | GPTeen `study-coach` |
| Basil | Meals and shopping | Parents | New |
| Tick | Calendar keeper | Parents | New |
| Clip | Paperwork and renewals | Parents | New |

Tutors keep GPTeen's method: ask for the child's own step before helping, one
question per turn, never hand over a final answer, suggest a photo of the
homework when stuck. They drop GPTeen's ban on warmth and on remembering the
child; in Nessie Family a parent decides that with house rules.

Changes in code:

- `NessieRecruit` (`packages/team-admin/src/recruits/registry.ts`) gains
  `audience: 'work' | 'family'`, `for: 'everyone' | 'grownUps' | 'children'`
  and `minimumAge`; its portrait comes from the portrait work above. `listNessieRecruits` filters by the
  organisation's kind; `hireNessieRecruit` refuses a mismatch.
- `agentListingAudienceArms` (`packages/team-admin/src/agent-store/visibility.ts`)
  gains an organisation-kind condition, so published listings from work teams
  never appear in a family. Version 1 shows a family only Nessie's own
  recruits and helpers the family made.
- Each skill must fit the 24 KB content check as one bundle.

## Sign-up and the family site

Built in this stage:

- `web/src/family/`: the landing page (`/`) and sign-up (`/start`), with the
  approved helper portraits through one image component (`helper.tsx`).
- `web/src/site.ts`, `routes.tsx`, `entry-server.tsx`,
  `scripts/prerender.mjs`: the web package now builds two sites. The family
  site is a second tree, `dist/_family`, with its own canonical addresses and
  sitemap. Each document carries `data-site`; the dev server uses
  `VITE_NESSIE_SITE=family`.
- `infrastructure/docker/web-nginx.conf`: a `family.nessie.works` server block
  rooted at `_family`; the work site refuses `/_family/`.
- `api/src/services/tenant-host-parser.ts`: `family` is a reserved label, so
  no organisation can take the host.
- `web/e2e/family.mjs` (`pnpm --filter @nessie/web test:e2e:family`): landing
  on a computer and a phone, sign-up to the sign-in address, not-found.

The sign-up contract. The page opens:

```
https://family.nessie.works/app/login?launch=sso&intent=family
  &family=<name>&adults=<1-8>&children=<0-8>&help=<homework,shopping,calendar,paperwork,chat>
```

Still to build for sign-up (tranche 1): the admin served under `/app` on the
family host; `LoginPage` keeping these answers across the provider round trip;
and, after sign-in, creating the family and opening setup
(`mockups/e-onboarding.html`, steps 2 and 3). Until then `/app` answers
nothing.

### The preview that is live now

Since 17 November 2026 `https://family.nessie.works` serves an English-only
preview of the family website, built from commit `47ca26fb0b` of this branch.
It is separate from the normal deployment:

- Static files in `/srv/static/family.nessie.works` on the production host,
  served by the shared Caddy's `file_server` from one site block for
  `family.nessie.works` (with `tls force_automate`, as every one-label
  nessie.works host needs). No container was restarted; the block was added
  with a `caddy reload`. The Caddyfile as it was is kept beside it as
  `Caddyfile.bak-20261117T120441Z-before-family`.
- Every response carries `X-Robots-Tag: noindex, nofollow`. `/app` and
  everything under it answers 503 "Nessie Family is not open yet." until the
  app is routed there.
- No DNS record was added: the zone's `*` record already answers.
- It does not update itself. To refresh it, build on Maxis with
  `NESSIE_PRERENDER_LOCALES=en-gb pnpm --filter @nessie/web build` and replace
  the folder with `web/dist/_family` plus `web/dist/assets` and the three
  icons the pages use. The language menu lists languages that do not exist
  there yet.
- When the family site ships in the `nessie-web` image, the Caddy block
  becomes a proxy to that container and the folder is removed.

Still to do before the site can go live:

- Caddy: change the preview's `family.nessie.works` block to proxy to
  `nessie-web`, and drop `noindex`; extend
  `infrastructure/edge/tenant-hosts-probe.sh` with `family`.
- nginx: route `/app` on the family host to the admin. No translated address
  on the family site may be `app`.
- Add `https://family.nessie.works` to `NESSIE_LANDING_ORIGIN` so the region
  lookup answers it.
- Reserve the `family` organisation slug in UOA as well; it is reserved in
  Nessie only on this branch, not yet on `main`.
- Docs: a Nessie Family section on nessie.works/docs, per the product docs
  skill, in the PR that ships the first family screen.

## Build tranches

Each tranche is one coherent, independently verifiable piece. Fable designs
and writes prompts and skills; Opus implements.

1. **Foundation.** `Organization.kind` (migration, schema, `/me`), the Family
   choice in `CreateTeamDialog` and `POST /api/teams/organizations` with a
   generated slug, the kind carried through the provisioning ledger, the admin
   under `/app` on the family host (base path, sign-in redirect, refresh
   cookies, web server route), family organisations refused by the tenant
   host resolver and `/api/hosts/tls-check`, login intent carry-through, the
   "family or work" first-run question. UOA: family tariffs with allowance and
   top-ups, reserved slug.
2. **Family shell.** Section list by kind, `data-shell` theme, Home page,
   family wording namespace in English and Czech with the admin's translation
   check scoped to those two, child and parent gating of sections.
3. **Helpers.** Recruit audience, the nine recruits and their skills,
   characters as avatars, the Helpers page and store.
4. **People.** The People page with invitations for parents and other
   grown-ups, the adult seat notice, UOA managed child accounts and the device
   code, the setup steps for people, connecting email and choosing helpers,
   and the Me page.
5. **Parents.** Guardian read arm and its standard, transcript reader, house
   rules and their injection, hours, alerts.
6. **Lists and shopping.** List rendering of boards, default boards, photo to
   list, parent-only order approval.
7. **Calendar, Notes and Safe.** Week view with each person's sharing choice
   and Microsoft calendar; Notes over the family and personal spaces; Parents
   project and the Safe page.
8. **Launch.** Docs, Caddy and environment, legal sign-off, deploy. More
   languages when Ondrej asks for them.
9. **Native app.** A separate Nessie Family app over the same shell.

Tranches 2 and 3 depend on 1. Tranche 5 depends on 4. Tranches 6 and 7 depend
on 2. Tranche 1 needs the UOA changes agreed first.

## Open decisions, with the default taken

1. **The trial.** Default: the first week is free. The landing page says so.
2. **Open sign-up.** Default: families can sign up without an invitation,
   unlike work teams today.
3. **Messages between family members.** Default: private between the people
   in them; parents read only chats with helpers. The landing page FAQ says
   so.
4. **Minimum age.** Default: own sign-in from 8, set by a parent; tutors 8+,
   Coach 10+.
5. **Helper names and the word "helper".** Default: Nessie, Digit, Lingo,
   Atom, Sage, Coach, Basil, Tick, Clip; "helper" instead of "agent".
6. **Third-party helpers.** Default: none in a family for version 1.
7. **How a child signs in.** Default: a parent issues a code for the
   child's device and the child needs no email
   ([parents and children](parents-and-children.md)). The alternative is an
   ordinary invitation by email, which needs nothing new in UOA but excludes
   most children under 13.
8. **Font.** Default: Geist, as on nessie.works. A rounder display face would
   suit the characters; it needs a new dependency and coverage for 41
   languages.

## What was verified in stage 1

On Maxis (Windows, headless Chrome), at commit `5bd0a2398c` and again after
the copy change that followed it:

- `web/e2e/family.mjs` passes: landing at 1280 and 390 px with no sideways
  scroll, nine helpers, the phone menu, sign-up at both widths to
  `/app/login` with the expected parameters, and the family not-found page.
- `pnpm --filter @nessie/web typecheck` and `lint` pass.

`node scripts/lint-translations.mjs` and its tests pass with the family site
in English and Czech. The API test that lists reserved labels has not been
run.

### Website artwork verification hand-off

The artwork replacement was statically checked on Minis; no dependency install,
build, test suite or browser journey ran there. On Maxis, in a checkout of the
artwork branch with dependencies available, run from its root in PowerShell:

```powershell
$env:NESSIE_PRERENDER_LOCALES = 'en-gb,cs'
pnpm --filter @nessie/web build
$env:FAMILY_SCREENSHOTS = 'C:\BuildArtifacts\nessie\family-web-art'
pnpm --filter @nessie/web test:e2e:family
$env:VITE_NESSIE_SITE = 'family'
pnpm --filter @nessie/web dev --host 0.0.0.0 --port 5498 --strictPort
```

The build writes `web/dist/_family`. The journey starts its own family Vite
server on port 5497 and exercises landing and sign-up at desktop/phone widths.
The final command serves the family preview at `http://localhost:5498/`; inspect
`/`, `/start`, `/cs` and `/cs/zacit`. Inspect portrait loading, coloured tiles,
logo contrast, small-screen layout and the resulting screenshots.
