# Original MCP credential refresh

MCP connections remain in the connector and connected-app surfaces. Refresh is
an automatic machine operation when a reachable connector needs its expiring
credential; it adds no management surface or consent substitute.

The encrypted `McpOAuthSecret` row keeps its existing exact real-Team and
original-human or approved shared-placement RLS. AUTH controls never receive
ciphertext access. A refresh captures the genuine original admission and the
exact ciphertext, IV and authentication tag privately. It claims that pointer
with a generated UUID fence in a short scoped CAS. The database stamps a fixed
thirty-second expiry using its own clock. Caller expiry changes and takeover of
an unexpired fence are refused.

DNS, token-provider I/O and response bytes run outside a database transaction.
Every await rechecks the same original source and the captured pointer, fence
and database expiry. The provider result can only replace that exact live
pointer. Revocation, a settled execution receipt, a changed credential or an
expired lease refuses the result; a successor session or later ciphertext
cannot authorize it. Completion and release compare the original fence. An
authorized credential replacement retires the old pending refresh. Local
at-rest re-encryption must skip an active refresh and use its exact pointer CAS.

The lease is an empty frozen object registered in a package-private WeakMap. It
exposes no Team, owner selector, ciphertext, receipt, signer or reusable proof.
Copied objects and stale releases cannot affect a successor lease.

Provider refusal preserves the exact original token so its downstream rejection
remains visible. Unknown persistent references return no credential. A competing
refresh refuses before a second provider call; it cannot fall through to an
operator environment credential.

Run `test:mcp-refresh-isolation` through Turbo with the protected fixture
variables from the testing standard. Its actual PostgreSQL assertions cover
the positive rotating token, concurrent loser, private owner and sibling
denials, pointer replacement, original SID and execution receipt retirement,
held JSON, DB expiry, stale release, closed clock and all five catalogue logins.
Provider replies are controlled test replies; this proof does not attest a
live external account's refresh grant. It replaces the former fake-database
refresh tests because those could not prove original admission or a real lease.

Migration `20260930103600_original_mcp_refresh_lease` adds only the paired lease
metadata, a fixed clock guard and the refreshed catalogue fingerprints. Final
verification replays the complete committed lexical history into a fresh
dedicated database and runs the same uncached proof again.

The 2026-09-30 committed-history replay passed all fourteen actual PostgreSQL
checks with zero skips. The source and test compiler and focused lint passed;
every runtime and control catalogue remained closed. This verifies the database
and controlled provider boundary, rather than a deployed worker or live account.
