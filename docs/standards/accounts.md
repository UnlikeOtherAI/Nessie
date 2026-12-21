# Accounts — one list, one grant, and access explained by the runtime's own checks

Authoritative standard, in the shape [`AGENTS.md`](../../AGENTS.md) points to:
`AGENTS.md` carries the one-line invariant and links here; **this file is the
rule**. Plan: [`plans/2026-09-26-admin-ux-overhaul.md`](../plans/2026-09-26-admin-ux-overhaul.md)
§6.7, §10.1, §10.2 and §10.13; as-built record in its build brief, "Phase 4:
accounts".

- **One read model, six stores, no second table.** An account is a login a
  person or the company holds at another service. `GET /api/v1/identity/accounts` projects
  the stores that already hold them — comms connections (Google, Microsoft,
  Slack), connected mailboxes, ticket tool connections, personal AI plans,
  cloud browser accounts at every level, and a person's own app connections —
  into one row (`AccountRecordSchema`, `@nessie/schemas` `accounts.ts`):
  service, account, owner, scope, status, capabilities, who may use it, and the
  actions the viewer may take. The projection is `api/src/services/accounts/`;
  a store's row builder is a pure function of the row it reads, so the list,
  an account's page and Check access describe one account the same way.
  Nothing it returns can carry a credential: no read joins a credential table.
- **One status mapper, five words.** `account-status.ts` turns every store's
  own status and health reason into Connected, Needs attention, Turned off,
  Not finished or Error, a sentence that says what to do, and the remedy as a
  code. A health reason is more specific than a status (an active AI plan out
  of quota needs attention), a provider's own error text is never the
  sentence, and an app connection's lifecycle goes through the App Store's
  own `deriveConnectionStatus`. Its unit test pins every value of every store.
- **An account is addressed `<kind>:<id>`.** The kind names the store
  (`comms`, `mailbox`, `app`, `tickets`, `ai-plan`, `browser`), so no read
  guesses which table an id belongs to; `computer:<id>` is accepted by the
  grant routes only. A person's own account opens at
  `/settings/accounts/<kind>:<id>`, a team's or the company's at
  `/admin/connections/<kind>:<id>`, and a team's mailbox opened from Admin ›
  Email addresses at `/admin/email-addresses/mailbox:<id>`, whose Back returns
  there — one page component either way (`AccountPage`'s `home`). Google
  accounts use `/settings/google/comms:<id>` under Personal → Google, with
  that same page component; old personal account links redirect there. Its
  list reuses `AccountsList` over the Google rows of the same entitled read.
- **Scope is the read's own parameter.** `?scope=me` is the
  viewer's own accounts; `team:<id>` the working team's shared mailboxes and
  cloud browser account; `organisation` the company's cloud browser account.
  Company connections reads the last two and lists them together, with no
  choice of whose to show. A team
  or the organisation is read by an owner or admin (Company connections' own
  gate); a team from another organisation is not found, and a scope the
  address cannot name is an error. An account the viewer may not see answers
  exactly as one that does not exist.
- **One grant write, into the table that already decides.**
  `PUT /api/v1/identity/accounts/:id/agents/:agentId` fans out, through each store's own
  writer and under its own guard: a mailbox's access row
  (`setMailboxAgentAccess` under `loadManageableMailboxConnection`), a shared
  app connection's policy entry for every capability it provides
  (`setAgentToolPolicyForRegistryEntry`, owner-only as its route is), a
  computer's assignment (`applyExecutorAgentAccessChange`, the same sequence
  the computer page runs). It adds no grant table and widens nothing. Every
  other kind answers `409 ACCOUNT_NOT_GRANTABLE` with the sentence that says
  where its decision lives — a person's own app and Google account reach any
  agent in that person's own conversations, an AI plan runs the agents its
  owner pins to it, the cloud browser is a grant on the agent, and ticket
  accounts are used by projects, not agents.
- **A mailbox keeps two decisions.** The grant write writes only the access
  row. The agent's own mailbox tools are read and shown beside each row, never
  written by it ([connected mailboxes](connected-mailboxes.md)).
- **`AllowAgents` is the one grant component.** Given an account it renders
  "Agents with access"; given an agent (`GET /api/v1/identity/accounts/for-agent/:agentId`)
  it renders the same decisions from the agent's side for its Access tab. Only
  agents the viewer may see are listed — `buildVisibleAgentWhere`, the agents
  list's own rule.
