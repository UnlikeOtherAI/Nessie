# UOA original share authority

In a bound organisation, message, standing-scope and reviewed document-body
shares retain their original stable authorisation references. An existing share
with no captured original remains held until a person explicitly shares it
again. A later login never supplies a missing or revoked original.

Readers use the application's existing admission factory to re-admit each
share's original independently. Two shares by the same person may have different
original proofs; revoking one must not borrow the other's healthy proof. Prepare
upstream reads before transactions and consume the same original custody before
using it under product locks. Body-release checks also compare the captured
original with the still-current grant row. Private process-local reader context
is lost on serialization and creates no durable identity or membership copy.

Recipient eligibility comes from the canonical exact-team roster read as the
actual sharer, followed by the recipient's product project/channel grants. It
never authenticates as the recipient or reads a copied local profile to decide
membership. Unbound local installations retain their own membership checks.

Manual disclosure approval requires a person: a paired agent credential or an
agent acting for a person cannot approve it. A destination room must belong to
the source room's selected team, including when the person belongs to both teams.

Announcement creation uses the same canonical exact-team audience receipt as
reminder delivery. The original administrator's receipt is consumed again with
the message and receipt write; a copied role, organisation-wide local flag or
copied membership row cannot authorise a bound post or widen its recipients.
Recipient names are short-lived roster display attributes, never local profiles.
First-visit alert materialisation stays inside the selected team and does not
create a reminder carrying an absent authorisation. Legacy reminders require an
explicit new reminder request; existing admitted jobs retain their original proof.

The focused `test:disclosure-authority` gate is listed in
[focused gates](../testing/focused-gates.md). SSO rollout remains held until its
integrated API/worker reads and reviewed canonical cutover have passed.

The request's original context also accompanies thread feeds, agent history,
cards, ticket/plan derived records and voice history. These readers reuse its
current canonical entitlement before applying product grants. An unavailable
canonical audience returns 503; changed team access returns 403. Neither case
falls back to an old local membership copy.

