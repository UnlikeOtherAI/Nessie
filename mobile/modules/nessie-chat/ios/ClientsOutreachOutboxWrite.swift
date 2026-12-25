import Foundation

extension ChatValue {
  var reachObject: [String: ChatValue] {
    if case let .object(values) = self { return values }
    return [:]
  }
}

/// PATCH increments the revision once but returns a separate read after the transaction.
/// Both an ordinary save and a replay can therefore return another person's later edit.
struct ReachOutboxWrite {
  let original: ChatValue
  let submitted: [String: ChatValue]

  /// The words as the server keeps them, with what it fills in written out. Two versions of an item's
  /// message are the same message when these are equal, however each of them was typed.
  static func settled(_ words: [String: ChatValue], on item: ChatValue) -> [String: ChatValue] {
    var words = item["message"].reachObject.merging(words) { _, new in new }
    words["body"] = .string((words["body"]?.text ?? "").replacingOccurrences(of: "\r\n", with: "\n"))
    if item["channel"].text == "email" {
      let subject = (words["subject"]?.text ?? "").replacingOccurrences(of: #"[\r\n]+"#, with: " ", options: .regularExpression)
      // The API uses ECMAScript trim, including BOM and excluding NEXT LINE.
      let trim = CharacterSet.whitespacesAndNewlines
        .union(CharacterSet(charactersIn: "\u{FEFF}")).subtracting(CharacterSet(charactersIn: "\u{0085}\u{200B}"))
      words["subject"] = .string(subject.trimmingCharacters(in: trim))
      words["senderEndpointId"] = words["senderEndpointId"] ?? item["endpointId"]
      words["to"] = words["to"] ?? item["recipient"]["address"]
      if words["cc"]?.text.isEmpty == true { words.removeValue(forKey: "cc") }
    }
    return words
  }

  /// The answer to this save, and nobody has changed the message since.
  func acknowledged(by returned: ChatValue) -> Bool {
    returned["revision"].count == original["revision"].count + 1
      && Self.settled([:], on: returned) == Self.settled(submitted, on: original)
  }

  func reconcile(_ returned: ChatValue, current: ChatValue, draft: [String: ChatValue],
    conflict: [String: ChatValue]?) throws -> (item: ChatValue, draft: [String: ChatValue], conflict: [String: ChatValue]?) {
    guard !original.id.isEmpty, returned.id == original.id, case .number = returned["revision"],
      case .object = returned["message"] else { throw URLError(.cannotParseResponse) }
    let latest = current["revision"].count > returned["revision"].count ? current : returned
    let server = latest["message"].reachObject
    guard latest["canChange"].yes else { return (latest, server, nil) }
    let acknowledged = acknowledged(by: returned) && latest["revision"] == returned["revision"]
      && server == returned["message"].reachObject
    // What was typed stays as typed: the space after a word in the subject is not taken away under the caret.
    if acknowledged && conflict == nil { return (latest, draft, nil) }
    // A refresh can already have installed the remote words or a conflict while PATCH was in flight.
    let local = draft == current["message"].reachObject ? submitted : draft
    return (latest, server, conflict ?? local)
  }
}
