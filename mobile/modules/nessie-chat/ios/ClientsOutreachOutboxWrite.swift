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

  private var expectedMessage: [String: ChatValue] {
    var words = original["message"].reachObject.merging(submitted) { _, new in new }
    words["body"] = .string((words["body"]?.text ?? "").replacingOccurrences(of: "\r\n", with: "\n"))
    if original["channel"].text == "email" {
      let subject = (words["subject"]?.text ?? "").replacingOccurrences(of: #"[\r\n]+"#, with: " ", options: .regularExpression)
      // The API uses ECMAScript trim, including BOM and excluding NEXT LINE.
      let trim = CharacterSet.whitespacesAndNewlines
        .union(CharacterSet(charactersIn: "\u{FEFF}")).subtracting(CharacterSet(charactersIn: "\u{0085}\u{200B}"))
      words["subject"] = .string(subject.trimmingCharacters(in: trim))
      if words["senderEndpointId"] == original["endpointId"] { words.removeValue(forKey: "senderEndpointId") }
    }
    return words
  }

  func reconcile(_ returned: ChatValue, current: ChatValue, draft: [String: ChatValue],
    conflict: [String: ChatValue]?) throws -> (item: ChatValue, draft: [String: ChatValue], conflict: [String: ChatValue]?) {
    guard !original.id.isEmpty, returned.id == original.id, case .number = returned["revision"],
      case .object = returned["message"] else { throw URLError(.cannotParseResponse) }
    let latest = current["revision"].count > returned["revision"].count ? current : returned
    let server = latest["message"].reachObject
    guard latest["canChange"].yes else { return (latest, server, nil) }
    let writeRevision = original["revision"].count + 1
    let acknowledged = returned["revision"].count == writeRevision && latest["revision"].count == writeRevision &&
      returned["message"].reachObject == expectedMessage && server == returned["message"].reachObject
    if acknowledged && conflict == nil {
      return (latest, draft == submitted ? server : draft, nil)
    }
    // A refresh can already have installed the remote words or a conflict while PATCH was in flight.
    let local = draft == current["message"].reachObject ? submitted : draft
    return (latest, server, conflict ?? local)
  }
}
