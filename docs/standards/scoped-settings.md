# Settings — one cascade, and a lock a person can see

Authoritative standard, written in the shape [`AGENTS.md`](../../AGENTS.md)
uses for the rest: `AGENTS.md` carries the one-line invariant and points here;
**this file is the rule**.

- **A setting that exists at more than one level goes through the one
  cascade.** `ScopedSetting` (`@nessie/runtime` `scoped-settings.ts`) resolves
  organisation → team → person: the most specific value wins, and the walk
  stops at the first level marked `locked`. Cascading resolution was bespoke
  four times over before this — budgets most-specific-first with `unlimited`
  stopping inheritance, policy rules deny-first over seven scopes,
  `Team.callProvider` a bare column with no organisation default, and the cloud
  browser resolving organisation-first with the ordering hardcoded where no
  owner could see or change it. A fifth hand-rolled ordering is the defect, not
  the pattern.
- **A setting that exists only at the person level is not this cascade's.**
  Theme, text size and the navigation style (Classic or Tree) live on
  `User.preferences` and are written through `PATCH /api/auth/me/preferences`:
  account-level, following the person into every organisation, with nothing
  above them to lock or inherit. `ScopedSetting` rows carry an organisation on
  every row, which is the wrong shape for a choice that must not flip when a
  person switches team
  ([the reasoning](../done/2026-09-05-organisation-custom-theme.md)). The day
  such a setting gains an organisation or team level, it moves here.
