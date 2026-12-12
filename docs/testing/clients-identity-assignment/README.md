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
| Observed email and number, neither linked | Not linked · Link | Separate links |
| One-step link dialog | Link casey@acme.example to… | Link dialog |
| Search has no match; New person/business offered | No match | No match |
| Results name their type | Person, business, location | Business result |
| Pressing a result links the exact row | Linked to Harbour Workshop | Linked to New Workshop |
| Conversation doorway | address → record · Change | — |
| CRM record reverse lookup | Linked emails and numbers | — |
| Unlink in the row's … menu, no confirmation | Row menu · Unlinked | Unlinked |
| New business prefilled from the search, linked at once | Add business | — |
| Concurrent change refused, then pressed again | This contact just changed | Refusal |
| Person linked while the email keeps its business | Separate links | Separate links |
| CRM record restricted to this viewer | Restricted | Restricted |
| CRM provider temporarily unavailable | Unavailable | Unavailable |
| Viewer lacks channel-manager standing ("… can link addresses") | Actions disabled | Actions disabled |
| Team has no CRM | Set up CRM | Set up CRM |
| Several addresses, none chosen (`?link=1`) | Choose an address | — |
| Another viewer links first while the dialog is open | Refused, then linked | — |
| Another viewer changes a contact being viewed | Updated contact | — |
| Location results and link | Location result · Linked | Linked |
| DeepCRM person search with the team customer object and no newer profile map; pressing the result submits the catalog object ID | Person result | Phone result |
| Location reverse lookup | Location record | — |
| New location prefilled from the search | Add location | — |
| HubSpot person before any positions are recorded | Empty affiliations | Phone view |
| HubSpot affiliation name starts with the person alone | Default | Phone form |
| HubSpot affiliation name can be edited | Edited name, person and business | Phone form |
| HubSpot affiliation dates and save control | — | Phone form, scrolled |
| HubSpot business → People | Business view | Phone view |
| HubSpot person → Affiliations | Person view | Phone view |
| DeepCRM person before any positions are recorded | Empty affiliations | Phone view |
| DeepCRM affiliation name starts with the person alone | Default | Phone form |
| DeepCRM affiliation name can be edited | Edited name, person and business | Phone form |
| DeepCRM affiliation dates and save control | — | Phone form, scrolled |
| DeepCRM business → People | Business view | Phone view |
| DeepCRM person → Affiliations | Person view | Phone view |

The client language-policy journey also verifies that an unsaved draft remains
visible when another viewer changes the saved policy: desktop
and phone.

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
| Found in this message: six rows, CC name box, owner chips | Open | Open |
| CC name typed, Add enabled | Named | Named |
| Number added to the conversation's linked person | Added | Added |
| Someone else… opens the record picker | Whose number is …? | Picker |
| Provider confirmation, after reload | Confirm | Confirm |
| Every detail settled: the block folds to one line | 6 details added | 6 details added |
| Show unfolds the settled rows | Added rows | Added rows |
| Some added, one not | 5 added · 1 not added | 5 added · 1 not added |
| Cannot add: someone else confirming, CRM changed, unsupported | Muted sentences | Muted sentences |
| Review deferred, small line with Retry | Deferred | Deferred |
| Unknown provider outcome: Open records, no pasted link | Couldn't confirm | Couldn't confirm |
| CC email being added elsewhere, Recheck | Recheck | Recheck |

`Always` is not offered: the available UOA CRM delegation is interactive, and
the journey asserts the button is absent and that no request carries it. An
unattended, scoped, and revocable provider grant is required before such a
control could create future records automatically; see
[the CRM suggestion standard](../../standards/clients-crm-message-suggestions.md).
