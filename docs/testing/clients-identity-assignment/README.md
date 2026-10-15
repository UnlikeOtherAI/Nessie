# Clients identity assignment browser evidence

These images come from `pnpm --filter @nessie/admin test:e2e:identity-assignment`
and `pnpm --filter @nessie/admin test:e2e:crm-affiliation` on Fedora Chromium.
The routed Admin UI was exercised at desktop and 390-pixel phone widths against
stateful, test-only HTTP responses. The journeys check the submitted identity
and target, concurrent revision refusal, keyboard recovery, selected-team and
channel standing, bidirectional person–business affiliation, and horizontal fit.
Each image was inspected after the passing run. Provider writes in these
screenshots are fixtures; the focused database tests cover the persisted
assignment service.

| State | Desktop | Phone |
| --- | --- | --- |
| Observed email and number | [Both unassigned](screenshots/01-contact-unassigned-desktop.png) | [Separate current assignments](screenshots/13-contact-mobile.png) |
| Exact address or number selected | [Assignment dialog](screenshots/02-exact-address-review-desktop.png) | [Assignment dialog](screenshots/14-assignment-mobile.png) |
| Search has no match | [No match](screenshots/03-no-match-desktop.png) | [No match](screenshots/14b-no-match-mobile.png) |
| Typed business autocomplete | [Business choices](screenshots/03b-business-options-desktop.png) | [Business choices](screenshots/14bb-business-options-mobile.png) |
| Review business assignment | [Confirm business](screenshots/04-business-confirm-desktop.png) | [Confirm business](screenshots/14c-business-confirm-mobile.png) |
| Business assigned to one identity | [Exact row assigned](screenshots/05-business-assigned-desktop.png) | [Exact row assigned](screenshots/14d-business-assigned-mobile.png) |
| Conversation doorway | [Customer details](screenshots/05b-conversation-doorway-desktop.png) | — |
| CRM record reverse lookup | [Business record](screenshots/06-business-reverse-lookup-desktop.png) | — |
| Review removal | [Remove assignment](screenshots/07-clear-confirm-desktop.png) | [Remove assignment](screenshots/14dd-clear-confirm-mobile.png) |
| Create a business from the chooser | [New business form](screenshots/07b-create-business-desktop.png) | — |
| Review the newly created business | [Confirm new business](screenshots/07c-new-business-review-desktop.png) | — |
| Typed person autocomplete | [Person choice](screenshots/07d-person-options-desktop.png) | — |
| Concurrent change, with a safe exit | [Conflict](screenshots/08-conflict-desktop.png) | [Conflict](screenshots/14cc-conflict-mobile.png) |
| Person assigned while the email retains its business | [Separate assignments](screenshots/09-person-assigned-desktop.png) | [Separate assignments](screenshots/13-contact-mobile.png) |
| CRM record restricted to this viewer | [Restricted](screenshots/10-restricted-desktop.png) | [Restricted](screenshots/14e-restricted-mobile.png) |
| CRM provider temporarily unavailable | [Unavailable](screenshots/11-unavailable-desktop.png) | [Unavailable](screenshots/14f-unavailable-mobile.png) |
| Viewer lacks channel-manager standing | [Actions disabled](screenshots/12-no-standing-desktop.png) | [Actions disabled](screenshots/14g-no-standing-mobile.png) |
| Team has no CRM | [Set up CRM](screenshots/15-no-crm-desktop.png) | [Set up CRM](screenshots/15b-no-crm-mobile.png) |
| Wrong team selected | [Switch team](screenshots/16-wrong-team-desktop.png) | [Switch team](screenshots/16b-wrong-team-mobile.png) |
| HubSpot affiliation review | [Person, business and role](screenshots/hubspot-1280-affiliation-review.png) | [Phone form](screenshots/hubspot-390-affiliation-review.png) |
| HubSpot business → People | [Business view](screenshots/hubspot-1280-business-people.png) | [Phone view](screenshots/hubspot-390-business-people.png) |
| HubSpot person → Affiliations | [Person view](screenshots/hubspot-1280-person-affiliations.png) | [Phone view](screenshots/hubspot-390-person-affiliations.png) |
| DeepCRM affiliation review | [Person, business and role](screenshots/deepcrm-1280-affiliation-review.png) | [Phone form](screenshots/deepcrm-390-affiliation-review.png) |
| DeepCRM business → People | [Business view](screenshots/deepcrm-1280-business-people.png) | [Phone view](screenshots/deepcrm-390-business-people.png) |
| DeepCRM person → Affiliations | [Person view](screenshots/deepcrm-1280-person-affiliations.png) | [Phone view](screenshots/deepcrm-390-person-affiliations.png) |
