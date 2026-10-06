# UOA organisation names — prototype

Blocked: the domain-authorized name read cannot resolve cross-domain tenants.
Do not merge this prototype or execute its migration. See
[the provider dependency plan](../plans/2026-10-06-organization-name-authority.md).

UOA-bound organisation names are read from the domain-authorized UOA address API.
Nessie stores the stable external organisation reference and product settings.
Local installations retain their own name. Bound provisioning and rename paths
never write a local name; login and token rotation never synchronize it.

The shared reader keeps at most 1,000 organisation names in memory for 60 seconds.
Concurrent reads for one id share a request. Rename invalidates the cache; an
older in-flight read cannot restore the old value. Expired entries are not served
on provider failure. Names convey no entitlement. Existing access checks remain
independent. API label reads report directory unavailability; budget enforcement
and internal event scope validation retain generic labels when UOA is unavailable.

## Deployment

Migration
`20261006150000_organization_name_authority` makes the local name nullable,
clears every UOA-bound name, and enforces the local-only authority constraint.
It is listed in [the incompatible migration manifest](../../api/prisma/deploy-incompatible-migrations.json).
The existing [redeploy procedure](redeploying.md) drains every API and worker
container and refuses migration if any remain. Only the compatible generation
starts afterward. This change requires no new deployment mechanism.

Before the maintenance rollout, verify the normal database backup is available
and the domain-authorized UOA address API responds for this deployment's tenants.
Afterward verify no bound organisation has a name, local organisations still
have a nonempty name, and the organisation settings, switcher, billing labels
and public Agent Store publisher labels resolve through UOA.

If migration or new-generation boot fails, keep the API and worker stopped.
Fix and roll forward. Starting a previous release requires restoring the normal
predeployment database backup first; never silently remove the authority check
or recreate a name mirror as recovery. Names themselves can always be read again
from UOA by stable external id; the cleanup retains those references.

This tranche removes organisation-name mirrors only. Existing team label,
human profile and membership projections remain separate known authority gaps.
