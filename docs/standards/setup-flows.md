# Setup flows — connecting something to Nessie

Some things only work after a person connects something that lives outside
Nessie: a computer, an AI app such as ChatGPT or Claude Code, a GitHub
account. Each of those is a **setup flow**. They are built from the same parts
and read the same way, so a person who has connected one thing knows how to
connect the next.

This standard exists because the first three were each built alone. Dev's
empty state was drawn in the dashboard's monospace type and looked like no
other screen. The Add a computer dialog told people to press a button the
shipped app does not have. Connecting an AI app was reachable only from Your
settings › Security, where nobody looks for it.

## The rules

1. **One home.** The steps, downloads, addresses and code fields of a setup
   flow live in exactly one place. Nothing else repeats them.
2. **Named doorways.** A surface that needs the thing but is not its home
   shows a `SetupDoorway`: what is missing, what it is, and one button that
   names the home (“Set up in Admin › Computers”). The button's label is the
   home's name as the menus spell it, so the person knows they are moving to
   another section. A doorway opens the home; it never opens a copy of the
   flow.
3. **The home leads with the steps for a first-time person.** Somebody who has
   connected nothing of their own reads numbered `SetupStep`s where the list
   would be. Things other people connected or shared do not count. Somebody
   who has connected one lands on their list, with the flow behind the
   header's one primary action.
4. **The flow is a dialog of steps a person would say out loud**, drawn with
   `StepStrip` and one `StepHeading` per step, in this order:
   1. Is the other side ready? (installed, open, signed in)
   2. Get a code or a link there.
   3. Enter it here.
   4. Nessie checks it and says what it found. The person confirms.
   5. Connected: what the thing may now do or reach.
   6. What next, where it is optional (share it, choose agents).

   A flow leaves out the steps it does not have; it never adds a different
   kind. Nessie waits with a spinner and confirms when the thing happened. A
   person is never asked to compare codes or fingerprints.
5. **Use the other side's own words.** A step that tells a person to press
   something in another program quotes that program's label exactly, in bold,
   and the label is checked against the shipped program in the same change.
   Nessie Computer's labels are in `executor/packages/executor-console/*-words.js`
   and its commands in `executor/src/cli-help-entries.ts`.
6. **Link the written guide where a person gets stuck.** The first step of a
   flow and every doorway carry one `GuideLink` to the thing's page on
   nessie.works. A help rail ends with the same link.
7. **Never show a default as a thing to do.** An address, a setting or a step
   that only matters to an organisation running its own server appears only
   there.

## The parts

All in `admin/src/components/shared/`.

| Part | What it is for |
| --- | --- |
| `SetupDoorway` | The screen a section shows while the thing it needs is not connected. Takes the thing's mark, a title, one or two sentences, the home (`place` as menu labels, `to`) and the guide. |
| `SetupStep` | One numbered step of a home's first-time guide. |
| `StepStrip` | Where a person is in a flow's dialog. |
| `StepHeading` | What one step of the dialog asks, and the one sentence that goes with it. |
| `GuideLink` | The link to the written guide, opening in a new tab. |
| `ExampleScreen` | A picture of the other program's screen, drawn so nobody mistakes it for this page. |
| `CodeInput`, `CopyField` | The code a person types here; the address or command they copy there. |

A doorway's `place` is composed from the menus' own translated labels (for
example `shell:navigation.admin` and
`shell:adminNav.adminNavigation.groups.computers`), never
typed again, so it cannot drift from the menu in any language.

## The homes

| Thing | Home | Flow opens with | Guide |
| --- | --- | --- | --- |
| A computer (Nessie Computer) | Admin › Computers, `/admin/computers` | **Add a computer**, or `?create=1` | `https://nessie.works/docs/executor-setup` |
| An AI app working as you (ChatGPT, Claude, Claude Code, Codex, any MCP client) | Your settings › Security › Programs | **Connect a program** | `https://nessie.works/docs/connect` |
| GitHub checks for a team | Admin › Apps and connections, the GitHub app | The app's own Connect | — |

Doorways today: Dev's dashboard and Failing CI. Add a row here when a new
thing can be connected, and a doorway wherever a person would otherwise meet
an empty screen.

## A first run

A first run is the few steps a person takes right after they arrive somewhere
new: the family's Setup (`admin/src/family/setup`, `/family/setup`) is the one
today. It gathers setup flows that already have homes; it never becomes a
second home for any of them.

