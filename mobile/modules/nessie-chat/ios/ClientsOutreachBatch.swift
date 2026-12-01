import SwiftUI

struct ReachBatch: View {
  let api: ChatAPI
  let id: String
  let navigate: (String) -> Void
  @State private var batch = ChatValue.null
  @State private var rights = ReachRights()
  @State private var editing = false
  @State private var reviewing = false
  @State private var cancelling = false
  @State private var busy = false
  @State private var error = ""
  var path: String { reachRoot + "/batches/" + id }
  var status: String { batch["status"].text }
  var endpoint: ChatValue { rights.endpoints.first { $0.id == batch["endpoint"].id } ?? .null }
  var editable: Bool { ["draft", "proposed"].contains(status) }
  var writer: Bool { rights.admin || endpoint["canManage"].yes }
  var sender: Bool {
    endpoint["canReply"].yes && endpoint["status"].text == "active" &&
      (status != "proposed" || endpoint["canManage"].yes) && endpoint["whatsAppTemplateSender"] != .flag(false)
  }

  var body: some View {
    List {
      if !error.isEmpty { ReachFailure(message: error) { Task { await load() } } }
      if batch != .null {
        Section {
          LabeledContent(reachText("r.table.status"), value: reachText("r.status." + status))
          LabeledContent(reachText("r.setup.channel"), value: batch["endpoint"].label)
          LabeledContent(reachText("r.purpose.label"), value: reachText("r.purpose." + batch["purpose"].text))
          if let date = reachDate(batch["scheduledFor"].text) {
            LabeledContent(reachText("r.setup.whenAt"), value: date.formatted())
          }
          if !batch["body"].text.isEmpty {
            if !batch["subject"].text.isEmpty { Text(batch["subject"].text).bold() }
            if batch["channel"].text == "email" { ReachReadEmail(api: api, words: batch["body"].text) }
            else { Text(batch["body"].text) }
          }
          if !batch["templateId"].text.isEmpty {
            Button(reachText("r.message.template")) { navigate(reachHome + "/templates/" + batch["templateId"].text) }
          }
          if editable && writer { Button(reachText("t.grid.edit")) { editing = true } }
          if editable && (writer || endpoint["canReply"].yes) {
            Button(reachText("r.setup.review")) { reviewing = true }
          }
          if batch["cancelRequested"].yes { Text(reachText("r.delivery.stopping")) }
          else if (writer || endpoint["canReply"].yes) && (editable || ["approved", "sending", "paused"].contains(status)) {
            Button(reachText("r.actions.cancelBatch"), role: .destructive) { cancelling = true }
          }
        }
        if status == "paused" {
          let reason = batch["paused"]["reason"].text
          Text(reachText("r.delivery.paused." + reason,
            ["when": reachDate(batch["paused"]["until"].text)?.formatted() ?? ""]))
          if reason == "credits" { Button(reachText("r.delivery.topUp")) { navigate("/admin/billing") } }
          if reason == "senderUnavailable" && !endpoint.id.isEmpty {
            Button(reachText("r.delivery.openChannel")) { navigate("/comms/accounts/" + endpoint.id) }
          }
          if sender && ["credits", "authorization"].contains(reason) {
            Button(reachText("r.delivery.resume")) { Task { await act("resume") } }
          }
        }
        if !editable {
          ForEach(["sent", "skipped", "unknown", "failed", "replied"], id: \.self) { state in
            let count = batch["counts"][state].count
            Text(reachCount("r.delivery.tally." + state, count))
          }
          ReachRecipients(api: api, path: path, navigate: navigate)
        }
      } else if error.isEmpty { ProgressView() }
    }.disabled(busy)
    .navigationTitle(batch.label.isEmpty ? reachText("r.home.title") : batch.label)
    .task { await load() }.refreshable { await load() }
    .task(id: status) {
      guard status == "sending" else { return }
      while !Task.isCancelled {
        do { try await Task.sleep(nanoseconds: 4_000_000_000) } catch { return }
        await load()
      }
    }
    .confirmationDialog(reachText("r.cancel.title", ["name": batch.label]), isPresented: $cancelling,
      titleVisibility: .visible) {
      Button(reachText("r.actions.cancelBatch"), role: .destructive) { Task { await act("cancel") } }
      Button(reachText("r.cancel.keep"), role: .cancel) {}
    } message: {
      Text(editable ? reachText("r.cancel.body") :
        reachText("r.cancel.goingBody", ["count": String(batch["counts"]["pending"].count)]))
    }
    .sheet(isPresented: $editing, onDismiss: { Task { await load() } }) {
      NavigationStack {
        ReachBatchForm(api: api, rights: rights, batch: batch, initialList: "",
          navigate: { editing = false; navigate($0) }) {
          batch = $0; editing = false
        }
      }
    }
    .sheet(isPresented: $reviewing, onDismiss: { Task { await load() } }) {
      NavigationStack { ReachReview(api: api, path: path, sender: sender) { batch = $0; reviewing = false } }
    }
  }
  @MainActor private func load() async {
    do {
      async let detail = api.get(path)
      async let access = ReachRights.read(api)
      (batch, rights) = try await (detail, access)
      error = ""
    } catch { if !Task.isCancelled { batch = .null; self.error = error.localizedDescription } }
  }
  @MainActor private func act(_ action: String) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do { batch = try await api.get(path + "/" + action, "POST", [:]); error = "" }
    catch { await load(); self.error = error.localizedDescription }
  }
}

