# Login recovery verification, 24 October 2026

Nessie accepted a valid UOA debug-code exchange upstream, then rejected the
recipient session because the route did not pass original-proof custody into
team admission and canonical profile hydration. Separately, an old proof-free
cookie could fail the entire account listing, and JSON issued for the shared
sign-in origin was rejected on the installed shell's different pinned origin.

The focused API gate passed 44 tests on Maxis with a migrated, isolated
PostgreSQL database. The original-proof regression uses real encrypted custody,
the real admission/profile services and a signed HTTP boundary fixture. It also
checks that a wrong-subject profile cannot issue a recipient cookie. The gate
covers mixed old/current account cookies, landing eligibility, shortened grant
expiry, renewal, recipient ownership and family logout.

Headless Chrome ran on Minis against the worktree's Vite server on Maxis. Both
the base revision `34cfb0fca12d445c7ef80b1c28c0bea9d15a4f19` and the changed
frontend at `01e0397941dbe1af5dafe7f03028979c7d3704b4` completed the same journey
at 390×844 and 1280×844. Later changes affect only API ordering and documentation.
The source and recipient use separate browser contexts. The origin split is
`app.nessie.localhost:5475` → a grant for `nessie.localhost:5475`.

The numbered journey for each viewport is:

1. `actual-shell-*`, `actual-menu-code-*`, `actual-advanced-code-*`: the source
   account and both existing code-issuance doorways.
2. `canonical-entry-*`, `canonical-empty-*`: the signed-out recipient and import
   dialog.
3. `canonical-wrong-server-*`: a foreign-origin JSON is refused without redeeming.
4. `canonical-pasted-*`, `canonical-result-*`: the canonical JSON is rejected by
   the base revision and accepted by the changed frontend.
5. `canonical-pending-*`, `canonical-signed-in-*`: held redemption and the reached
   shell. The base revision uses its supported bare-code path after its JSON
   refusal to record these downstream states.
6. `login-code.png`, `replay.png`: bare-code entry and consumed-code refusal.

The two `browser-proof.json` files record the outcomes. The harness also checks
code renewal, copied JSON shape, separate recipient slots, clearing the sign-out
fence, session restoration on reload and clearing a displayed code on account
switch. There were no page errors; expected 401 responses exercise signed-out
and replay behavior.

These screenshots use deterministic HTTP/WebSocket fixtures. They demonstrate
the rendered consumer flow, not live UOA login or an installed native build.
No native source or build input changed in this Nessie fix.
