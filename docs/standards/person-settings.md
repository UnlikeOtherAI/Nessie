# A person's colour and what agents call them

Authoritative standard for two choices every person makes about themselves,
in any team. Family draws them on its Me page; they are capabilities of every
team ([family build contract](../plans/2026-11-17-family-teams/build.md)).

A person's name and picture are not here: they belong to UnlikeOtherAI's
identity service and are read and written through it
([team model](team-model.md)). The picture is saved by the one hook
`useMyAvatar` (`admin/src/facades/auth/avatar.ts`), which Settings › Profile
and the family's Me page both call. A portrait chosen on the Me page is drawn
to PNG and saved through it like any photo: there is no second kind of avatar.
No route writes a person's name, so both pages show it and neither edits it.

## Two settings, each the person's own

| Setting | Key | Value | No row |
| --- | --- | --- | --- |
| Colour | `person.colour` (`PERSON_COLOUR_SETTING_KEY`) | one of `PERSON_COLOURS`: `orange`, `blue`, `green`, `violet`, `pink`, `sun` | no colour chosen |
| Form of address | `person.formOfAddress` (`FORM_OF_ADDRESS_SETTING_KEY`) | one line of the person's own words, 1 to 60 characters, no surrounding space, no control or line-separator characters (`FormOfAddressSchema`) | nothing said |

Both live in `@nessie/schemas` `person-settings.ts`. Nothing existing did
either: the memory card's `form_of_address` slot is what an agent *learned*,
held by the memory service and never set by the person
([agent memories](agent-memories.md)), and no colour was stored anywhere.

- **Personal-only.** Both are person-scope `ScopedSetting` rows and nothing
  else, like what teammates see of a person's calendar. The one list of such
  keys is `personal-only-settings.ts` (`isPersonalOnlySettingKey`,
  `personalOnlySettingRefusal`). `writeScopedSetting` throws
  `PERSONAL_SETTING` for an organisation or team row or a lock and
  `INVALID_SETTING_VALUE` for a value the key's schema refuses;
  `PUT /api/settings/scoped/:key` answers 400 `SETTING_PERSONAL_ONLY` or
  `VALIDATION_ERROR` first, and also `SETTING_PERSONAL_ONLY` for a `userId`
  naming anybody else, an owner's included. The route always writes the
  caller's own row. `null` clears a value.
- **Read from the person's row alone.** `readPersonColours` and
  `readFormOfAddress` (`@nessie/team-admin` `person-settings.ts`, over
  `readPersonalSettingRows`, which the calendar visibility reader shares) read
  only person-scope rows of the organisation asked about. A row that does not
  parse is no value.
- **Per organisation.** A person-scope row carries its organisation, so one
  choice covers that organisation's teams; a family is an organisation with
  one team.

## Who sees the colour

The colour is shown to the people who already see the person side by side,
in the read that shows them, and nowhere else. Today that is the team's week:
`GET /api/calendar/team-week` gives each person on the selected team's roster
`colour` (`TeamCalendarPersonSchema`, null for none), whatever they show of
their calendar ([team calendar](team-calendar.md)), and the people a ticket
can be for: `GET /api/tasks/assignees` gives each `colour` too
(`AssignableUserSchema`), which the family's Lists draws. Nobody from another
team is in either read, so nobody's colour crosses the selected team. A later
surface that shows people side by side adds it to its own team-scoped read
through `readPersonColours`.

The palette is the `--person-<name>` tokens in `admin/src/styles.css`, the
same hue in every theme and both shells; four are the family logo's colours.
A surface with a person who chose none falls back to its own rotation: the
family Calendar gives the family's four in turn, skipping colours somebody
chose while any are left (`personColours`, `admin/src/family/calendar/week.ts`).
Lists draws its people through the same function, so a person has one colour
in both.

## How the form of address reaches the model

When a run is set up for a person (the human whose authority it carries,
`actorContext.actor` of type `user`), `loadFormOfAddress`
(`worker/src/run/execute/form-of-address.ts`) reads their row in the run's
organisation, beside recall. `buildModelPrompt` adds one system sentence,
`formOfAddressInstruction`, quoting the text as written. It sits behind the
clock, never in the cached anchor, because a shared agent works for many
people. A run acting for no person adds nothing. Code never reads meaning into
the text; it only bounds its shape. It is the person's own words about
themselves and restricts no reply.

## Doorways

- **Work:** Settings › Profile › How you appear (`PersonSettingsSection`), in
  every admin language.
- **Family:** Me (`admin/src/family/me/`), with the picture, language, the
  person's own email and calendar, and Sign out.

Both draw the one `PersonColourChoice` (round swatches, saves when pressed)
and the one `FormOfAddressField` (`admin/src/components/features/person-settings/`),
through `usePersonSettings`, `useSetPersonColour` and `useSetFormOfAddress`
(`admin/src/facades/person-settings/hooks.ts`). A person changes only their
own; a child can change theirs.

Gates: [family Me](../testing/focused-gates/family-me.md).

## Notices a person dismissed

`person.dismissedNotices` (`DISMISSED_NOTICES_SETTING_KEY`, `@nessie/schemas`
`person-notices.ts`) is the third personal-only setting here: the names of
one-time lines a person has dismissed, `{ notices: [...] }`, each a short
lower-case word, at most 32 (the oldest goes when a new one would pass that).
It is written through the ordinary `PUT /api/settings/scoped/:key` at
`scope: 'user'` and refused at any other scope or locked, like the two above,
so a dismissal follows the person to every device and nobody else writes it.
The server keeps the names and never reads them.

The one name today is `member-guidance` (`MEMBER_GUIDANCE_NOTICE`): family
Home's "Your parents have set some rules for helpers", shown to a member for
whom an agent follows guidance the team's admins wrote (`guidanceForYou` on
`GET /api/channels/:channelId/supervision`, asked for their chats with
helpers) until they press Got it. It never says what the rules are. It is a
dismissal record, not a capability of its own: it has no settings screen in
either interface, and the conversation notice that says the same thing under a
chat's header ([member agent rules](member-agent-rules.md)) is not dismissible.