struct ReachReview: View {
  let api: ChatAPI
  let path: String
  let sender: Bool
  let sent: (ChatValue) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var preview = ChatValue.null
  @State private var revision = 0
  @State private var progress = ChatValue.null
  @State private var attempt = 0
  @State private var sending = false
  @State private var error = ""
  var body: some View {
    List {
      if !error.isEmpty {
        ReachFailure(message: error) { attempt += 1 }
      } else if preview == .null {
        ProgressView()
        Text(reachText("r.review.reading", ["looked": "\(progress["looked"].count)", "total": "\(progress["total"].count)"]))
      } else {
        let count = preview["recipients"].count
        let schedule = reachDate(preview["scheduledFor"].text)
        LabeledContent(reachText("r.new.channel"), value: preview["endpoint"].label + " · " + preview["endpoint"]["address"].text)
        LabeledContent(reachText("r.purpose.label"), value: reachText("r.purpose." + preview["purpose"].text))
        LabeledContent(reachText("r.recipients.title"), value: "\(count)")
        LabeledContent(reachText("r.setup.when"), value: schedule?.formatted() ?? reachText("r.setup.whenNow"))
        ForEach(preview["skipped"].reachObject.keys.sorted(), id: \.self) { key in
          if preview["skipped"][key].count > 0 {
            LabeledContent(reachText("c.skipped." + key), value: "\(preview["skipped"][key].count)")
          }
        }
        ForEach(preview["languages"].items, id: \.self) { entry in
          Section(reachText("c.languageRow", ["language": Locale.current.localizedString(forIdentifier: entry["language"].text)
            ?? entry["language"].text, "count": "\(entry["recipients"].count)"])) {
            if entry["sample"] == .null { Text(reachText("c.noSample")) }
            else {
              if !entry["sample"]["subject"].text.isEmpty { Text(entry["sample"]["subject"].text).bold() }
              if preview["channel"].text == "email" { ReachReadEmail(api: api, words: entry["sample"]["body"].text) }
              else { Text(entry["sample"]["body"].text) }
            }
          }
        }
        Section(reachText("c.cost")) {
          let estimate = preview["estimate"]
          if case let .number(cost) = estimate["credits"], !estimate["currency"].text.isEmpty {
            Text(reachText("c.credits", ["credits": cost.formatted(), "currency": estimate["currency"].text]))
          } else { Text(reachText(preview["channel"].text == "email" ? "c.free" : "c.pricedWhenSent")) }
          if estimate["segments"] != .null { Text(reachText("c.segments", ["segments": "\(estimate["segments"].count)"])) }
          if estimate["translations"].count > 0 {
            LabeledContent(reachText("c.translations"), value: reachText("c.translationsValue",
              ["count": "\(estimate["translations"].count)"]))
          }
        }
        if count == 0 { Text(reachText("r.review.nobody")) }
        else if sender {
          Text(reachText("r.review.irreversible"))
          Button(reachCount(schedule == nil ? "r.review.confirm" : "r.review.confirmScheduled", count)) { Task { await send() } }
        }
      }
    }.navigationTitle(reachText("r.review.title")).disabled(sending).interactiveDismissDisabled(sending)
    .toolbar { Button(reachText("r.actions.cancel")) { dismiss() }.disabled(sending) }
    .task(id: attempt) {
      error = ""; preview = .null
      var restart = true
      do {
        while !Task.isCancelled {
          let result = try await api.get(path + "/review", "POST", restart ? ["restart": true] : [:])
          try Task.checkCancellation()
          progress = result["batch"]["audienceProgress"]
          if result["preview"] != .null {
            revision = result["batch"]["revision"].count
            preview = result["preview"]
            break
          }
          restart = false
          try await Task.sleep(nanoseconds: 250_000_000)
        }
      } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }
  }
  @MainActor private func send() async {
    guard sender && !sending && preview != .null else { return }
    sending = true
    defer { sending = false }
    do { sent(try await api.get(path + "/send", "POST", ["expectedRevision": revision])) }
    catch { preview = .null; self.error = error.localizedDescription }
  }
}

