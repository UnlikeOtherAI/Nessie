import NessieUI
import SwiftUI

/// A batch that has gone, is going, or ended without going: how far it got, why it waits, and who got it.
struct ReachDelivery: View {
  let api: ChatAPI
  let path: String
  let batch: ChatValue
  let endpoint: ChatValue
  let canResume: Bool
  let refresh: Int
  let resume: () -> Void
  let navigate: (String) -> Void
  private var status: String { batch["status"].text }
  private var going: Bool { status == "sending" || status == "paused" }
  private var ended: Bool { status == "cancelled" || status == "rejected" }

  var body: some View {
    let counts = batch["counts"]
    Section {
      LabeledContent(reachText("r.table.status"), value: reachText("r.status." + status))
      let started = reachWhen(batch["sentAt"])
      if !started.isEmpty {
        Text(reachText(status == "sent" ? "r.status.sentOn" : "r.status.startedOn", ["when": started]))
      }
      if going {
        let total = counts["recipients"].count
        let label = reachText("r.status.sentSoFar",
          ["sent": String(counts["sent"].count), "total": String(total)])
        let settled = ["sent", "failed", "unknown", "skipped"].reduce(0) { $0 + counts[$1].count }
        Text(label)
        NessieProgressBar(value: total > 0 ? Double(settled) / Double(total) : 0, label: label)
        if status == "paused" { pause }
        if batch["cancelRequested"].yes {
          Text(reachText("r.delivery.stopping"))
        } else if status == "sending" {
          Text(reachText("r.delivery.goingOut"))
        }
      } else if ended {
        Text(reachText("r.delivery.ended." + status))
      }
    }
    if !ended || counts["recipients"].count >= 1 {
      Section {
        ForEach(["sent", "replied", "failed", "unknown", "skipped"], id: \.self) { state in
          if state == "sent" || counts[state].count >= 1 {
            Text(reachCount("r.delivery.tally." + state, counts[state].count))
          }
        }
        if counts["unknown"].count >= 1 { Text(reachText("r.delivery.unknownExplained")).font(.footnote) }
      }
      ReachRecipients(api: api, path: path, counts: counts, refresh: refresh, navigate: navigate)
    }
  }

  @ViewBuilder private var pause: some View {
    let reason = batch["paused"]["reason"].text
    if !reason.isEmpty {
      NessieNotice(reachText("r.delivery.paused." + reason, ["when": reachWhen(batch["paused"]["until"])]),
        tone: .warning) {
        if reason == "credits" { Button(reachText("r.delivery.topUp")) { navigate("/admin/billing") } }
        if reason == "senderUnavailable" && !endpoint.id.isEmpty {
          Button(reachText("r.delivery.openChannel")) { navigate("/comms/accounts/" + endpoint.id) }
        }
        if canResume && ["credits", "authorization"].contains(reason) {
          Button(reachText("r.delivery.resume"), action: resume)
        }
      }
    }
  }
}

struct ReachRecipients: View {
  let api: ChatAPI
  let path: String
  let counts: ChatValue
  let refresh: Int
  let navigate: (String) -> Void
  @State private var query = ""
  @State private var state = ""
  @State private var rows: [ChatValue] = []
  @State private var total: Int?
  @State private var cursor = ""
  @State private var error = ""
  @State private var reading = UUID()
  @State private var pageCount = 1
  @State private var lastFilter: [String] = []
  @State private var busy = false
  @State private var refreshQueued = false

  var body: some View {
    Section(reachText("r.recipients.title")) {
      TextField(reachText("r.recipients.search"), text: $query)
      Picker(reachText("r.recipients.filterLabel"), selection: $state) {
        ForEach(["", "sent", "pending", "failed", "unknown", "skipped"], id: \.self) { key in
          Text(reachText("r.recipients.filters." + (key.isEmpty ? "all" : key)) +
            " (\(counts[key.isEmpty ? "recipients" : key].count))").tag(key)
        }
      }
      if let total, rows.count < total {
        Text(reachText("r.recipients.showing", ["shown": String(rows.count), "total": String(total)]))
          .font(.footnote)
      } else if !rows.isEmpty {
        Text(reachCount("r.recipients.count", total ?? rows.count)).font(.footnote)
      }
      if !error.isEmpty {
        ReachFailure(message: error) { Task { await load() } }
      } else if rows.isEmpty && !busy {
        Text(reachText("r.recipients.empty"))
      }
      ForEach(rows, id: \.id) { row in recipient(row) }
      if busy && rows.isEmpty { ProgressView() }
      if !cursor.isEmpty { Button(reachText("r.recipients.more")) { Task { await load(more: true) } }.disabled(busy) }
    }.task(id: [query, state]) { await load() }
    .onChange(of: refresh) { _, _ in
      if busy { refreshQueued = true } else { Task { await load() } }
    }
  }

  private func recipient(_ row: ChatValue) -> some View {
    let target = !row["conversationId"].text.isEmpty ? "/comms/conversations/" + row["conversationId"].text :
      row["contactId"].text.isEmpty ? "" : "/comms/customers/" + row["contactId"].text
    return Button { navigate(target) } label: {
      VStack(alignment: .leading) {
        Text(row.label + " · " + row["address"].text)
        Text(reachText("r.recipientStates." + row["state"].text) + " · " + row["language"].text)
        if row["state"].text == "unknown" { Text(reachText("r.recipients.unknownDetail")).font(.caption) }
        if row["skipReason"] != .null { Text(reachText("r.skipReasons." + row["skipReason"].text)) }
        if row["failure"] != .null { Text(reachText("r.recipients.failedWith", ["code": row["failure"].text])) }
        if row["state"].text == "sent" { Text(reachWhen(row["sentAt"])).font(.caption) }
      }
    }.disabled(target.isEmpty)
  }

  @MainActor private func load(more: Bool = false) async {
    if more && busy { return }
    let request = UUID()
    reading = request; busy = true
    let filter = [query, state]
    if filter != lastFilter { rows = []; total = nil; cursor = ""; pageCount = 1; lastFilter = filter }
    defer {
      if reading == request {
        busy = false
        if refreshQueued && !Task.isCancelled {
          refreshQueued = false
          Task { await load() }
        }
      }
    }
    do {
      var next = more ? cursor : "", refreshed = more ? rows : [], loaded = more ? pageCount : 0
      var all = total
      for _ in 0..<(more ? 1 : pageCount) {
        let page = try await api.get(reachURL(path + "/recipients", ["q": filter[0], "state": filter[1],
          "cursor": next]))
        guard reading == request && !Task.isCancelled else { return }
        var seen = Set(refreshed.map(\.id))
        refreshed += page["rows"].items.filter { seen.insert($0.id).inserted }
        if case let .number(value) = page["meta"]["total"] { all = Int(value) }
        next = page["meta"]["nextCursor"].text; loaded += 1
        if next.isEmpty { break }
      }
      rows = refreshed; total = all; pageCount = loaded; cursor = next; error = ""
    } catch {
      if reading == request && !Task.isCancelled {
        self.error = reachRefusal(error, reachText("r.recipients.loadFailed"))
      }
    }
  }
}
