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
