import SwiftUI

struct NewsletterPeople: View {
  @ObservedObject var store: NewsletterStore
  let form: Bool
  @State private var rows: [ChatValue] = []
  @State private var cursor = ""
  @State private var total: Int?
  @State private var search = ""
  @State private var error = ""
  @State private var busy = false
  @State private var removing: ChatValue?
  @State private var generation = 0
  @State private var request = UUID()
  @State private var loadedFor: ClientsReadKey?
  private var prefix: String { form ? "forms.signups." : "recipients." }
  private var filter: String { store.location.query("show", "all") }
  private var base: String { store.base + (form ? "/signups" : "/recipients") }
  private var query: String { store.location.query("q") }
  private var key: ClientsReadKey {
    ClientsReadKey(grant: ClientsGrant(store.api), query: ["filter": filter, "q": query])
  }
  private var current: Bool { loadedFor == key && store.ready }
  var body: some View {
    Section {
      NewsletterChoices(title: prefix + "filterLabel", value: filter,
        options: (form ? ["all","pending","confirmed","added","blocked"] : ["all","opened","unopened","clicked","bounced","unsubscribed"])
          .map { ($0, filterTitle($0)) }) { store.open(store.location.setting("show",$0)) }
      TextField(newsletterText(prefix + "search"), text: $search)
        .onSubmit { store.open(store.location.setting("q",String(search.prefix(200)))) }
      if current && error.isEmpty { Text(countLine).font(.caption) }
      if current && !error.isEmpty {
        Text(error).foregroundStyle(.red)
        Button(newsletterText("actions.retry")) { generation += 1 }
      } else if current && rows.isEmpty && !busy { Text(emptyText) }
      ForEach(current ? rows : [], id: \.id) { row in
        DisclosureGroup(row.label.isEmpty ? row["email"].text : row.label) {
          Text(row["email"].text)
          Text(newsletterText(form ? "forms.signups.states." + row["state"].text : "outcomes." + row["outcome"].text))
          if form {
            Text(newsletterSignupDetail(row))
            LabeledContent(newsletterText("forms.signups.signedUp"), value: newsletterDate(row["createdAt"].text))
            LabeledContent(newsletterText("forms.signups.from"), value: newsletterSignupSource(row))
            if let place = publicFormPlace(row) {
              Text(place.isEmpty ? newsletterText("forms.location.unknown")
                : newsletterText("forms.location.known", ["place": place]))
              if !place.isEmpty { PublicFormLocationCredit() }
            }
            if !row["ipAddress"].text.isEmpty {
              Text(newsletterText("forms.location.ipAddress", ["address": row["ipAddress"].text]))
            }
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
      if busy || !current { ProgressView() }
      if current && !cursor.isEmpty {
        Button(newsletterText("recipients.more")) { Task { await load(more: true) } }.disabled(busy)
      }
    }
    .onChange(of: query, initial: true) { _, value in search = value }
    .onChange(of: key) { _, _ in removing = nil }
    .task(id: NewsletterPeopleLoad(key: key, ready: store.ready, generation: generation)) {
      if store.ready { await load(more: false) }
    }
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
  /** The strip's numbers are the whole form's or send's, so they do not change with the page on screen. */
  private func filterTitle(_ value: String) -> String {
    let title = newsletterText(prefix + "filters." + value)
    let counts = store.item["counts"]
    let number: Int? = !form ? newsletterRecipientCount(counts, value)
      : value == "all" || counts == .null ? nil : counts[value].count
    return number.map { title + " (" + $0.formatted() + ")" } ?? title
  }
  private var countLine: String {
    if let total, rows.count < total {
      return newsletterText(prefix + "showing", ["shown": rows.count.formatted(), "total": total.formatted()])
    }
    return newsletterText(prefix + "count", ["count": (total ?? rows.count).formatted()])
  }
  private var emptyText: String {
    let counts = store.item["counts"]
    let nobody = form && counts != .null
      && ["added", "blocked", "confirmed", "pending"].allSatisfy { counts[$0].count == 0 }
    return newsletterText(prefix + (nobody ? "nobodyYet" : "empty"))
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
  @MainActor private func load(more: Bool) async {
    guard store.ready, !more || current && !busy else { return }
    let scope = key
    let read = UUID()
    request = read
    busy = true
    defer { if request == read { busy = false } }
    do {
      var url = URLComponents()
      url.path = base
      var items = [URLQueryItem(name:"filter", value:filter)]
      if more { items.append(URLQueryItem(name:"cursor", value:cursor)) }
      if !query.isEmpty { items.append(URLQueryItem(name:"q", value:query)) }
      url.queryItems = items
      let page = try await store.api.get(url.string ?? base)
      guard !Task.isCancelled, request == read, key == scope, store.ready else { return }
      rows = (more ? rows : []) + page["rows"].items
      cursor = page["meta"]["nextCursor"].text
      total = page["meta"]["total"] == .null ? nil : page["meta"]["total"].count
      loadedFor = scope
      error = ""
    } catch {
      guard !Task.isCancelled, request == read, key == scope, store.ready else { return }
      if !current || inboxAccessLost(error) { rows = []; cursor = "" }
      loadedFor = scope
      self.error = newsletterRefusal(error, newsletterText("report.loadFailed"))
    }
  }
}

private struct NewsletterPeopleLoad: Equatable {
  let key: ClientsReadKey
  let ready: Bool
  let generation: Int
}
