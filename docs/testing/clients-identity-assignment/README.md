# Clients identity assignment browser evidence

These images come from `pnpm --filter @nessie/admin test:e2e:identity-assignment`,
`pnpm --filter @nessie/admin test:e2e:crm-affiliation`, and
`pnpm --filter @nessie/admin test:e2e:crm-suggestion-cards` on Fedora Chromium.
The routed Admin UI was exercised at desktop and 390-pixel phone widths against
stateful, test-only HTTP responses. The journeys check the submitted identity
and target, live changes while viewing and editing, concurrent revision refusal,
keyboard recovery, selected-team and channel standing, locations, concurrent
and past person–business affiliations, and horizontal fit.
Representative desktop and phone captures were visually inspected after the
passing runs. Provider writes in these screenshots are fixtures; the focused
database tests cover the persisted assignment service.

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
| HubSpot person before any positions are recorded | [Empty affiliations](screenshots/hubspot-1280-person-empty.png) | [Phone view](screenshots/hubspot-390-person-empty.png) |
| Another viewer changes an assignment while the form is open | [Review latest in place](screenshots/16-live-change-while-editing-desktop.png) | — |
| Another viewer changes a contact being viewed | [Updated contact](screenshots/17-live-change-while-viewing-desktop.png) | — |
| Review a location assignment | [Confirm location](screenshots/18-location-review-desktop.png) | — |
| Location assigned and openable from the contact | [Contact view](screenshots/19-location-assigned-desktop.png) | [Phone view](screenshots/23-location-assigned-mobile.png) |
| Location reverse lookup | [Location record](screenshots/20-location-reverse-desktop.png) | — |
| Create a location from the chooser | [New location form](screenshots/21-create-location-desktop.png) | — |
| Review the newly created location | [Confirm new location](screenshots/22-new-location-review-desktop.png) | — |
| HubSpot affiliation name starts with the person alone | [Default](screenshots/hubspot-1280-affiliation-default.png) | [Phone form](screenshots/hubspot-390-affiliation-default.png) |
| HubSpot affiliation name can be edited | [Edited name, person and business](screenshots/hubspot-1280-affiliation-review.png) | [Phone form](screenshots/hubspot-390-affiliation-review.png) |
| HubSpot affiliation dates and save control | — | [Phone form, scrolled](screenshots/hubspot-390-affiliation-submit.png) |
| HubSpot business → People | [Business view](screenshots/hubspot-1280-business-people.png) | [Phone view](screenshots/hubspot-390-business-people.png) |
| HubSpot person → Affiliations | [Person view](screenshots/hubspot-1280-person-affiliations.png) | [Phone view](screenshots/hubspot-390-person-affiliations.png) |
| DeepCRM person before any positions are recorded | [Empty affiliations](screenshots/deepcrm-1280-person-empty.png) | [Phone view](screenshots/deepcrm-390-person-empty.png) |
| DeepCRM affiliation name starts with the person alone | [Default](screenshots/deepcrm-1280-affiliation-default.png) | [Phone form](screenshots/deepcrm-390-affiliation-default.png) |
| DeepCRM affiliation name can be edited | [Edited name, person and business](screenshots/deepcrm-1280-affiliation-review.png) | [Phone form](screenshots/deepcrm-390-affiliation-review.png) |
| DeepCRM affiliation dates and save control | — | [Phone form, scrolled](screenshots/deepcrm-390-affiliation-submit.png) |
| DeepCRM business → People | [Business view](screenshots/deepcrm-1280-business-people.png) | [Phone view](screenshots/deepcrm-390-business-people.png) |
| DeepCRM person → Affiliations | [Person view](screenshots/deepcrm-1280-person-affiliations.png) | [Phone view](screenshots/deepcrm-390-person-affiliations.png) |

The client language-policy journey also verifies that an unsaved draft remains
visible when another viewer changes the saved policy: [desktop](screenshots/client-policy-changed-1280.png)
and [phone](screenshots/client-policy-changed-390.png).

## Suggestions beside source messages

The suggestion journey opens a routed Clients conversation with a customer
message that mentions first-name-only Jessica, two phone numbers, an office
address, and a new business, plus a message-scoped CC address. It verifies the
visible actions and submitted payloads at 1280 and 390 pixels. The cards stay
beside the source message; CC is identified separately. Confirmation survives
reload and another viewer cannot act on the first viewer’s pending confirmation.
The browser run uses stateful test responses; the API and worker database suites
verify persistence, authority checks, and the review job.

