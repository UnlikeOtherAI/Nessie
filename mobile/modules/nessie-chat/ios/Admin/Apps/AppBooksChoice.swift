/// The first account is a default only on an unaddressed visit. Never substitute it for a missing account.
struct AppBooksChoice {
  let connectionID: String
  let proposalID: String?

  init(firstID: String, query: [String: String] = [:]) {
    connectionID = query["connection"] ?? firstID
    proposalID = query["connection"] == nil ? nil : query["proposal"]
  }

  func connection(in rows: [ChatValue]) -> ChatValue? {
    rows.first { $0.id == connectionID }
  }
}
