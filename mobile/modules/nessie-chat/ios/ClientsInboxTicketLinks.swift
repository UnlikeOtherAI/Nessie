import SwiftUI

/// The tickets made from a conversation: where each stands in triage, and how many the reader may not open.
struct ClientsInboxTicketLinks: View {
  let tickets: [ChatValue]
  let hidden: Int
  let navigate: (String) -> Void

  var body: some View {
    ForEach(tickets, id: \.self) { ticket in
      VStack(alignment: .leading, spacing: 2) {
        Text(inboxFormat("tickets.chip", ["title": ticket["title"].text]))
        let triage = ticket["triage"].text
        if !triage.isEmpty {
          Text(inboxText("triage." + triage) + " · " + status(ticket["status"].text)).font(.caption)
          Text(inboxText("triage." + triage + "Help")).font(.caption).foregroundStyle(.secondary)
        }
        if !ticket["projectId"].text.isEmpty {
          Button(inboxText("tickets.open")) {
            navigate(inboxPath("/projects/" + inboxSegment(ticket["projectId"].text) + "/board",
              ["task": ticket["taskId"].text]))
          }.buttonStyle(.borderless)
        }
      }
    }
    if hidden > 0 {
      let language = chatLocale().language.languageCode?.identifier ?? "en"
      let form = hidden == 1 ? "one" : language == "cs" && (2...4).contains(hidden) ? "few" : "other"
      Text(inboxFormat("tickets.hidden_" + form, ["count": String(hidden)])).font(.caption)
        .foregroundStyle(.secondary)
    }
  }

  private func status(_ value: String) -> String {
    let key = "task.status." + value
    let text = inboxText(key)
    return text == key ? value.replacingOccurrences(of: "_", with: " ") : text
  }
}
