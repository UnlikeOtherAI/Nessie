import SwiftUI

struct ClientsFormsMessages: View {
  let api: ChatAPI
  let form: ChatValue
  let query: [URLQueryItem]
  let navigate: (String) -> Void
  let updateCounts: (ChatValue) -> Void
  @State private var draft = ""
  @State private var rows: [ChatValue]?
  @State private var meta: ChatValue = .null
  @State private var active: OpenMessage?
  @State private var problem: String?
  @State private var loadingMore = false
  @State private var revision = 0
  @State private var key = UUID()

  private struct OpenMessage: Identifiable {
    let row: ChatValue
    var id: String { row.id }
  }
  private let filters = ["all", "unread", "marketing"]
  private var filter: String {
    let value = query.first { $0.name == "show" }?.value ?? ""
    return filters.contains(value) ? value : "all"
  }
  private var search: String { boundedSearch(query.first { $0.name == "q" }?.value ?? "") }

  private func boundedSearch(_ text: String) -> String {
    var length = 0
    return String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix { character in
      length += String(character).utf16.count
      return length <= 200
    })
  }
  private var path: String { formsAPI + "/" + form.id + "/submissions" }

  var body: some View {
    Section {
      TextField(formsText("submissions.search"), text: $draft)
        .submitLabel(.search).onSubmit { setQuery(filter, draft) }
        .onChange(of: draft) { _, value in
          if value.isEmpty && !search.isEmpty { setQuery(filter, "") }
        }
      Picker(formsText("submissions.filterLabel"), selection: Binding(get: { filter }, set: { setQuery($0, draft) })) {
        ForEach(filters, id: \.self) { value in
          let count = meta["counts"][value]
          Text(formsText("submissions.filters." + value) + (count == .null || value == "all" ? "" : " (\(count.count))")).tag(value)
        }
      }
      if let problem {
        ClientsFormsProblem(message: problem) { revision += 1 }
      }
      if let rows {
        if rows.isEmpty {
          Text(formsText(form["counts"]["total"].count == 0 ? "submissions.nobodyYet" : "submissions.empty"))
        }
        if !rows.isEmpty { Text(countLine(rows.count)).font(.footnote).foregroundStyle(.secondary) }
        ForEach(rows, id: \.id) { row in
          Button { active = OpenMessage(row: row) } label: {
            VStack(alignment: .leading, spacing: 4) {
              Text(sender(row)).fontWeight(row["readAt"] == .null ? .bold : .regular)
              if !row["name"].text.isEmpty { Text(row["email"].text).font(.footnote) }
              if let field = form["fields"].items.first(where: { $0["kind"].text == "textarea" }) {
                Text(answer(row, field: field)).lineLimit(2)
              }
              Text(messageDate(row)).font(.caption)
              if !["", "none"].contains(row["marketing"].text) {
                Text(formsText("submissions.marketing." + row["marketing"].text))
                  .font(.caption.weight(.semibold)).foregroundStyle(.secondary)
              }
            }
          }.buttonStyle(.plain)
        }
        if !meta["nextCursor"].text.isEmpty {
          Button(formsText(loadingMore ? "submissions.loadingMore" : "submissions.more")) {
            Task { await page(more: true) }
          }.disabled(loadingMore)
        }
      } else if problem == nil { ProgressView(formsText("submissions.loading")) }
    }
    .task(id: [filter, search, String(revision)]) {
      draft = search
      await page(more: false)
    }
    .sheet(item: $active, onDismiss: { revision += 1 }) { opened in
      ClientsFormsMessage(api: api, form: form, row: opened.row) { route in
        active = nil
        navigate(route)
      }
    }
  }

  /// How many match, and how many of them are on screen when a page is all there is so far.
  private func countLine(_ shown: Int) -> String {
    let total = meta["total"].count
    if shown < total {
      return formsText("submissions.showing")
        .replacingOccurrences(of: "{{total, number}}", with: total.formatted())
        .replacingOccurrences(of: "{{shown, number}}", with: shown.formatted())
    }
    let form = total == 1 ? "_one" : (2...4).contains(total) ? "_few" : "_other"
    return formsText("submissions.count" + form).replacingOccurrences(of: "{{count, number}}", with: total.formatted())
  }

  private func setQuery(_ value: String, _ text: String) {
    let text = boundedSearch(text)
    guard value != filter || text != search else { return }
    var route = "/comms/contact-forms/" + form.id + "?tab=messages"
    if value != "all" { route += "&show=" + value }
    if !text.isEmpty { route += "&q=" + formsSegment(text) }
    navigate(route)
  }

  private func page(more: Bool) async {
    if more {
      guard !loadingMore, !meta["nextCursor"].text.isEmpty else { return }
      loadingMore = true
    } else {
      key = UUID()
      rows = nil
      meta = .null
      loadingMore = false
    }
    let request = key
    defer { if request == key { loadingMore = false } }
    var url = path + "?filter=" + filter
    if !search.isEmpty { url += "&q=" + formsSegment(search) }
    if more { url += "&cursor=" + formsSegment(meta["nextCursor"].text) }
    problem = nil
    do {
      let result = try await api.get(url)
      try Task.checkCancellation()
      guard key == request else { return }
      let previous = more ? rows ?? [] : []
      let priorIDs = Set(previous.map(\.id))
      rows = previous + result["submissions"].items.filter { !priorIDs.contains($0.id) }
      meta = result["meta"]
      if !more { updateCounts(meta["counts"]) }
    } catch { if key == request && !Task.isCancelled { problem = formsRefusal(error, formsText("submissions.loadFailed")) } }
  }
}

