# Choosing a T3 account for ticket work

When a [ticket session](ticket-writers.md#start-resume-and-publish) starts,
moves or changes model, check the accounts offered for its project on that
Computer. The provider, model, effort, tools and options must all match.
The same rule applies when the workflow chooses a reviewer.
For a required Computer, set `requireEnvironment: true` on `dev_thread_start`.
This limits load balancing to the chosen environment. It cannot override ticket placement,
the owner's pause or another authorised Computer's evidence of an exhausted shared account.
Keep comparing eligible local accounts. Never follow a suggestion outside the requester's limits.

## What the ticket agent can see

Only an active private pairing sends signed [placement readings](../../executor/docs/computer-data.md#account-choice-for-ticket-work).
Nessie checks the registration and its owner again on read. A pause or
drain disables all placement readings immediately; a service-only connection
disables T3 per-instance readings while still allowing fresh monitor
subscription readings for general rolling windows.
The ticket agent sees opaque choices, availability and an optional rank
across eligible Computers and accounts of the same provider. Account identities
stay private. A fresh zero balance for a verified shared subscription applies
across authorised Computers (hashing `workspaceKey` when present so separate
workspaces under the same email stay distinct; if one Computer reports
`workspaceKey` and another omits it, they do not correlate). Matching names or
plans cannot establish a shared login.

## How to choose

1. Exclude exhausted accounts. Respect an explicit account restriction with
   `pinAccount: true` on the primary choice only. Omit alternatives in that case.
2. Prefer a fresh reading (at least 15% remaining) to an unknown one. For each
   account use the lowest percentage remaining across its general rolling
   windows (ignoring model-specific or spend-cap buckets when rolling windows
   exist). Prefer the highest remaining percentage across eligible accounts of
   the same provider, including across different plan sizes (such as 200 vs 500)
   so remaining percentages stay balanced. Keep the requested choice on ties,
   and do not let minor load differences pull work onto a significantly more
   depleted account unless the chosen Computer is saturated.
3. Recheck an unknown reading once after a heartbeat if useful.
   Omitted readings need no wait. Cached T3 placement readings expire after
   five minutes or at the first window reset, whichever comes first; cached
   monitor subscription readings expire after five minutes.
   A missing measurement cannot establish exhaustion.
4. Confirm the full authorised catalogue at dispatch. If a better account is
   available on a peer Computer with fresh, unsaturated host load and a verified
   live T3 session count (unless the peer is service-only), the agent must select
   it explicitly; stale or unmeasured peers never redirect a launch away from an
   available Computer. Automatic fallback is only for confirmed exhaustion, in
   the agreed order. When every requested choice on the chosen Computer is
   confirmed exhausted on a non-restricted, non-work-unit launch, dispatch still
   redirects (`prefer_available_computer`) to a measured peer Computer with
   proven non-exhausted allowance rather than failing dead-end on exhaustion
   (never redirecting to unknown-allowance or shared-exhausted peers). A workflow
   reviewer makes its selection internally and saves it before dispatch.
5. Reuse the original choice and request key to recover a lost reply.
   A later change in allowance cannot authorise a second launch.
