import SwiftUI

/// "From Help email → casey@acme.example". A Facebook or Instagram customer's address is a Page-scoped id
/// and a Nessie customer's reply goes to their Nessie messages, so those say the name.
func inboxReplyLine(_ stream: ChatValue, endpoints: [ChatValue]) -> String {
  guard stream != .null else { return "" }
  let provider = stream["provider"].text
  let from = endpoints.first { $0.id == stream["endpointId"].text }?.label ?? ""
  let to = ["facebook", "instagram", "nessie"].contains(provider)
    ? inboxCustomerName(stream["customerDisplayName"].text, provider: provider) : stream["customerAddress"].text
  return inboxFormat("composer.fromTo",
    ["from": from.isEmpty ? inboxText("queue.accountUnavailable") : from, "to": to])
}

/// The same line with the stream's subject, so two threads with one person can be told apart.
func inboxReplyChoice(_ stream: ChatValue, endpoints: [ChatValue], topic: String) -> String {
  let subject = stream["subject"].text
  return inboxReplyLine(stream, endpoints: endpoints) + " · " + (subject.isEmpty ? topic : subject)
}

/// Says beforehand that a translated conversation's reply leaves in the client's language.
struct ClientsInboxSentIn: View {
  let detail: ChatValue

  private var target: String {
    let policy = detail["clientLanguagePolicy"]
    let preferred = policy["preferredLanguage"].text
    return preferred.isEmpty ? policy["languages"].items.first?.text ?? "" : preferred
  }

  var body: some View {
    let translation = detail["translation"]
    if translation["active"].yes && !target.isEmpty && target != "und"
      && inboxLanguage(target) != inboxLanguage(translation["targetLanguage"].text) {
      Text(inboxFormat("composer.sentIn", ["language": inboxLanguageName(target)]))
        .font(.caption).foregroundStyle(.secondary)
    }
  }
}