- **Check access composes the runtime's evaluators; it never restates them.**
  The capability read and the diagnostic each ask UOA for current platform
  authority with the original sign-in proof. Both use the API instance's
  assurance resolver. An unavailable proof returns 503 and never grants access.
  `GET /api/v1/identity/accounts/:id/access-check?agentId=&context=direct|unattended|channel:<id>`
  answers six steps in order — signed in, what the provider permits, the
  agent's grant, its own tools, whether a run asked from there reaches this
  account, rules and approvals — each with a reason code, a sentence and at
  most one remedy the viewer may take. It calls `listReachableMailboxes`, the
  Google capability catalog, `selectUserGoogleConnection` (the selection
  `loadUserGoogleCommsCredential` makes before it opens anything),
  `hasStandingSendAuthorization` with the requester the worker passes,
  `isMcpRegistryRowExposed` (moved to `@nessie/mcp-manage` so the worker and
  this read share it), `loadSpendableSubscription`, `resolveConnectionForRun`
  and `checkPolicy`. It opens no credential, calls no provider and writes
  nothing. An account, agent or conversation the viewer cannot see is not
  found; a refusal names no other person's account and no conversation the
  viewer cannot open. An account no agent uses has nothing to check (`409`).
  User-scoped app operations default on for that requester unless explicitly
  denied. A shared non-explicit operation also defaults on inside its scope;
  a protected operation needs a current descriptor grant. A catalogue's
  default label reports sparse policy, while this read reports the effective
  requester, scope, grant and credential outcome.
- **Used in names only what the viewer may see.** `GET /api/v1/identity/accounts/:id`
  lists what depends on the account from each store's own relation — access
  rows, standing send permissions, automations whose filter names the
  account, projects syncing through it, agents pinned to a plan, agents'
  browsers on it — and counts the rest without naming it.
- **Admin › Overview counts the same rows, never a store.** Its "accounts
  need attention" items count `listCompanyAccounts` — every team's and the
  organisation's rows in one read — by status word, one item per scope, so
  the number it shows is the number Company connections lists at the scope
  the row opens, whatever kinds the projection gains.
- **A finished connection says what is still missing.** The sign-in return,
  the mailbox form's success and the account page end with the step between
  the account and an agent using it, never a bare "Connected".
- **Integrations are pages about a service, not a second catalogue.**
  `/admin/apps/integrations/:slug` — `google-workspace`, `microsoft-365`,
  `slack`, `jira`, `linear`, `github`, `trello`, `deep-water`,
  `cloud-browser`, `local-ai` — says every way the service connects (for you,
  for a project or channel, for the company, and why not where it cannot),
  starts that service's existing flow, lists its accounts, and names a
  community app of the same service once in words, never beside the sign-in.
- **Company connections' Locked apps read the locks, not the accounts.** At
  the organisation's scope the page also lists every app locked for the
  organisation — the instance administrator's locks and the organisation's own
  — from `GET /api/v1/integrations/apps?locked=true`, whole, which answers the page's own
  audience (organisation owners and admins) and nobody wider. Each row names
  the app and links to its page, says how far its lock reaches, since when and
  who set it (the lock's user id named through the people directory, never a
  stored name), and offers an Unlock for each lock the viewer may lift; a lock
  the viewer may not lift keeps its control on screen, inert, naming who can
  (`InertGate`). The lock itself is [the App Store's](app-store.md) rule.

Tests: `api/test/account-status.test.ts`, `api/test/accounts-routes.test.ts`,
`api/test/access-check.test.ts` (database), `packages/schemas/src/__tests__/accounts.test.ts`,
`admin/test/accounts-presentation.test.ts`, and the browser suite
`pnpm --filter @nessie/admin test:e2e:accounts` (`admin/e2e/accounts/`), which walks every
screen above at 1280 and 390 px against the real API and database.

### AI funding assignments

Team Connected accounts is AI-only and lists the viewer's own personal AI plans
alongside model assignments for agents in the addressed team. No team-owned or
organisation-owned credentials are introduced. Model assignment is a distinct
owner-authorized decision exposed in both team Connected accounts and agent
Settings; `PUT /api/v1/agents/:id/model-funding` calls the single funding service.
Another person's current agent assignment discloses only its model and supplier
attribution, never their private account label, catalogue or management controls.
The precise grant and runtime pin contract lives in
[personal model subscriptions](personal-model-subscriptions.md#personal-connections-funding-shared-agents).
