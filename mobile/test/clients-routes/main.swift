// Run against the same matcher that admits installed SwiftUI pages.
let examples: [(String, ClientsPageRoute)] = [
  ("/comms/dashboard", .work),
  ("/comms/tasks/new?provider=deepcrm&recordId=p1", .work),
  ("/comms/conversations/c1/client?view=mine", .inbox),
  ("/comms/customers/p1", .contacts),
  ("/comms/customers/deepcrm/t1/p1?section=history", .contacts),
  ("/comms/records/deepcrm/t1/company/c1?section=relationships", .records),
  ("/comms/accounts/c1/activity/threads/t2/replies/m3", .accounts),
  ("/comms/newsletter/campaigns/c1/content", .newsletter),
  ("/comms/outbox/i1", .outreach),
  ("/comms/fields/person?objectId=p1", .settings),
  ("/comms/contact-forms/f1?tab=submissions&q=ice%20cream", .forms),
  ("/mail/gmail/a1/threads/t1?folder=inbox", .mail),
  ("/calendar?schedule=1&guest=a%2Bb%40example.test", .calendar),
]
for (address, expected) in examples {
  precondition(ClientsPageRoute(address) == expected, address)
}
for address in ["/comms", "/comms/no-such-page", "/comms/inbox/extra", "/mail/gmail",
                "/finance", "/settings/accounts", "/contact/f1", "//external.test", "comms/tasks"] {
  precondition(ClientsPageRoute(address) == nil, address)
}
