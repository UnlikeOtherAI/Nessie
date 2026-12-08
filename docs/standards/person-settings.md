# A person's colour, what agents call them and their time zone

Authoritative standard for the choices every person makes about themselves,
in any team, and for the time zone their agents read times in. Family draws them on its Me page; they are capabilities of every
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
organisation, beside recall. `buildModelPrompt` sends the value as a structured
profile field in a user-role message. It sits behind the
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

## Time zone

`clock.timeZone` (`TIME_ZONE_SETTING_KEY`, `@nessie/schemas` `time-zone.ts`)
is the zone a person keeps time in. Unlike the settings above it has every
level of the [scoped settings](scoped-settings.md) cascade: a person's own
row wins, else their team's default, else the organisation's, else UTC
(`DEFAULT_TIME_ZONE`). The value is `{ timeZone, followsDevice? }`, an IANA
zone the runtime knows (`TimeZoneNameSchema`); `followsDevice` marks a
person's zone the admin took from their device, and only a person's own row
may carry it. No level locks the key (`timeZoneSettingRefusal`, consulted by
`writeScopedSetting` and `PUT /api/settings/scoped/:key`): a zone says where
somebody keeps time, which nobody above them decides.

- **Not UnlikeOtherAI's.** UOA's profile (`self_identity` on `/org/me`) has
  a subject, name, email and picture and no zone. Its SCIM endpoint accepts a
  `timezone` attribute from an enterprise directory but exposes none, so the
  zone is Nessie's own extension data, kept per organisation like the
  settings above.
- **Automatic, never asked.** `DeviceTimeZoneBridge`
  (`admin/src/bridges/`), mounted once in the signed-in shell for work and
  family teams, saves the browser's zone
  (`Intl.DateTimeFormat().resolvedOptions().timeZone`) with
  `followsDevice: true` when the person has no zone of their own, and moves a
  zone that follows the device when the device's zone moves (travel). A zone
  the person chose is never changed by it. It says nothing; one write per
  device zone per session.
- **One source for working hours.** `person.workingHours` is a week of
  wall-clock hours in this zone (`WorkingWeekSchema`). Readers join the two
  through one rule (`workingHoursIn`, used by `readWorkingHours` and the
  admin): the person's own zone, else the zone an older row still carries
  (when the runtime knows it), else the team's or organisation's default,
  else UTC. The team's week, free-time finding and the Calendar tools see
  `WorkingHours` (`{ timeZone, days }`) as before, and the hours move with the
  person when their zone does. A machine's hours keep their own zone: a
  machine is not a person.
- **Both shapes, for this release.** Hours used to carry a `timeZone` of their
  own, and a reader from before this release needs it. So the week schema
  reads a row with or without it, and both writers (`WorkingHoursEditor`,
  `setOwnWorkingHours`) still store the zone the hours are in beside the week.
  The field only answers for a person with no zone of their own. A later
  release drops it once nothing reads it. Migration
  `20261208120000_person_time_zone` only copies: the zone an older row carries
  becomes the person's zone where they have none and Postgres knows it
  (`pg_timezone_names`); the hours keep their zone, and a zone Postgres does
  not know is left where it is.
- **Read through one reader.** `readTimeZone` / `readTimeZones`
  (`@nessie/team-admin` `person-time-zone.ts`) resolve everybody asked about in
  one query through `resolveFromRows`; a row that does not parse is no value,
  so the level above answers.
- **Where it is set.** Settings › Profile › How you appear › Your time zone
  (`TimeZoneField`): a native select whose first option, Automatic, follows
  this device; any other zone stays until changed. It saves when chosen. The
  zone select beside Your working hours on the Calendar
  (`WorkingHoursEditor`) writes the same setting. Owners and admins set the
  organisation's and the working team's defaults on Admin › Organisation ›
  Profile › Time zone (`TimeZoneDefaults`); the team's Overrides tab shows the
  team's value and opens that page. Page tools reach the native selects with
  `page_select`; paired apps use `nessie_calendar_time_zone_set` and read the
  zone in `nessie_calendar_availability_get` ([paired agents](paired-agents.md)).

