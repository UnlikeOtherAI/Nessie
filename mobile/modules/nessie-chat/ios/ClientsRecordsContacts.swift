/// An assignment and its contact are separate reads. A move or merge between
/// them invalidates the list, including which contact opens first.
struct RecordsContacts {
  let contacts: [ChatValue]
  let linked: Set<String>

  init?(team: String, assignments: ChatValue, responses: [String: ChatValue]) {
    guard case .array(let rows) = assignments["identities"] else { return nil }
    var contacts: [ChatValue] = []
    var seen = Set<String>()
    for row in rows {
      let id = row["contactId"].text
      guard !id.isEmpty, !row.id.isEmpty, let response = responses[id],
        response["status"].text == "ready" else { return nil }
      let contact = response["contact"]
      guard contact.id == id, contact["teamId"].text == team,
        contact["identities"].items.contains(where: { $0.id == row.id }) else { return nil }
      if seen.insert(id).inserted { contacts.append(contact) }
    }
    self.contacts = contacts
    linked = Set(rows.map(\.id))
  }
}
