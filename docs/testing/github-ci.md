# GitHub CI

Failing CI owns `/dev/failing-ci`. The Dev menu's **Failing CI** row is its doorway on desktop
and phone. The shared Back returns to the Dev menu on single-column layouts;
split layouts show peer destinations beside the pinned menu. It uses the selected team's entitled
GitHub app connections, never computer inventory, monitor demand or a computer's
GitHub CLI. With no connection, the shared illustrated empty state opens GitHub's
existing Apps connect flow. Missing sign-in and unsupported connector contracts
have a Manage GitHub connection recovery.

The page uses the official GitHub MCP `search_repositories` and
`search_pull_requests` read contracts through the existing authorized connector
transport. OAuth remains per person. Tokens never reach the browser or a second
provider endpoint. App visibility is decided by `getStoreApp`, including the
selected-team boundary and current membership, and authority and connection
existence are checked before and after each call and before returning results.
An unsupported app reports that state; no computer or alternate account is used
as a fallback. A failed read is never presented as passing CI.

A connected person explicitly chooses repositories in the repository picker.
The initial empty state contains the repository action; limit and sorting
controls appear with the followed list. Until then, no CI search runs. Search finds accessible GitHub repositories; an
empty selection never broadens the search. The default is at most three open
pull requests with failing checks per followed repository. The limit accepts
1–20 items per repository. Recently updated first and oldest updates first sort
at GitHub before the limit; repository-name ordering uses the latest items from
each repository. The browser orders the returned rows across repositories.

Repository choices, per-repository limits and sorting are stored only in
localStorage on that device, keyed by organisation, selected team and person.
They survive reloads and never grant access. A browser that refuses storage
still applies the choices and explains that they could not be saved. Provider
failures and incomplete search results remain visible as incomplete. Refresh
retries the current explicit selection. Changed queries do not display rows
from a previous selection while waiting for the new response. Initial connection
reads use the shared page skeleton; initial report reads use DataTable loading
rows, retaining the shared loading behavior from Computers navigation.

Computer monitoring no longer invokes GitHub. Older computer snapshots can
still carry the optional legacy wire field, preserving signed-protocol
compatibility; the server discards that field both when storing and reading
monitor snapshots.

## Checks

With an isolated migrated DATABASE_URL exported, run:

`pnpm exec turbo run test:github-ci --filter=@nessie/admin --filter=@nessie/api --concurrency=1`

The gate covers explicit repository scope, independent limits, upstream sorting,
malformed replies and foreign links, partial failures, device preference
validation and ordering. PostgreSQL cases verify owner access stays inside the selected team and
discard in-flight results when membership, connection state or credentials change.
Existing Apps checks cover the shared authorization seams. Run the computer-data focused gate
for the collector and server monitor projection as described in
[computer data](../../executor/docs/computer-data.md).

Run `pnpm --filter @nessie/admin test:e2e:failing-ci` locally and headless.
The fixture uses the production page and facade over recorded GitHub responses,
with desktop and coarse-pointer phone states, 44 px Retry targets, the actual menu doorway, connection recovery,
repository selection, three-item default, changed limits, each sort, reload
persistence, team isolation, empty selection, failed reads and retry. It asserts
that entering CI starts no computer monitor requests. Browser checks never run
in CI. Evidence lives outside the checkout under
`~/.nessie/testing/github-ci/{before,after}`.

A live GitHub account remains necessary to verify the deployment's actual
connector and provider permissions. Fixture checks do not claim that sign-in or
an installed computer upgrade was exercised.

## Repository search recovery

Use `/e2e/dev/index.html?page=ci&ci=ready&ciSearch=recovery` on web
(`checkRepositorySearch` in `admin/e2e/dev/ci-search.mjs`). The installed
[Dev fixture](dev-native.md) uses the same recorded replies with
`DEV_NATIVE_FIXTURE=1` and `DEV_NATIVE_CI_RECOVERY=1`. Start with no selections.

1. Open **Failing CI**. Choose repositories on web. Enter `UnlikeOtherAI`.
   The first search is incomplete with zero rows. Show the incomplete notice,
   never the no-matches message.
2. Retry the same search. A failed read offers another retry without retyping.
3. Retry, select **UnlikeOtherAI/Nessie** in the partial results, then retry
   again. All three results appear with that repository still selected.
4. Enter `absent`. Only the selected repository remains. This complete empty
   reply shows the no-matches message. Deselect the repository to restore the
   original fixture preferences. Leave external links untouched.