1. **One step per screen, and each step is an address**
   (`/family/setup/<step>`), so Back and a reload stay on it. The root
   forwards to the person's next step. The step's own Back button returns to
   the step before; the screen header offers no Back somewhere else.
2. **Say where the person is**: "Step 2 of 4". The closing step is not
   counted, and a run of one counted step shows no count.
3. **Every step that can wait says "Do this later".** Continue records the
   step as `done`, Do this later as `later`; both move on.
4. **Remembered for the person, on every device.** The record is the
   personal-only setting `person.firstRun` (`@nessie/schemas`
   `person-first-run.ts`): each step's name and `done` or `later`, written
   through `PUT /api/v1/workflows/settings/scoped/person.firstRun` at `scope: 'user'`.
   Nobody else writes it, an owner or a parent included. A person who leaves
   comes back to the first step they have neither finished nor put off; once
   every step is passed, opening the run again starts at the first step.
5. **Who gets which steps is decided by who they are, never by what they
   typed**: in a family, the parent who made it (the organisation's owner)
   gets every step, anyone who joined by invitation gets Welcome, their own
   email and calendar, and Done, and a child (a supervised member) gets
   Welcome and Done.
6. **A step reuses the existing flow and its parts.** Email and calendar
   start the existing consent (`useAuthorizeCommsConnection`) or the existing
   mailbox form (`MailboxConnectionForm`); helpers are hired through the
   shelf's own hire; a section that owns a form provides it as a component,
   and the step places it and builds none (`FamilyInvitationsSlot` places
   the Parents section's `InviteGrownUpDialog` and `AddChildDialog`).
7. **One doorway to reopen it**: a card on Me (`SetupDoorwayCard`), "Finish
   setting up" while a step waits, "Go through setup again" once all are
   passed. `useSetupProgress` (`admin/src/family/setup/doorway.ts`) is what
   another screen reads to offer the same: family Home shows the card while a
   step waits.

### Coming back from a consent screen

Google's and Microsoft's consent screens return through
`GET /api/comms/connections/:provider/callback`, which lands on Settings ›
Accounts by default (with `connected` or `error` in the address). A step that
must come back to itself passes `returnTo` to
`POST /api/v1/comms/connections/:provider/start`: Setup's email step passes its
own address (`<origin>/<app folder>/family/setup/email`) and says "That account
didn't connect" when the address comes back with `error`. Settings › Accounts
passes nothing and keeps its behaviour.

The server keeps `returnTo` only when it sits under the selected team's own
app address (`api/src/services/comms/return-address.ts`). A family uses its
family address (`NESSIE_FAMILY_ORIGIN` + `/app`) when configured. A work team
can return to its registered `<organisation>.<base>/<team>` address, resolved
from the selected team's UOA binding. The shared admin origin
(`NESSIE_ADMIN_PUBLIC_URL`, both loopback spellings locally) continues to serve
flows started in the shared admin. The origin must match exactly and the path
must be the app's folder or inside it; credentials in the address are refused and a
fragment is dropped. Anything else is `400 RETURN_ADDRESS_REFUSED` before a
flow starts, so the callback is never an open redirect. The kept address rides
in the flow's server-held state row; the callback adds the outcome's query to
it. An installed app can instead pass its app identity and a random return
state. The provider still returns to the API's HTTPS callback. The API hands
only the outcome and that state to the app. The app finds the destination it
saved for the signed-in person and selected team. A successful grant opened
from a conversation returns there. A cancelled or failed grant returns to the
screen where it started, so the person can try again. See
[native links and consent](../navigation/native-shell.md#native-links-and-account-consent).

A work address the person meets anyway (an alert's
`/settings/accounts?tab=mail`) opens Me in a family
([navigation → Family shell](../navigation/overview.md#family-shell)).

## Words

- **Connect**, **add**, **code**. Never pair, enrol, executor, fingerprint or
  credential in body text. “Pairing code” is allowed only where it quotes
  Nessie Computer's own label.
- **Your machine** is the device Nessie Computer is installed on. **A
  computer** is that machine once it is connected and listed in Nessie.
- Name the thing, not the mechanism: “Studio Mac is connected”, not “pairing
  confirmed”.
- A refusal says what happened and what to do next, in one sentence each.

## Checking a flow

- Draw every step in a fixture and photograph it at 1280 and 390 px
  ([UI design skill](../../skills/ui-design/SKILL.md) §6). The Computers flow
  is `test:e2e:computers-home`; the doorways are `test:e2e:setup-doorway`.
- Read each quoted label against the shipped program before the change
  merges.
