# One physical inference budget, separate organisation enrolments

The approved repair separates a computer's physical capacity from each
organisation's permission to publish and use models. The previous contract
bound the owner-wide physical key to its first organisation. A second paired
organisation could claim its existing host but resource attachment was refused,
so it never published inventory and repeated claims eventually hit rate limits.
The historical socket refusal was not logged; registry and source evidence
establish the conflict without attributing an unobserved response to a host.

## Connection recovery

Before returning a local model host to a signed Computer in a UOA organisation,
check that the pairing still references a live owner proof. If the proof is
missing, expired or revoked, return `LOCAL_OWNER_CONFIRMATION_REQUIRED`.
The owner can choose **Confirm** in Computers. This check precedes the
challenge exchange. Each publication still requires live authority.

A refused resource report does not invalidate a WebSocket. Retry publication
on that connection. A transport drop reconnects the same host with backoff.
Only a rejected host or replaced parent needs a new registration. Challenge
limits protect connection setup and do not schedule agent work.

## Authority and storage

Keep every existing physical resource ID, key, admission, fence and capacity.
The resource's original organisation remains its creation provenance. Add
host enrolments naming the resource, exact organisation and stable custodian
reference. A valid key and matching owner alone cannot create an enrolment in
another organisation. Its paired Computer must independently prove its current
connection, owning person and exact team through live authority before the
receiver records that host's enrolment. UOA remains the identity and membership
authority; no profile or membership is copied into the enrolment.

Inventory remains on the organisation's host. The model selector preserves the
endpoint display name and provider model ID in its label, while selections
retain the collision-free endpoint-scoped model identity. Catalogues, bindings, team shares
and agent grants retain their own organisation/team checks. Enrolment conveys
physical scheduling participation only. It conveys no ability to read another
host, inventory, run or reservation. Ordinary availability does not reveal work
in a different organisation. Owner pause and capacity remain physical controls.

## Compatibility and recovery

The installed 1.0.21 protocol already signs host, organisation, epoch and the
shared physical key. Its coordinator already understands one resource ID and
budget. The server can admit separate authorised enrolments without changing
that wire format or publishing a native release. Backfill only existing
same-organisation, same-custodian host/resource links. Preserve other records.
Deploy the migration before the receiver. Existing hosts retry their resource
attachment normally; do not reconnect, delete, re-enrol or edit the failed host.

Record bounded receiver outcomes with host/organisation/resource references and
closed outcome codes, excluding keys, signatures, tokens and inventory. Revoked,
removed, stale or unauthorised Computer authority must refuse publication;
service outages remain retryable. Each new generation retains the existing live
binding, team/agent permission and disclosure checks.

## Verification

Real PostgreSQL checks cover backfill continuity, independent same-owner
organisations, missing authority, foreign owner and org denial, revocation,
catalogue isolation, and concurrent capacity/fencing across enrolled hosts. Bound-UOA coverage uses
real encrypted original assurance custody and prepare/consume receipts with only
upstream HTTP mocked; no local membership mirrors are created. It checks
missing or revoked authority, upstream unavailability, and receipt expiry or
connection changes before consumption. The existing personal ChatGPT deployment
gate remains independently enforced after extracting shared Computer authority.
Signed wire fixtures exercise the protocol used by installed 1.0.21; they do
not execute that installed binary. After deployment, observe the existing failed host publish on normal retry,
then read the exact model through Connected accounts and the agent's Model
selector. Verify the original organisations' inventories and grants remain.
Registry publication does not prove a Sales Guy inference; that acceptance is
owned by the coordinating run.
