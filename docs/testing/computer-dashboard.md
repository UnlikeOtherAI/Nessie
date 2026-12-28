# Computers dashboard

The owning surface is Dev › **Machines**. The fleet monitor is its **Live load**
tab, at `/dev/machines?view=monitor` on every layout; that is its one address.
Dev's home is the Work list, never a monitor. A computer's row in the Machines
**Capacity** table, or its name on Live load, opens `/dev/computers/:executorId`,
reusing the same dashboard for that computer and retaining its full process
table. Its Back returns to Machines. Admin owns configuration.

Failing CI has a separate home at `/dev/failing-ci`, reached from the **Failing CI**
row in the Dev menu on desktop and phone. Work, Machines and Failing CI are peer
destinations: no page Back appears beside the pinned menu. On single-column
layouts, the shared Back returns to the Dev menu.
Neither the fleet dashboard nor an individual computer monitor renders CI.
The page reads the selected team's GitHub app with explicit followed repositories
and device-local limits and sorting; see [GitHub CI](github-ci.md). It never
reads computer reports. The existing super-admin Computers rollout gate also
covers direct links.

The URL `layout` choice selects SysMon's 1a gauges, 1b bars or 1c numerals/history.
The last choice is also saved on the person's device. Account quotas stay beside
the computers on desktop in all three layouts; phone sections stack. CPU/GPU
history has a fixed 0–100% scale and timestamped gaps. Unknown counters stay blank.
The weekly remaining allowance leads each account; reset times come from that
same window. A passed reset deadline does not refill an allowance locally.
Reset labels name their window; expired deadlines say reset due, without implying
that the provider has confirmed a reset. Blank accounts have no reset countdown.
A reader who can reach no computer sees the [setup doorway](../standards/setup-flows.md)
instead of a monitor, on Work and on Machines: what Dev needs and one button to
Admin › Computers, with no Live load tab, no layout controls and no ticket or
session sections in the menu. Detail pages show
presence above the layout and do not link the computer card to itself. Failed
reads use one retry notice and neutral marks, independently of cached presence.

Initial inventory and monitor reads use the shared animated skeleton blocks in
the selected layout. Known table columns use DataTable loading rows for CI and
processes. Existing readings remain visible during refresh; unavailable readings
and failures leave loading and show their existing status or retry action.

## Data and privacy

All production values come from the signed on-demand monitor contract. Hostnames,
addresses, core/load readings and GPU memory are optional for older installations.
The visible fleet requests each listed computer independently. Hidden documents,
covered layers, the phone's navigation-only root, the Work home and the Capacity
tab do not renew demand. Returning from a computer to Machines › Live load keeps
that fleet's readings active.
Network errors can retain a stale reading; authoritative 401/403/404 responses
immediately retire it. Cached computer names never grant monitor access.

Provider summaries are pairing-owner only. The API strips them for other
computer readers and discards legacy CI fields from all monitor snapshots. The client groups quotas by
provider, normalized account identity and provider workspace, following
[T3 Code's pooling rules](https://github.com/pingdotgg/t3code/blob/main/packages/shared/src/usageLimits.ts).
Email takes precedence over an opaque identity/fingerprint. Legacy unscoped rows
join a workspace only when exactly one known workspace exists for that identity.
Unknown identities and ambiguous workspaces stay separate. Duplicate reports list
all source computers and select the freshest valid reading; allowances are never
added. Different providers or workspaces remain different accounts.
An opaque provider identity or matching credential fingerprint can identify a
shared allowance without supplying an account name, as with OpenCode Go. A card
says the name is unavailable; truly unidentified accounts stay per computer.
Quota freshness follows its own timestamp, independently of CPU readings.

[Public collector sources](https://github.com/UnlikeOtherAI/nessie-computer/blob/main/docs/provider-quotas.md) document Claude,
Codex, Cursor, Antigravity, OpenCode Go, Grok Build, Kimi, CLIProxyAPI pools and the
existing local SysMon Grok website bridge. Nessie does not initiate a
Grok browser sign-in, rewrite another CLI's credential files, infer usage, or publish
new executor packages in this change. New collectors require the updated API
before installation because the signed snapshot schema is strict.

## Focused checks

With an isolated migrated `DATABASE_URL`, run `pnpm exec turbo run test:computer-data
--filter=@nessie/admin --filter=@nessie/executor-manage --concurrency=2`.
The public executor has its own Node 22 Turbo gate described in its guide.

Run `pnpm --filter @nessie/admin test:e2e:computer-dashboard` locally and headless.
The first-time doorway and Failing CI's connect state have their own journey,
`pnpm --filter @nessie/admin test:e2e:setup-doorway`: it checks the page type,
the one named button, the guide link and where the button lands, on Work and
on Machines, at 1280 and 390 px. Set `SETUP_DOORWAY_EVIDENCE_DIR` to keep its pictures outside the checkout.
It opens Live load through the actual Machines row and tab, selects all layouts at 1280/390/1920, verifies
side placement, account deduplication, selected-computer scope and process
memory, reload persistence, covered-screen silence, phone-root and Work-home silence,
access-denial retirement and retry. The fixture covers first-time, stale, offline,
unavailable, signed-out and private-account states. In the Dev fixture, open
`?page=dashboard&dashboard=full` and then `?page=dashboard&dashboard=providers`.
Both show five computers, including the offline ThinkPad, without a read error.
Expect six and ten quota cards respectively, with Studio Mac and Maxis sharing
the owner's allowance. Only the separate Failing CI fixture supplies GitHub checks.
Evidence goes outside the
checkout under `~/.nessie/testing/computers-dashboard/after`, overridable with
`DASHBOARD_EVIDENCE_DIR`. No browser tests run in CI.

The separate [GitHub CI journey](github-ci.md#checks) verifies the CI menu,
connection states and saved repository choices. CI is absent from fleet and
individual monitors.
Captures wait for the rendered layout and the shared selection indicator to
align, then finish finite animations. Windows performance-counter instance
suffixes are hidden in process names; process memory uses MiB below one GiB,
and long names truncate with their full name available on hover.

The separate `test:e2e:monitor-demand` journey exercises actual host sampling,
signed HTTP/PostgreSQL relay, the warm minute and hidden/covered/exit expiry.
It disables provider probes; local read-only CLI smoke checks establish actual
account/usage availability separately without sending inference prompts.