struct ReachRecipients: View {
  let api: ChatAPI
  let path: String
  let navigate: (String) -> Void
  @State private var query = ""
  @State private var state = ""
  @State private var rows: [ChatValue] = []
  @State private var cursor = ""
  @State private var error = ""
  @State private var reading = UUID()
  @State private var busy = false
  var body: some View {
    Section(reachText("r.recipients.title")) {
      TextField(reachText("r.recipients.search"), text: $query)
      Picker(reachText("r.recipients.filterLabel"), selection: $state) {
        ForEach(["", "sent", "pending", "failed", "unknown", "skipped"], id: \.self) { key in
          Text(reachText("r.recipients.filters." + (key.isEmpty ? "all" : key))).tag(key)
        }
      }
      if !error.isEmpty { ReachFailure(message: error) { Task { await load() } } }
      else if rows.isEmpty && !busy { Text(reachText("r.recipients.empty")) }
      ForEach(rows, id: \.id) { row in
        let target = !row["conversationId"].text.isEmpty ? "/comms/conversations/" + row["conversationId"].text :
          row["contactId"].text.isEmpty ? "" : "/comms/customers/" + row["contactId"].text
        Button { navigate(target) } label: {
          VStack(alignment: .leading) {
            Text(row.label + " · " + row["address"].text)
            Text(reachText("r.recipientStates." + row["state"].text) + " · " + row["language"].text)
            if row["skipReason"] != .null { Text(reachText("r.skipReasons." + row["skipReason"].text)) }
            if row["failure"] != .null { Text(reachText("r.recipients.failedWith", ["code": row["failure"].text])) }
          }
        }.disabled(target.isEmpty)
      }
      if busy { ProgressView() }
      if !cursor.isEmpty { Button(reachText("r.recipients.more")) { Task { await load(more: true) } }.disabled(busy) }
    }.task(id: [query, state]) { await load() }
  }
  @MainActor private func load(more: Bool = false) async {
    if more && busy { return }
    let request = UUID()
    reading = request; busy = true
    if !more { rows = []; cursor = "" }
    defer { if reading == request { busy = false } }
    do {
      let page = try await api.get(reachURL(path + "/recipients", ["q": query, "state": state, "cursor": more ? cursor : ""]))
      guard reading == request && !Task.isCancelled else { return }
      rows += page["rows"].items
      cursor = page["meta"]["nextCursor"].text; error = ""
    } catch { if reading == request && !Task.isCancelled { self.error = error.localizedDescription } }
  }
}