private func sender(_ row: ChatValue) -> String { row["name"].text.isEmpty ? row["email"].text : row["name"].text }
private func messageDate(_ row: ChatValue) -> String {
  let value = row["createdAt"].text
  return (chatDate(value) ?? ISO8601DateFormatter().date(from: value))?.formatted() ?? value
}
private func answer(_ row: ChatValue, field: ChatValue) -> String {
  let value = row["values"][field["tag"].text]
  let values = value.items.isEmpty ? [value.text] : value.items.map(\.text)
  guard values.contains(where: { !$0.isEmpty }) else { return "—" }
  if ["checkbox", "consent"].contains(field["kind"].text) { return formsText("submissions.yes") }
  return values.map { v in field["options"].items.first { $0["value"].text == v }?["label"].text ?? v }.joined(separator: ", ")
}

private struct ClientsFormsMessage: View {
  let api: ChatAPI
  let form: ChatValue
  let row: ChatValue
  let navigate: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var readProblem: String?
  @State private var deleteProblem: String?
  @State private var confirming = false
  @State private var busy = false
  private var path: String { formsAPI + "/" + form.id + "/submissions/" + row.id }

  var body: some View {
    NavigationStack {
      ThemedList {
        Section {
          Text(row["email"].text).textSelection(.enabled)
          Text(formsString("submissions.dialog.lead", "when", messageDate(row)))
          if row["marketing"].text != "none" { Text(formsText("submissions.marketing." + row["marketing"].text)) }
          ForEach(row["flags"].items, id: \.self) { Text(formsText("submissions.flags." + $0.text)) }
        }
        ForEach(form["fields"].items.filter { $0["kind"].text != "email" }, id: \.self) { field in
          VStack(alignment: .leading) {
            Text(field["label"].text).font(.caption).foregroundStyle(.secondary)
            Text(answer(row, field: field)).textSelection(.enabled)
          }
        }
        Text(row["pageOrigin"].text.isEmpty ? formsText("submissions.from." + row["source"].text)
          : formsString("submissions.from.site", "origin", row["pageOrigin"].text))
        if let place = publicFormPlace(row) {
          Text(place.isEmpty ? formsText("location.unknown") : formsString("location.known", "place", place))
          if !place.isEmpty { PublicFormLocationCredit() }
        }
        if !row["ipAddress"].text.isEmpty {
          Text(formsString("location.ipValue", "address", row["ipAddress"].text))
        }
        if let readProblem { ClientsFormsProblem(message: readProblem) { Task { await markRead() } } }
        if let replyURL {
          Link(formsText("submissions.dialog.reply"), destination: replyURL)
        }
        if row["record"] != .null {
          Button(formsText("submissions.dialog.openRecord")) {
            let ref = row["record"]
            let parts = ["provider", "teamKey", "recordId"].map { formsSegment(ref[$0].text) }
            navigate("/comms/customers/" + parts.joined(separator: "/"))
          }
        }
        Button(formsText("submissions.dialog.remove"), role: .destructive) { confirming = true }
        if let deleteProblem { Text(deleteProblem).foregroundStyle(.red) }
      }
      .navigationTitle(sender(row))
      .toolbar { Button(formsText("close")) { dismiss() } }
      .disabled(busy)
      .task { if row["readAt"] == .null { await markRead() } }
      .alert(formsText("submissions.dialog.removeAsk"), isPresented: $confirming) {
        Button(formsText("actions.cancel"), role: .cancel) {}
        Button(formsText("submissions.dialog.remove"), role: .destructive) { Task { await remove() } }
      }
    }.interactiveDismissDisabled(busy)
  }
  private var replyURL: URL? {
    URL(string: "mailto:" + formsSegment(row["email"].text) + "?subject=" + formsSegment("Re: " + form["title"].text))
  }
  private func markRead() async {
    do { try await api.get(path, "PATCH", ["read": true]); readProblem = nil }
    catch { if !Task.isCancelled { readProblem = formsRefusal(error, formsText("submissions.loadFailed")) } }
  }
  private func remove() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do { try await api.get(path, "DELETE", ["delete": true]); dismiss() }
    catch { deleteProblem = formsRefusal(error, formsText("submissions.removeFailed")) }
  }
}
