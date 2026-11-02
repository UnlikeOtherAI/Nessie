# Current selected-team people

`listSelectedTeamPeople(prisma, { organizationId, teamId, identity }, directory)`
checks the exact UOA organisation/team bindings and acting scope before loading
current ACTIVE team members. `directory.listCurrent` bypasses its display cache;
use its IDs as an operation-scoped target snapshot, never a person display cache.
The resulting principals retain only verified stable UOA subjects. Names, email
and roles are read from the current response; unavailable profile fields stay
null. Local mode reads its own membership and profile.

The API reader focused gate covers canonical selectors and immediate removal
from the current roster even while a display entry remains cached. Export
`DATABASE_URL` and run the `test:live-identity-readers` Turbo task. The helper does
not supply product grants: callers must separately preserve their room/project
permissions and consume the original actor proof at the mutation boundary.
