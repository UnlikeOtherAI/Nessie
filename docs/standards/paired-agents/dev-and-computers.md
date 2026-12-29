# Dev and Computers on `POST /mcp`

The `coding-sessions` domain has four sections under the selected team's Dev access rule. A paired app
uses the person's current authority. Team access and coding scopes are checked independently.
These tools deliberately reuse the coding scopes. Existing execute grants now cover computer sharing and
environment registration without a new consent prompt, subject to the person's management rights.
Existing `agents_write` grants let a computer manager give an agent permission to pause and resume Dev work.
Review or revoke grants in **Settings → Security → Nessie MCP**.

- **Dev · Work and CI** (`dev-work`). Start with `nessie_dev_work_list` and pass a ticket's ID to
  `nessie_dev_work_get` for stage, waits, Main/Review/Helper sessions, usage, placement and events.
  Set `includeBuilds` to include available build evidence. Missing counters are unknown. Incomplete totals are minima.
  Use the link ID with `nessie_dev_session_log_get`. Ticket visibility and disclosure are checked before contacting T3.
- `nessie_dev_placement_get` returns computer options. `nessie_dev_placement_set` needs board edit rights and
  a visible computer for a pin. A pin overrides the platform. Saving a preference leaves live sessions in place.
- `nessie_dev_environments_list` returns registrations and unregistered personal connections.
  `nessie_dev_environment_write` registers, moves or disconnects one. Registration grants preapproved agents access.
  A registration ID differs from a remote protocol environment ID. Use the delete runner to disconnect.
- `nessie_dev_ci_get` checks GitHub connection status, searches repositories or reads pull requests.
  `nessie_dev_builderella_fleets_list` lists available controllers. **Dev · Builds** has jobs and build details.
- **Computers** (`computers`). Start with `nessie_computers_list`. Choose a project or use the directory's
  cursor, limit and ownership filter. Other views cover Dev machines, attention, flags, the holder's leases,
  personal workspace drafts and folder sync. To read leases use the conversation thread ID from Channels.
  `nessie_computer_get` reads details, monitor, access, agents or candidates, sharing, leases, folder sync status,
  Dev settings or T3 Connect. Machine and conversation leases stay in the selected team.
- `nessie_computer_sessions_list` reads T3 lists, native sessions or the catalogue. Use the catalogue's
  source and nextCursor as pageSource and cursor.
  `nessie_computer_session_get` reads a native session, transcript or shares.
  For personal T3 sessions, use `nessie_t3_session_get` with `inspect` set to `diff` or `workspace`.
  Supply model options with the provider and model when sending a message. In Agents, the existing
  `nessie_agent_computer_access_set` also accepts `manageDevWork` to allow pausing and resuming work.
  **Coding sessions** handles T3 actions and model preferences. Supply `preview: { rows }` to
  `nessie_dev_model_preferences_get` to compile an unsaved prompt.
- `nessie_computer_update` renames a computer, changes availability, pauses or resumes work, toggles T3
  listings or changes sharing. Changes apply immediately. The delete runner removes sharing, turns listings
  off or ends the holder's own lease with `nessie_computer_lease_end`.
- Reads need `coding_sessions_read`. Changes need `coding_sessions_execute`. Device pairing, fresh sign-in,
  confirmation of access changes or workspace promotions, build stops, Builderella exchange, DeepTest identity
  and legal checks, and secret entry stay with the person. Folder sync is status-only because consent,
  resuming document mirroring and decisions about local files need separate document authority.
  Native session commands and answering approval requests stay on the existing session surfaces.
  These sections are machine-only adapters to Dev and Computers. The public ChatGPT app has its own catalogue.