- **An installation-wide default sits above the cascade, in its own table.**
  `ScopedSetting` rows carry an organisation on every row, which the
  installation has none of, so a default the instance operator sets for every
  organisation is one `InstallationSetting` row (`installation_settings`, no
  tenant column, written only by `User.superAdmin`) under the same key. It is
  composed in front of the cascade, never beside it as a second ordering: its
  lock is the answer for everybody, otherwise the organisation-and-team walk
  answers and the installation's value fills in where nothing below set one,
  and the answer names `installation` as where it came from. The simple model
  choices are the one such key today
  ([model availability](inference-model-availability.md#simple-model-choices));
  no generic installation-settings route exists.
- **A lock may carry no value.** A row that sets only `locked` pins whatever
  resolved above it. That is how a setting whose value lives in its own table —
  the cloud browser's credential rows — is governed by this cascade instead of
  a second one, and it is why `value` is nullable rather than required.
- **`isLockedAbove` is strictly above.** A level is read-only exactly when a
  level *above* it locked the key, so the locking level still edits its own
  value and a lock never binds upwards. Neutralising the lock fails four of the
  six resolver tests.
- **The lock is visible where it binds.** `ScopedSettingGate` keeps the control
  on screen — hiding it would leave a person wondering where their browser came
  from — greys it, makes the subtree genuinely `inert` through a ref rather
  than `pointer-events-none` alone (which still lets a keyboard user tab into a
  control they cannot operate), and says which level decided. Offering an edit
  the server will refuse is the failure this replaces. The same treatment for
  a control that is another role's rather than another level's — the
  shared cloud browser account shown to a member — is `InertGate`, which
  `ScopedSettingGate` is built on, so there is one greyed-and-says-who look.
- **A setting with levels is one page for everybody; a team's page only
  summarises it.** The Organisation pages whose data exists at the
  organisation and at each team — AI models, Company connections and Access
  keys — each show the organisation's value and the working team's together,
  on one page, with no choice of whose to show. A page that also has a
  person's own level is still one page: Security shows a person's keys,
  programs and devices to everybody and adds the organisation's parts for its
  administrators, with no personal and organisation copies to switch between.
  Appearance does the same for the agent portrait style: its Agent portraits
  tab is the working team's style and, for an owner or admin, the
  organisation's under it. Whoever may change a level changes
  it in place; anybody else reads what is in force and is told whom to ask
  (`AdministratorContact`: the owners and admins among the people the viewer
  already sees, `useAdministratorContacts`, and the role alone when none is in
  their team). The working team is the session's (`useSessionTeam`): another
  team's settings are reached by switching team, never by naming a team on
  the page or in its address — an older link's `?scope=` is ignored. Who a
  new item is for, where a page creates one, is a field of the item (Access
  keys' "Available to": only me, a project, this team or the whole
  organisation).
  People follows the same rule for its two rosters: the page is the working
  team's people, and whoever administers the organisation gets the whole
  roster as one more tab, Everyone (`?tab=organisation`), never a choice of
  another team. Pending invitations (`?tab=pending`) and Automatic team access
  are tabs with or without a team roster: the organisation's for whoever
  administers it, the team's otherwise. It reads one route for both (`GET /api/v1/identity/people`, the people
  read model in [team-model.md](team-model.md)) and each roster action sends
  the working team as
  `?team=`. A team's page never re-implements a setting: its Overrides tab,
  drawn for the working team, reads each value at the team level and shows
  where it comes from and who locked it as chips — "Set by organisation",
  "Set by this team", "Locked by organisation", "Locked by this team", from
  the same `setAtScope` / `lockedAtScope` answer `ScopedSettingGate` greys a
  control from — each row opening the owning page
  (`team-setting-doorways.ts`); another team's tab says to switch to it.
- **The team level must actually reach the person.** A personal surface passes
  the session's team down, or the middle of the cascade is invisible there and
  somebody whose team locked a setting connects an account their team's work
  then never uses. The team id is never taken on the caller's word: an
  unverified one would let any member probe whether an arbitrary team has
  locked a key, so only a team the caller belongs to is used, and anything else
  is dropped rather than refused — the personal answer is still a real answer
  without it. `writeScopedSetting` cannot make that check itself, because a
  person may be in several teams; the route makes it where the team is known.
- **Scopes are the three people work in.** The model is Organisation → Team →
  Project — see [team-model.md](team-model.md) and `secret-precedence.ts`'s
  `SECRET_SCOPE_ORDER`, which follows the model rather than the
  `Team.projectId` foreign key (that FK currently inverts the direction; see
  team-model.md for the schema-vs-model gap). Budgets cascade through all
  three following the model; settings walk *past* projects, not through
  them — the resolver here is organisation → team → person. Adding a project
  tier to settings later is a scope value and a resolver step, not a redesign.
- **A cascade with its own storage still states the rule once.** Secrets do not
  live in `ScopedSetting` — a `Secret` row carries a vault reference and grants
  that a settings value has no place for — but they resolve by this same
  sentence, over organisation → team → project → personal, with the same
  `locked` semantics and the same greyed-out-and-say-who treatment below a
  lock. The rule is written once as a pure function in `@nessie/schemas`
  `secret-precedence.ts` and consumed by both the screen and
  `POST /api/v1/workflows/secrets`, because the failure this standard exists to prevent is
  two orderings, not two tables. See
  [docs/secret-management-spec.md](../secret-management-spec.md) → "Scope".
- **Authorship mirrors the routes a person's buttons already call.** The
  organisation and its teams are owner-or-admin; a personal setting is the
  person's own. Teams carry no `organization_id` of their own — tenancy runs
  through their project — so the FK cannot prove tenancy and the service must.
- **A selected person is an exception with a named key, not a generic reader
  capability.** `GET /api/v1/workflows/settings/scoped` ordinarily resolves personal
  settings only for its caller. A registered administrator-authored key may
  name one active local member for a personal-scope read when the same live
  organisation-administration authority required by its write is present. The
  route rejects a target on every other key, mixed-key request, and scope, so
  a policy control cannot turn into an arbitrary member-settings browser.
- **The administration standing is decided once, on the server.** An
  administrator-authored key (today the AI-on-own-computers policy) is read
  and written only with organisation-administration standing:
  `resolveOrganizationAdministrationAccess` answers from the sign-in
  provider's live capability on a bound organisation, and from the local
  owner or admin role on an unbound local install. Scoped-settings registration
  passes the API instance's `uoaAssuranceResolver` through `rosterDeps`, just as
  organisation routes do. The live UOA request must use the signed-in person's
  original assurance; when that assurance cannot be recovered, the route returns
  503 without making an upstream request or granting access from a stale local role. A live
  UOA member receives 403 even when the local role still says owner.
  `/api/v1/identity/organizations/current`
  answers with that same resolver, so the admin reads the one status through
  `useOrganizationAdministration` (`admin/src/facades/organization/hooks.ts`)
  and never re-derives it from roles — a second derivation is how a local
  admin would be refused a setting the route lets them change. A doorway into
  such a setting follows the same answer: without the standing it is greyed
  and says who holds it.

- **A fixed team fact may live here without being editable here.** A team's
  interface (`team.interface`, `work` or `family`) is a team-scope row written
  once, when the team is created, by `writeTeamInterface`
  (`@nessie/team-admin` `team-interface.ts`) and read by `readTeamInterface`.
  `writeScopedSetting` and `PUT /api/v1/workflows/settings/scoped/:key` both refuse the key
  at every scope, so no organisation or personal row exists and the team's row
  is the whole cascade's answer; no row means `work`.

- **A personal choice nobody else may set is a key with one level.** What a
  person's team sees of their calendar (`calendar.teamVisibility`) is written
  only at the personal level and never locked: `writeScopedSetting` throws
  `PERSONAL_SETTING` for any other level or a lock, the route answers 400
  `SETTING_PERSONAL_ONLY`, and its reader reads the personal row alone, so no
  organisation or team value can widen it. Its default is in code (only busy)
  and an unreadable value means nothing. See
  [the team calendar](team-calendar.md). A person's colour (`person.colour`)
  and what agents call them (`person.formOfAddress`) are the same kind of key.
  All three are listed once, in `@nessie/schemas` `personal-only-settings.ts`,
  which the writer and the route both consult; the route also refuses a
  `userId` naming anybody but the caller
  ([person settings](person-settings.md)).

- **A key with every level may still refuse a lock.** A person's time zone
  (`clock.timeZone`) is set at the organisation and team as a default and at
  the person as their own, and resolves through this cascade like any key;
  `timeZoneSettingRefusal` refuses a lock at every level, because a zone says
  where somebody keeps time, and refuses `followsDevice` above the person
  ([person settings](person-settings.md#time-zone)).

- **A write is audited, never the value.** `PUT /api/v1/workflows/settings/scoped/:key`
  (`api/src/routes/scoped-settings.ts`) emits `setting.scoped.written` with
  which scope and level the write landed at and whether it was locked; the
  value itself is not put in the metadata at all, and audit metadata is
  redacted by key regardless, so a later audit reads policy, never the setting.

Plan, rationale and as-built deltas:
[`docs/plans/2026-09-03-scoped-settings.md`](../plans/2026-09-03-scoped-settings.md).
