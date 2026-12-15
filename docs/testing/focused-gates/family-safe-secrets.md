# Showing and editing saved secrets

What [showing a secret](../../secret-management-spec.md#showing-a-secret),
[login details](../../secret-management-spec.md#login-details) and
[editing](../../secret-management-spec.md#editing) promise, checked, for every
team; the family Safe and Security › Access keys are its two doorways
([as built](../../plans/2026-11-17-family-teams/as-built.md#wave-3-safe-secrets)).

From the repository root, with `DATABASE_URL` exported for a migrated
database and `TZ=UTC`:

```sh
pnpm exec turbo run test:family-safe-secrets --concurrency=1 --filter=@nessie/api --filter=@nessie/admin
pnpm --filter @nessie/admin test:ui:family-safe-secrets   # local only, never in CI
pnpm exec turbo run test:family-notes-safe --concurrency=1 --filter=@nessie/api --filter=@nessie/admin
pnpm lint:translations
```

- `@nessie/api`, on a local install with a memory vault
  (`test/support/secret-reveal-world.ts`: two teams, a protected project with a
  grown-up let in, an ordinary member, a supervised child, a member with no
  password, and a public project the grown-up, the member and the child all
  belong to):
  - `secret-reveal-db`: a parent is asked to prove presence
    (`SECRET_REVEAL_VERIFICATION_REQUIRED`, `method: 'password'`), a wrong
    password proves nothing (`403 SECRET_REVEAL_VERIFICATION_FAILED`), the
    proof lasts five minutes, the value comes once `no-store`, and the
    `secret.revealed` row names who, which, when, the address and the user
    agent and holds no value or password. A grown-up let in saves, sees, edits
    and rotates, and loses it when taken off. Refused, each by its own code: a
    member who may not manage it (`SECRET_REVEAL_DENIED`), a locked team key
    above a member's reach (listed with `viewerMayManage: false`, refused), a
    secret of another team for an owner (`404`), a supervised member on both
    proof routes and the reveal (`SUPERVISED_MEMBER`, and the same requests
    pass without the hook, so the hook is the guard), every non-session or
    acting-for-someone credential (`SECRET_REVEAL_PERSON_ONLY`, on the proof
    route too), another session or team and an expired proof
    (`…_VERIFICATION_REQUIRED`), a revoked secret (`409 SECRET_NOT_ACTIVE`),
    the per-person limit (`429 SECRET_REVEAL_RATE_LIMITED`, `Retry-After`, and
    another person's allowance untouched), an account with no mechanism
    (`method: 'unavailable'`, `409 SECRET_REVEAL_VERIFICATION_UNAVAILABLE`).
    Who manages a project's keys, by the five acts (create, show, edit,
    rotate, revoke): a protected project's member does all five; the same
    person on a public project they belong to, a public project's member and a
    protected project's non-member are refused all five
    (`SECRET_SCOPE_DENIED`, `SECRET_REVEAL_DENIED`, `SECRET_MANAGE_DENIED`); an
    owner outside both does all five; an explicit `manage` grant still opens a
    public project's key; a supervised member of a public project is refused
    as before. A protected project made public takes its members' standing at
    the next request (list, show and edit) and gives it back when made
    protected again. A vault failure reaches the person as a fixed sentence by
    code (`VAULT_UNAVAILABLE`, `SECRETS_NOT_CONFIGURED`), never the vault
    error's own message, even one carrying a value, a vault path or a token.
  - `secret-reveal-uoa`, on a bound install with a synthetic sign-in service:
    the method is the service's code, a local password is refused there
    (`SECRET_REVEAL_CODE_REQUIRED`), each challenge has its own digest, the
    code is checked against its own request, a wrong code proves nothing, one
    code proves one request (`SECRET_REVEAL_CHALLENGE_STALE`), and a session
    without the service's proof is `…_UNAVAILABLE`.
  - `secret-login-fields-db`: the fields store as fields with their bounds and
    the http(s) rule; `PATCH` edits without the value, audits field names only,
    refuses a non-manager, an empty body, a `value`, a taken name, a name locked
    above and a revoked secret; the list's `viewerMayManage` equals
    `canManageSecret` row by row, and is exactly the expected set for an admin
    outside both projects (every shared key), a member of a protected project
    and of a public one, including an archived protected project (its protected
    keys only), and a public project's member who is not in the protected one
    (their own key only); the migration moves exactly the Safe's
    labelled lines and nothing else; marking a member supervised removes them
    from this team's protected projects only, named in the mark's audit row.
  - `secret-reveal-leak`: the value's server path reaches no logger, error
    reporter, realtime, notification or queue, the value is used only where it
    is read and sent, the vault's errors interpolate nothing, request bodies are
    never attached to error reports; the browser path keeps no cache, resets the
    mutation, hides on blur, `pagehide` and `visibilitychange`, and draws the
    value as text inside private DOM only; the whole flow with the logger at
    `trace` and a recording realtime hub leaves the value and the password in no
    line and no call, and publishes nothing.
  - `secret-reveal-error-reporting` and its `-control`: over a real HTTP server
    with the API's Sentry client and a capturing transport, no envelope carries
    a value or a password; with the SDK's default request bodies the control
    sees the wrong password arrive.
  - Also run: `supervised-member-hook` (the `secrets` capability is a real
    route), `family-notes-safe-db` (a grown-up let in writes the Safe's logins
    and can let another grown-up in through `POST /api/projects/:projectId/members`;
    a child still cannot), `secret-vault-authority-routes`,
    `infisical-vault`.
- `@nessie/admin` unit (`family-notes-safe`): a login is read from the fields,
  a key saved on Access keys reads by its name, `viewerMayManage` passes
  through, and a web address links only when http(s).
- `@nessie/admin` UI, local only (`secret-value-reveal`, `secrets-settings`):
  Show opens the password dialog in private DOM, a wrong password clears and
  says so, the right one returns to the same row with the value; blur and the
  thirty seconds hide it; Copy writes the clipboard without drawing it; every
  Show and Copy asks the server again; no mutation keeps the value; the value
  is never an attribute. Access keys offers Show, Copy and Edit only where the
  viewer may manage the key, puts the login details under its name, and keeps
  its fixed layout.

**Guards removed, tests red** (mutations made by hand on Maxis, each reverted):
dropping `interactivePresence` from the reveal route; dropping the `secrets`
registry entry; dropping the `canManageSecret` check; dropping
`freshRevealVerifiedUntil`; dropping the rate-limit block; dropping the
`secretInTeamWhere` clause from `findSecretInTeam`; dropping the session id
from the proof's `presenceWhere`; dropping
`removeFromProtectedProjectsInTransaction` from the mark; setting
`maxRequestBodySize` back to `'medium'`; dropping `visibility: 'protected'`
from `projectSecretManagerWhere` (both the five-acts test and the made-public
test); feeding the list's project set from plain membership instead of
`projectSecretManagerWhere`; and sending the vault error's own message again.
Each turned the named test red.

## The headless journey

Local only, never in CI, against a real local API (with the memory vault,
which the journey switches on) and admin on this worktree's ports, on a
database whose first owner is the local family's parent (a freshly migrated
one; recipe in
[as built](../../plans/2026-11-17-family-teams/as-built.md#wave-1-the-family-shell)):

```sh
export DATABASE_URL=postgresql://…   # a migrated local database
export FAMILY_SAFE_SECRETS_EVIDENCE_DIR=/absolute/folder/outside/the/checkout
pnpm --filter @nessie/admin test:e2e:family-safe-secrets
```

- 1280 px, the parent: saves a login with a user name and an address; Show
  asks to sign in again, refuses a wrong password, and returns to the row with
  the password; Copy puts it on the clipboard; it hides itself after thirty
  seconds and on blur, and within five minutes is shown again without asking;
  Edit changes the user name, then the password.
- 390 px, Gran (let in): the same, and she sees the parent's login too.
- On the server: Tom (supervised) is refused proving presence and the reveal;
  Uma (a grown-up not let in) proves presence and is still refused.
- Czech at 1280 and 390 px: Show, sign in again and Edit in the Safe.
- The same team as a work team, Security › Access keys: a team key is saved
  with login details, shown after signing in again, copied, hidden by itself,
  edited and given a new value, at 1280 and 390 px in English and Czech; an
  ordinary member is refused it on the server. The team is left a family.

Every value is obviously fake, and every screenshot not meant to show one is
checked for all of them before it is taken.