| State | Desktop | Phone |
| --- | --- | --- |
| Jessica proposed with Harbour Holdings, and CC requiring a name | [Open message](screenshots/1280-message-open.png) | [Open message](screenshots/390-message-open.png) |
| CC with editable name | [CC card](screenshots/1280-cc-open.png) | [CC card](screenshots/390-cc-open.png) |
| Unknown phone awaiting a person or business | [Choose target](screenshots/1280-phone-needs-link.png) | [Choose target](screenshots/390-phone-needs-link.png) |
| Known phone target | [Casey Morgan](screenshots/1280-phone-known-person.png) | [Casey Morgan](screenshots/390-phone-known-person.png) |
| Known phone saved | [Saved](screenshots/1280-phone-known-person-created.png) | [Saved](screenshots/390-phone-known-person-created.png) |
| Business chosen for an unknown phone | [Harbour Holdings](screenshots/1280-phone-business-target.png) | [Harbour Holdings](screenshots/390-phone-business-target.png) |
| Business phone saved | [Saved](screenshots/1280-phone-business-created.png) | [Saved](screenshots/390-phone-business-created.png) |
| Address linked to business | [Review address](screenshots/1280-address-with-business.png) | [Review address](screenshots/390-address-with-business.png) |
| Address saved | [Saved](screenshots/1280-address-created.png) | [Saved](screenshots/390-address-created.png) |
| New business | [Review business](screenshots/1280-business-open.png) | [Review business](screenshots/390-business-open.png) |
| Business saved | [Saved](screenshots/1280-business-created.png) | [Saved](screenshots/390-business-created.png) |
| Provider confirmation | [Confirm](screenshots/1280-provider-confirmation.png) | [Confirm](screenshots/390-provider-confirmation.png) |
| Confirmation survives reload | [Still awaiting confirmation](screenshots/1280-provider-confirmation-reloaded.png) | [Still awaiting confirmation](screenshots/390-provider-confirmation-reloaded.png) |
| Jessica saved | [Created](screenshots/1280-created.png) | [Created](screenshots/390-created.png) |
| CC cancelled, then created after reopening | [Cancelled](screenshots/1280-cancelled.png) · [Created](screenshots/1280-cc-created.png) | [Cancelled](screenshots/390-cancelled.png) · [Created](screenshots/390-cc-created.png) |
| Another viewer's confirmation | [Read-only](screenshots/1280-confirmation-other-viewer.png) | [Read-only](screenshots/390-confirmation-other-viewer.png) |
| CRM mapping changed and message rechecked | [Changed](screenshots/1280-crm-changed.png) · [Rechecked](screenshots/1280-crm-rechecked.png) | [Changed](screenshots/390-crm-changed.png) · [Rechecked](screenshots/390-crm-rechecked.png) |
| Unsupported mapping | [No Create](screenshots/1280-unsupported.png) | [No Create](screenshots/390-unsupported.png) |
| No access | [No actions](screenshots/1280-no-access-and-deferred.png) | [No actions](screenshots/390-no-access-and-deferred.png) |
| Review deferred with Retry | [Deferred](screenshots/1280-deferred-review.png) | [Deferred](screenshots/390-deferred-review.png) |
| Retry failed | [Retry again](screenshots/1280-retry-failed.png) | [Retry again](screenshots/390-retry-failed.png) |
| Unknown provider outcome | [Reconcile](screenshots/1280-outcome-unknown.png) | [Reconcile](screenshots/390-outcome-unknown.png) |
| Wrong record, then verified record | [Refused](screenshots/1280-record-verification-failed.png) · [Verified](screenshots/1280-record-verified.png) | [Refused](screenshots/390-record-verification-failed.png) · [Verified](screenshots/390-record-verified.png) |
| No CRM configured | [Setup link](screenshots/1280-crm-not-configured.png) | [Setup link](screenshots/390-crm-not-configured.png) |
| CC address already being added from another message | [Wait and recheck](screenshots/1280-cc-identity-in-progress.png) | [Wait and recheck](screenshots/390-cc-identity-in-progress.png) |
| CC address lookup unavailable | [Check CRM and recheck](screenshots/1280-cc-lookup-unavailable.png) | [Check CRM and recheck](screenshots/390-cc-lookup-unavailable.png) |

`Always` is withheld in both widths because the available UOA CRM delegation is
interactive. The UI journey asserts it is absent. An unattended, scoped, and
revocable provider grant is required before this control can create future
records automatically; see [the CRM suggestion standard](../../standards/clients-crm-message-suggestions.md).
