# API compatibility and required updates

An app release depends on the APIs that installed clients use, even though
this agent does not own website/server deployment. Coordinate with the manager
or developer responsible for those APIs. Inspect schemas, contracts, feature
capabilities, authentication, minimum supported builds and migration plans.
Do not infer compatibility from major/minor version numbers: even a minor
release can break an older app.

Record and test the combinations that matter: candidate app with the current
API, supported installed apps with the proposed API, and any coexistence or
recovery combination during rollout. Check response shapes, required fields,
enums, authentication, write behaviour, offline startup and local data upgrades.
An API schema diff helps discovery but does not replace end-to-end checks.

Prefer additive contracts, negotiated capabilities and a staged transition
that keeps supported clients working. If old clients truly cannot continue,
highlight the affected app versions and user impact before the incompatible
change. Propose a minimum-supported-version gate, often called a kill switch,
with the manager/developer rather than silently adding or activating one.

The proposal should specify:

- Which app, platform, distribution channel and build/capability is incompatible;
  use the application's version parser, never lexicographic string comparison.
- Which operations must be blocked server-side. A client-only screen cannot
  enforce API compatibility against a client that ignores it.
- A clear, localised update-required screen with the correct official store
  or signed-download destination, retry after updating, and support/recovery.
- How authentication, update discovery and help remain reachable, and what
  happens offline, when policy lookup fails, or when users have unsynced work.
  Do not erase local data or create a sign-in/update loop.
- Rollout sequencing: the compatible replacement must actually be available
  to affected users, including store review, region, OS and rollout limits,
  before enforcing the new minimum. Identify devices unable to update.
- Who may change the gate, audit/history, monitoring and safe recovery. Lowering
  a minimum cannot restore compatibility unless the API supports those clients.

If the shipped app has no way to display an update-required state, a remote
setting cannot invent that UI. It needs an app update first. Give the coding
session a concrete implementation and testing brief under the agreed authority.
Verify just-below/at/above the minimum, each channel, stale policy, offline
behaviour, failed update links and preservation of local work. Do not call the
gate deployed until the owning developer confirms it and its real flow passes.

These are engineering recommendations, not a claim that any particular app
already has this capability. Preserve an existing equivalent mechanism.

Reference guidance checked 15 November 2026: Google's
[API compatibility guidance](https://google.aip.dev/180) describes contract
changes that can break consumers; assess the app's own compatibility promises.
Android's [in-app updates](https://developer.android.com/guide/playcore/in-app-updates)
offer flexible and immediate update flows for supported Play-distributed apps.
They still require client integration and user acceptance; they are not a
cross-platform server-side compatibility gate.
