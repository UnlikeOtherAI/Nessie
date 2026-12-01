import SwiftUI

struct NewsletterPeople: View {
  @ObservedObject var store: NewsletterStore
  let form: Bool
  @State private var rows: [ChatValue] = []
  @State private var cursor = ""
  @State private var search = ""
  @State private var error = ""
  @State private var busy = false
  @State private var removing: ChatValue?
  @State private var generation = 0
  private var prefix: String { form ? "forms.signups." : "recipients." }
  private var filter: String { store.location.query("show", "all") }
  private var base: String { store.base + (form ? "/signups" : "/recipients") }
  var body: some View {
    Section {
      NewsletterChoices(title: prefix + "filterLabel", value: filter,
        options: (form ? ["all","pending","confirmed","added","blocked"] : ["all","opened","unopened","clicked","bounced","unsubscribed"])
          .map { ($0,newsletterText(prefix + "filters." + $0)) }) { store.open(store.location.setting("show",$0)) }
      TextField(newsletterText(prefix + "search"), text: $search)
        .onSubmit { store.open(store.location.setting("q",String(search.prefix(200)))) }
      if !error.isEmpty {
        Text(error).foregroundStyle(.red)
        Button(newsletterText("actions.retry")) { generation += 1 }
      } else if rows.isEmpty && !busy { Text(newsletterText(prefix + "empty")) }
      ForEach(rows, id: \.id) { row in
        DisclosureGroup(row.label.isEmpty ? row["email"].text : row.label) {
          Text(row["email"].text)
          Text(newsletterText(form ? "forms.signups.states." + row["state"].text : "outcomes." + row["outcome"].text))
          if form {
            Text(newsletterDate(row["createdAt"].text))
            if row["blockedCode"] != .null { Text(newsletterText("forms.signups.blocked." + row["blockedCode"].text)) }
            ForEach(row["flags"].items, id: \.self) { Text(newsletterText("forms.signups.flags." + $0.text)) }
            if row["state"].text == "pending" {
              Button(newsletterText("forms.signups.resend")) {
                store.perform {
                  try await store.api.get(base + "/" + row.id + "/resend", "POST", [:])
                  store.notice = newsletterText("forms.signups.resent", ["email":row["email"].text])
                  generation += 1
                }
              }
            }
            Button(newsletterText("forms.remove.confirm"), role: .destructive) { removing = row }
          } else {
            ForEach(["opens","clicks"], id: \.self) { LabeledContent(newsletterText("recipients." + $0), value: row[$0].count.formatted()) }
            if row["outcome"].text == "failed", !row["failure"].text.isEmpty {
              Text(failureMessage(row["failure"].text))
            }
            if !row["lastActivityAt"].text.isEmpty { LabeledContent(newsletterText("recipients.lastActivity"), value: newsletterDate(row["lastActivityAt"].text)) }
            if row["bounce"] != .null { Text(newsletterText("recipients.bounce." + row["bounce"].text)) }
            if row["unsubscribe"] != .null {
              Text(newsletterText("recipients.scope." + row["unsubscribe"]["scope"].text))
              if row["unsubscribe"]["reason"] != .null { Text(newsletterText("reasons." + row["unsubscribe"]["reason"].text)) }
            }
          }
          if let path = recordPath(row["record"]) {
            Button(newsletterText("recipients.openContact", ["name":row.label.isEmpty ? row["email"].text : row.label])) { store.open(path) }
          }
        }
      }
      if busy { ProgressView() }
      if !cursor.isEmpty {
        Button(newsletterText("recipients.more")) { Task { await load(more: true) } }.disabled(busy)
      }
    }
    .onAppear { search = store.location.query("q") }
    .task(id: generation) { await load(more: false) }
    .confirmationDialog(newsletterText("forms.remove.title", ["email":removing?["email"].text ?? ""]),
      isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
      titleVisibility: .visible, presenting: removing) { row in
      Button(newsletterText("forms.remove.confirm"), role: .destructive) {
        store.perform {
          try await store.api.get(base + "/" + row.id, "DELETE", ["delete":true])
          generation += 1
          await store.refresh()
        }
      }
    } message: { row in Text(newsletterText(row["state"].text == "added" ? "forms.remove.bodyAdded" : "forms.remove.body")) }
  }
  private func recordPath(_ record: ChatValue) -> String? {
    let parts = ["provider","teamKey","recordId"].map { record[$0].text }
    guard parts.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." }), ["deepcrm","hubspot"].contains(parts[0]) else { return nil }
    let safe = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))
    return "/comms/customers/" + parts.compactMap { $0.addingPercentEncoding(withAllowedCharacters: safe) }.joined(separator: "/")
  }
  private func failureMessage(_ code: String) -> String {
    switch code {
    case "NEWSLETTER_ADDRESS_INVALID": return newsletterText("recipients.failures.addressInvalid")
    case "NEWSLETTER_CONNECTION_LOST": return newsletterText("recipients.failures.connectionLost")
    case "NEWSLETTER_OUTCOME_UNKNOWN": return newsletterText("recipients.failures.outcomeUnknown")
    default: return code
    }
  }
  private func load(more: Bool) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      var url = URLComponents()
      url.path = base
      var items = [URLQueryItem(name:"filter", value:filter)]
      if more { items.append(URLQueryItem(name:"cursor", value:cursor)) }
      if !store.location.query("q").isEmpty { items.append(URLQueryItem(name:"q", value:store.location.query("q"))) }
      url.queryItems = items
      let page = try await store.api.get(url.string ?? base)
      try Task.checkCancellation()
      rows = (more ? rows : []) + page["rows"].items
      cursor = page["meta"]["nextCursor"].text
      error = ""
    } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
  }
}
