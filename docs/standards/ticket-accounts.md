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
Nessie checks the registration and its owner again on read. A pause,
drain or service-only connection disables these readings immediately.
The ticket agent sees opaque choices, availability and an optional rank
among comparable accounts on the page. Account identities stay private.
A fresh zero balance for a verified shared subscription applies across
authorised Computers. Matching names or plans cannot establish a shared login.

## How to choose

1. Exclude exhausted accounts. Respect an explicit account restriction with
   `pinAccount: true` on the primary choice only. Omit alternatives in that case.
2. Prefer a fresh reading to an unknown one. For each account use the lowest
   percentage remaining across its general windows. Prefer the highest such
   percentage among accounts with the same plan and window shape. Keep the
   requested choice on ties or when readings cannot be compared.
3. Recheck an unknown reading once after a heartbeat if useful.
   Omitted readings need no wait. Cached readings expire after
   five minutes or at the first window reset, whichever comes first.
   A missing measurement cannot establish exhaustion.
4. Confirm the full authorised catalogue at dispatch. If a better account is
   available, the agent must select it explicitly. Automatic fallback is only
   for confirmed exhaustion, in the agreed order. A workflow reviewer makes
   its selection internally and saves it before dispatch.
5. Reuse the original choice and request key to recover a lost reply.
   A later change in allowance cannot authorise a second launch.
