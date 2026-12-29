// Run against the same matcher that admits installed SwiftUI pages.
let examples: [(String, ClientsSection)] = [
  ("/comms/dashboard", .dashboard),
  ("/comms/tasks/new?provider=deepcrm&recordId=p1", .dashboard),
  ("/comms/conversations/c1/client?view=mine", .inbox),
  ("/comms/customers/p1", .contacts),
  ("/comms/customers/deepcrm/t1/p1?section=history", .records),
  ("/comms/records/deepcrm/t1/company/c1?section=relationships", .records),
  ("/comms/accounts/c1/activity/threads/t2/replies/m3", .accounts),
  ("/comms/newsletter/campaigns/c1/content", .newsletterContent),
  ("/comms/outbox/i1", .outbox),
  ("/comms/fields/person?objectId=p1", .crmSettings),
  ("/comms/contact-forms/f1?tab=submissions&q=ice%20cream", .forms),
  ("/mail/gmail/a1/threads/t1?folder=inbox", .mail),
  ("/compose/clients-contacts", .addContacts),
  ("/compose/clients-list", .addContacts),
  ("/compose/clients-channel", .connect),
  ("/compose/clients-intro", .settings),
  ("/calendar?schedule=1&guest=a%2Bb%40example.test", .calendarPlan),
  ("/calendar/events/e1", .calendarPlan),
  ("/calendar/crews/c1", .calendarPlan),
  ("/calendar/places/p1", .calendarPlan),
  ("/calendar/bookables/b1", .calendarPlan),
]
for (address, expected) in examples {
  precondition(ClientsRoute(path: address)?.section == expected, address)
}
for address in ["/comms", "/comms/no-such-page", "/compose/ticket",
                "/comms/accounts/id/invalid", "/mail/invalid", "/comms/dashboard/missing", "/calendar#invalid", "/calendar/events", "/calendar/unknown/1", "/finance", "/settings/accounts", "/contact/f1", "//external.test"] {
  precondition(ClientsRoute(path: address)?.section == nil, address)
}

let calendar = ClientsRoute(path: "/calendar?schedule=1&guest=a%2Bb%40example.test")!
precondition(calendar.query["guest"] == "a+b@example.test")
precondition(ClientsRoute(path: calendar.with(query: ["schedule": nil]))?.query == ["guest": "a+b@example.test"])

let identifier = "11111111-1111-4111-8111-111111111111"
precondition(ClientsLink.segment(identifier) == identifier)
precondition(ClientsLink.segment("a/b+c&d=e") == "a%2Fb%2Bc%26d%3De")
precondition(ClientsLink.path(["comms", "conversations", identifier]) == "/comms/conversations/" + identifier)

precondition(!RecordsAddress.pickerReady([]))
precondition(!RecordsAddress.pickerReady(["CRM_MAPPING_INVALID"]))
precondition(!RecordsAddress.pickerReady(["ready", "CRM_UNAVAILABLE"]))
precondition(RecordsAddress.pickerReady(["ready"]))

// A submitted search is narrower than the Deleted list, and a failed read proves neither is empty.
let deleted = RecordsAddress("/comms/locations?state=deleted&q=Harbour")
for code in ["CRM_MODEL_UNCONFIGURED", "CRM_MAPPING_INVALID", "CRM_MODEL_CONFLICT"] {
  for admin in [true, false] {
    let key = (admin ? "fields.errors." : "fields.memberErrors.") + code
    precondition(deleted.directoryMessages(statuses: [code], canConfigure: admin, hasRecords: false,
      emptyKey: "profiles.noLocations") == [key])
  }
}
precondition(deleted.directoryMessages(statuses: ["ready"], canConfigure: false, hasRecords: false,
  emptyKey: "profiles.noLocations") == ["profiles.noMatch"])
let cleared = RecordsAddress(deleted.updating(["q": ""]))
precondition(cleared.directoryMessages(statuses: ["ready"], canConfigure: false, hasRecords: false,
  emptyKey: "profiles.noLocations") == ["recordLifecycle.empty"])
precondition(cleared.directoryMessages(statuses: ["ready"], canConfigure: false, hasRecords: true,
  emptyKey: "profiles.noLocations").isEmpty)
let locations = RecordsAddress(cleared.updating(["state": "active"]))
precondition(locations.directoryMessages(statuses: ["ready"], canConfigure: false, hasRecords: false,
  emptyKey: "profiles.noLocations") == ["profiles.noLocations"])

// Opening History must never make the second contact the first when a read is incomplete.
func addressLink(_ id: String, _ contact: String) -> ChatValue {
  .object(["id": .string(id), "contactId": .string(contact)])
}
func linkedResponse(_ id: String, _ links: [String], team: String = "t1") -> ChatValue {
  .object(["status": .string("ready"), "contact": .object([
    "id": .string(id), "teamId": .string(team),
    "identities": .array(links.map { .object(["id": .string($0)]) })
  ])])
}
let assignments: ChatValue = .object(["identities": .array([
  addressLink("email", "a"), addressLink("phone", "b"), addressLink("other", "a")
])])
let secondContact = linkedResponse("b", ["phone"])
func linked(_ first: ChatValue?) -> RecordsContacts? {
  var responses = ["b": secondContact]
  responses["a"] = first
  return RecordsContacts(team: "t1", assignments: assignments, responses: responses)
}
precondition(linked(nil) == nil)
precondition(linked(.object(["status": .string("merged")])) == nil)
precondition(linked(linkedResponse("a", ["email"])) == nil)
precondition(linked(linkedResponse("a", ["email", "other"], team: "t2")) == nil)
precondition(linked(linkedResponse("b", ["email", "other"])) == nil)
let recovered = linked(linkedResponse("a", ["email", "other"]))
precondition(recovered?.contacts.map(\.id) == ["a", "b"])
precondition(recovered?.linked == Set(["email", "phone", "other"]))
precondition(RecordsContacts(team: "t1", assignments: .object(["identities": .array([])]),
  responses: [:])?.contacts.isEmpty == true)

var lookup = ContactSearch()
func directory(_ status: String) -> ChatValue {
  .object(["scopes": .array([.object(["status": .string(status)])]), "records": .array([])])
}
precondition(ContactSearch.directoryReady(directory("ready")))
precondition(!ContactSearch.directoryReady(directory("UNAVAILABLE")))
lookup.text = "Harbour"
lookup.append([.string("first")], next: "more", for: "Harbour", kind: "person")
lookup.text = " Harbour "
precondition(lookup.rows.count == 1 && lookup.cursor == "more")
lookup.text = "New"
lookup.append([.string("late")], next: "old", for: "Harbour", kind: "person")
precondition(lookup.rows.isEmpty && lookup.cursor.isEmpty && !lookup.searched)
lookup.append([.string("second")], next: "more", for: "New", kind: "person")
lookup.kind = "business"
lookup.append([.string("late person")], next: "old", for: "New", kind: "person")
precondition(lookup.rows.isEmpty && lookup.cursor.isEmpty && !lookup.searched)
