# Clients identity assignment browser evidence

These images come from `pnpm --filter @nessie/admin test:e2e:identity-assignment`,
`pnpm --filter @nessie/admin test:e2e:crm-affiliation`, and
`pnpm --filter @nessie/admin test:e2e:crm-suggestion-cards`. The routed Admin
UI was exercised at desktop and 390-pixel phone widths against stateful,
test-only HTTP responses. The journeys check the submitted identity and target,
the revision and current link each write carries, live changes while viewing
and linking, concurrent revision refusal with keyboard focus on the refusal,
selected-team and channel standing, locations, concurrent and past
person–business affiliations, and horizontal fit. The link and suggestion
pictures were refreshed on 2026-10-15 for the one-step link dialog and the
compact "Found in this message" rows
([UI simplification §2–§3](../../plans/2026-10-15-clients-ui-simplification.md)).
Provider writes in these screenshots are fixtures; the focused database tests
cover the persisted assignment service.

| State | Desktop | Phone |
| --- | --- | --- |
| Observed email and number, neither linked | [Not linked · Link](screenshots/01-contact-not-linked-desktop.png) | [Separate links](screenshots/16-contact-mobile.png) |
| One-step link dialog | [Link casey@acme.example to…](screenshots/02-link-dialog-desktop.png) | [Link dialog](screenshots/17-link-dialog-mobile.png) |
| Search has no match; New person/business offered | [No match](screenshots/03-no-match-desktop.png) | [No match](screenshots/18-no-match-mobile.png) |
| Results name their type | [Person, business, location](screenshots/04-results-desktop.png) | [Business result](screenshots/19-results-mobile.png) |
| Pressing a result links the exact row | [Linked to Harbour Workshop](screenshots/05-business-linked-desktop.png) | [Linked to New Workshop](screenshots/21-business-linked-mobile.png) |
| Conversation doorway | [address → record · Change](screenshots/06-conversation-doorway-desktop.png) | — |
| CRM record reverse lookup | [Linked emails and numbers](screenshots/07-business-reverse-lookup-desktop.png) | — |
| Unlink in the row's … menu, no confirmation | [Row menu](screenshots/08-row-menu-desktop.png) · [Unlinked](screenshots/09-unlinked-desktop.png) | [Unlinked](screenshots/22-unlinked-mobile.png) |
| New business prefilled from the search, linked at once | [Add business](screenshots/10-create-business-desktop.png) | — |
| Concurrent change refused, then pressed again | [This contact just changed](screenshots/11-conflict-desktop.png) | [Refusal](screenshots/20-conflict-mobile.png) |
| Person linked while the email keeps its business | [Separate links](screenshots/12-person-linked-desktop.png) | [Separate links](screenshots/16-contact-mobile.png) |
| CRM record restricted to this viewer | [Restricted](screenshots/13-restricted-desktop.png) | [Restricted](screenshots/23-restricted-mobile.png) |
| CRM provider temporarily unavailable | [Unavailable](screenshots/14-unavailable-desktop.png) | [Unavailable](screenshots/24-unavailable-mobile.png) |
| Viewer lacks channel-manager standing ("… can link addresses") | [Actions disabled](screenshots/15-no-standing-desktop.png) | [Actions disabled](screenshots/25-no-standing-mobile.png) |
| Team has no CRM | [Set up CRM](screenshots/26-no-crm-desktop.png) | [Set up CRM](screenshots/27-no-crm-mobile.png) |
| Several addresses, none chosen (`?link=1`) | [Choose an address](screenshots/28-choose-address-desktop.png) | — |
| Another viewer links first while the dialog is open | [Refused, then linked](screenshots/29-live-change-while-linking-desktop.png) | — |
| Another viewer changes a contact being viewed | [Updated contact](screenshots/30-live-change-while-viewing-desktop.png) | — |
| Location results and link | [Location result](screenshots/31-location-results-desktop.png) · [Linked](screenshots/32-location-linked-desktop.png) | [Linked](screenshots/35-location-linked-mobile.png) |
| DeepCRM person search with the team customer object and no newer profile map; pressing the result submits the catalog object ID | [Person result](screenshots/39-legacy-deepcrm-person-desktop.png) | [Phone result](screenshots/40-legacy-deepcrm-person-mobile.png) |
| Location reverse lookup | [Location record](screenshots/33-location-reverse-desktop.png) | — |
| New location prefilled from the search | [Add location](screenshots/34-create-location-desktop.png) | — |
| HubSpot person before any positions are recorded | [Empty affiliations](screenshots/hubspot-1280-person-empty.png) | [Phone view](screenshots/hubspot-390-person-empty.png) |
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

The suggestion journey opens a routed Clients conversation whose contact is
linked to Casey Morgan, with a customer message that mentions first-name-only
Jessica, two phone numbers, an office address and a new business, plus a
message-scoped CC address. It verifies the visible rows and submitted payloads
at 1280 and 390 pixels, and that a row is at most two lines on a phone (the
owner chips of a "whose number?" row may wrap once more). Confirmation survives
reload and another viewer cannot act on the first viewer's pending
confirmation. The browser run uses stateful test responses; the API and worker
database suites verify persistence, authority checks, and the review job.

| State | Desktop | Phone |
| --- | --- | --- |
| Found in this message: six rows, CC name box, owner chips | [Open](screenshots/1280-found-open.png) | [Open](screenshots/390-found-open.png) |
| CC name typed, Add enabled | [Named](screenshots/1280-cc-named.png) | [Named](screenshots/390-cc-named.png) |
| Number added to the conversation's linked person | [Added](screenshots/1280-phone-linked-person.png) | [Added](screenshots/390-phone-linked-person.png) |
| Someone else… opens the record picker | [Whose number is …?](screenshots/1280-phone-someone-else.png) | [Picker](screenshots/390-phone-someone-else.png) |
| Provider confirmation, after reload | [Confirm](screenshots/1280-provider-confirmation.png) | [Confirm](screenshots/390-provider-confirmation.png) |
| Every detail settled: the block folds to one line | [6 details added](screenshots/1280-all-added-folded.png) | [6 details added](screenshots/390-all-added-folded.png) |
| Show unfolds the settled rows | [Added rows](screenshots/1280-all-added.png) | [Added rows](screenshots/390-all-added.png) |
| Some added, one not | [5 added · 1 not added](screenshots/1280-some-not-added-folded.png) | [5 added · 1 not added](screenshots/390-some-not-added-folded.png) |
| Cannot add: someone else confirming, CRM changed, unsupported | [Muted sentences](screenshots/1280-cannot-add.png) | [Muted sentences](screenshots/390-cannot-add.png) |
| Review deferred, small line with Retry | [Deferred](screenshots/1280-deferred-review.png) | [Deferred](screenshots/390-deferred-review.png) |
| Unknown provider outcome: Open records, no pasted link | [Couldn't confirm](screenshots/1280-outcome-unknown.png) | [Couldn't confirm](screenshots/390-outcome-unknown.png) |
| CC email being added elsewhere, Recheck | [Recheck](screenshots/1280-cc-recheck.png) | [Recheck](screenshots/390-cc-recheck.png) |

`Always` is not offered: the available UOA CRM delegation is interactive, and
the journey asserts the button is absent and that no request carries it. An
unattended, scoped, and revocable provider grant is required before such a
control could create future records automatically; see
[the CRM suggestion standard](../../standards/clients-crm-message-suggestions.md).