### How the time reaches the model

A run keeps one zone (`loadRunTimeZone`, `worker/src/run/execute/run-clock.ts`):
the zone of the person whose authority it carries (`actorContext.actor` of
type `user`, as for the form of address), else its team's default, else the
organisation's, else UTC. A run acting for nobody, such as team-wide
scheduled work, keeps the team's default.

- **The clock line** rides behind the conversation, never in the cached
  anchor: `Current date and time: Tuesday 8 December 2026, 14:38 CET
  (Europe/Prague, UTC+1); exactly 2026-12-08T13:38:26.789Z, at run
  preparation. Times in this conversation are Europe/Prague time. Resolve
  relative and wall-clock times in Europe/Prague unless the person names
  another zone.` The exact instant stays so a short relative request never
  resolves into the past.
- **Every message is stamped.** Each turn's thread label carries its send
  time in the run's zone, with the zone as it read then: `[#a3f9c1 Tue
  2026-12-08 14:38 CET]`, `[in #a3f9c1 Tue 2026-12-08 14:38 CET]`
  ([reply threads](reply-threads.md)). The abbreviation, or the offset where a
  zone has none (`UTC+5:30`), tells apart the two instants one wall time names
  across a clock change. Messages that arrive while the run works carry the
  same label, and steers a stamp of their own. A stamp is the message's own
  time in the zone, so the cached conversation prefix matches run after run;
  when the person's zone changes, every stamp changes once, which costs one
  cache miss. In a shared room every message is stamped in the zone of the
  run's person, which the clock line names.
- **A long run is told again.** At the iteration top, after whatever else
  arrived, a run that last saw the time five minutes or more ago
  (`CLOCK_REFRESH_MS`) gets one more clock line appended at the end
  (`createRoundClock`, delivered with the run's arrivals). Appending never
  changes a prefix the provider already cached. A run resumed from its
  checkpoint is told at its first round.

Gates: `packages/schemas` `time-zone.test.ts`, the worker's
`run-clock.test.ts`, `prompt-history.test.ts`, `prompt-clock-schedule.test.ts`
and `prompt-conversation-threads.test.ts`, and the API's
`mcp-calendar-tools-db.test.ts` and `team-calendar-week-db.test.ts`. The
headless journey `pnpm --filter @nessie/admin test:e2e:person-time-zone`
(local only, never CI; set `TIME_ZONE_SCREENSHOTS` to a directory outside the
checkout) drives the real controls on a device in Prague: the silent device
write, choosing a zone and Automatic in Profile, a chosen zone the device
leaves alone, the Calendar's zone writing the same setting, and the
organisation's and team's defaults, at 1280 and 390 px.

### Rolling back

The release before this one reads only the zone the hours carry, so rolling
back to it needs the person's current zone written onto their hours first;
everything else stays (the `clock.timeZone` rows are ignored by the older
code). With the older release about to start and nothing writing settings:

```sql
UPDATE "scoped_settings" hours
SET "value" = jsonb_set(hours."value", '{timeZone}', zone."value"->'timeZone'), "updated_at" = NOW()
FROM "scoped_settings" zone
WHERE hours."scope" = 'user'::"SettingScope"
  AND hours."key" = 'person.workingHours'
  AND jsonb_typeof(hours."value") = 'object'
  AND zone."scope" = 'user'::"SettingScope"
  AND zone."key" = 'clock.timeZone'
  AND zone."organization_id" = hours."organization_id"
  AND zone."user_id" = hours."user_id"
  AND jsonb_typeof(zone."value"->'timeZone') = 'string';
```

Hours written by this release already carry the zone they are in, so the
statement changes only those whose person changed zone since.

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
