import SwiftUI

struct ReachReader: View {
  @ObservedObject var api: ChatAPI
  let id: String
  let parameters: [String: String]
  let navigate: (String) -> Void
  @Bindable var edit: ReachOutboxEdit
  @State private var admittedGrant: ClientsGrant?
  @State private var doorwayGrant: ClientsGrant?
  private var grant: ClientsGrant { ClientsGrant(api) }
  private var admitted: Bool { admittedGrant == grant && api.isActive }
  private var doorway: ClientsReadKey { ClientsReadKey(grant: grant, query: reachCriteria(parameters)) }
  private var item: ChatValue { edit.item }
  private var draft: [String: ChatValue] { get { edit.draft } nonmutating set { edit.draft = newValue } }
  private var conflict: [String: ChatValue]? { get { edit.conflict } nonmutating set { edit.conflict = newValue } }
  @State private var senders: [ChatValue] = []
  @State private var media = ChatValue.null
  @State private var checkedWords: String?
  @State private var mediaError = ""
  @State private var mediaAttempt = 0
  @State private var others = 0
  @State private var note = ""
  @State private var every = false
  private var date: Date { edit.date }
  @State private var panel = ""
  @State private var error = ""
  @State private var busy = false
  @State private var latestRead = UUID()
  @State private var markedSeenVersion = 0
  var path: String { "/api/v1/comms/outbox/items/" + id }
  var status: String { item["status"].text }
  var email: Bool { item["channel"].text == "email" }
  var editable: Bool { status == "to_review" && item["canChange"].yes && conflict == nil }
  var dirty: Bool { draft != item["message"].reachObject }
  var from: String { draft["senderEndpointId"]?.text ?? item["endpointId"].text }
  var senderAllowed: Bool {
    email && item["agent"] != .null ? senders.contains { $0.id == from } : item["canSend"].yes
  }
  var validForSend: Bool {
    guard item["staleFollowupConversationId"] == .null && !(draft["body"]?.text ?? "").isEmpty else { return false }
    return !email || (!(draft["subject"]?.text ?? "").isEmpty && checkedWords == draft["body"]?.text
      && media != .null && media["refusals"].items.isEmpty)
  }
  func field(_ key: String, _ fallback: String = "") -> Binding<String> {
    Binding(get: { draft[key]?.text ?? fallback }, set: { draft[key] = .string($0) })
  }
  var body: some View {
    List {
      if !error.isEmpty { ReachFailure(message: error) { Task { await reload() } } }
      if admitted && item != .null {
        notices
        Section(reachText("b.message.label")) { editor }
        if conflict != nil {
          Section(reachText("b.history.local")) {
            Text(reachText("b.history.compare"))
            ForEach(["to", "cc", "subject", "body"], id: \.self) { key in
              if let value = conflict?[key], !value.text.isEmpty { Text(value.text) }
            }
            if status == "to_review" && item["canChange"].yes {
              Button(reachText("b.history.reapply")) { edit.reapply(); error = "" }
            }
            Button(reachText("b.history.discard")) { conflict = nil; error = "" }
          }
        }
        actions
        if item["contentVersion"].count > 1 || ["scheduled", "sending", "sent"].contains(status) {
          ReachVersions(api: api, path: path).id(item["revision"].count)
        }
        if !item["reason"].text.isEmpty || !item["evidence"].items.isEmpty {
          DisclosureGroup(reachText("b.brief.title")) {
            Text(item["reason"].text)
            ForEach(item["findings"].items, id: \.self) { Text($0["text"].text) }
            ForEach(item["evidence"].items, id: \.id) { evidence in
              let href = evidence["href"].text
              if href.hasPrefix("/") && !href.hasPrefix("//") {
                Button(evidence.label) { navigate(href) }
              } else if let url = URL(string: href), url.scheme == "https" {
                Link(evidence.label, destination: url)
              }
              if !evidence["detail"].text.isEmpty { Text(evidence["detail"].text).font(.caption) }
            }
          }
        }
      } else if error.isEmpty { ProgressView() }
    }
    .disabled(busy)
    .navigationTitle(
      !admitted || item["recipient"].label.isEmpty ? reachText("b.reader.title") : item["recipient"].label
    )
    .task(id: grant) {
      await reload()
      while !Task.isCancelled {
        do { try await Task.sleep(nanoseconds: status == "sending" ? 4_000_000_000 : 30_000_000_000) } catch { return }
        if !busy { await reload() }
      }
    }
    .task(id: doorway) {
      let changedGrant = doorwayGrant != nil && doorwayGrant != grant
      doorwayGrant = grant
      await ReachOutboxSession.scoped(api).resolveDoorway(api, criteria: doorway.query, revalidate: changedGrant)
    }
    .refreshable { await reload() }
    .onDisappear {
      if admitted && edit.dirty && !busy { Task { try? await edit.flush(api, path: path) } }
    }
    .task(id: ClientsReadKey(grant: grant, query: ["body": draft["body"]?.text ?? "", "email": "\(email)",
      "admitted": "\(admitted)", "attempt": "\(mediaAttempt)", "status": status])) { await checkMedia() }
  }

  @ViewBuilder private var notices: some View {
    Text(status == "sending" ? reachText("b.notice.sending") : reachText("b.views." + status))
    if !item["canChange"].yes { Text(reachText("b.notice.readOnly")) }
    if let date = reachDate(item["scheduled"]["at"].text), status == "scheduled" {
      Text(reachText("b.notice.scheduledReadOnly", ["when": date.formatted(), "by": item["scheduled"]["by"].text]))
    }
    if let date = reachDate(item["suggestedSendAt"].text), date > Date(), editable {
      Text(reachText("b.notice.suggested", ["when": date.formatted(), "agent": item["agent"].label]))
    }
    if !item["sentBack"]["note"].text.isEmpty { Text(item["sentBack"]["note"].text) }
    if status == "to_review" && item["failure"] != .null {
      Text(reachText("b.failure." + item["failure"]["code"].text))
    }
    if item["staleFollowupConversationId"] != .null { Text(reachText("b.followup.stale")) }
    let target = item["staleFollowupConversationId"] != .null
      ? item["staleFollowupConversationId"] : item["sent"]["conversationId"]
    if !target.text.isEmpty {
      Button(reachText("b.notice.openConversation")) { navigate("/comms/conversations/" + target.text) }
    }
    if status == "sent" && email {
      Text(reachText("b.tracking." + (item["deliveryReport"].text.isEmpty ? "sent" : item["deliveryReport"].text)))
      if let opened = reachDate(item["firstOpenedAt"].text) {
        Text(reachText("b.tracking.loaded", ["time": opened.formatted()]))
      } else { Text(reachText(item["pixelIssued"].yes ? "b.tracking.pending" : "b.tracking.off")) }
    }
  }

  @ViewBuilder private var editor: some View {
    let addressable = editable && email && item["requestId"] != .null
    if addressable {
      Picker(reachText("b.brief.from"), selection: field("senderEndpointId", from)) {
        if !senders.contains(where: { $0.id == from }) { Text(item["from"].text).tag(from) }
        ForEach(senders, id: \.id) { Text($0["address"].text).tag($0.id) }
      }
      TextField(reachText("b.brief.to"), text: field("to", item["recipient"]["address"].text))
        .keyboardType(.emailAddress)
        .textInputAutocapitalization(.never)
      TextField(reachText("b.brief.cc"), text: field("cc"))
        .keyboardType(.emailAddress).textInputAutocapitalization(.never)
    } else {
      let senderAddress = senders.first { $0.id == from }?["address"].text ?? item["from"].text
      LabeledContent(reachText("b.brief.from"), value: senderAddress)
      LabeledContent(reachText("b.brief.to"), value: draft["to"]?.text ?? item["recipient"]["address"].text)
      if let ccAddress = draft["cc"]?.text, !ccAddress.isEmpty {
        LabeledContent(reachText("b.brief.cc"), value: ccAddress)
      }
    }
    if editable {
      if email { TextField(reachText("b.message.subject"), text: field("subject")) }
      if email {
        ReachRichEditor(words: field("body"), title: reachText("b.message.body"))
        ReachMedia(api: api, words: field("body"))
        Toggle(reachText("b.tracking.label"), isOn: Binding(get: {
          item["trackingAllowed"] != .flag(false) && draft["trackOpens"] != .flag(false)
        }, set: { draft["trackOpens"] = .flag($0) })).disabled(item["trackingAllowed"] == .flag(false))
        if item["trackingDisabledBy"].text == "team" {
          Button(reachText("b.tracking.teamOff")) { navigate("/comms/email-tracking") }
        } else if item["trackingDisabledBy"].text == "server" { Text(reachText("b.tracking.serverOff")) }
      } else { TextField(reachText("b.message.body"), text: field("body"), axis: .vertical).lineLimit(4...20) }
      if item["agentMessage"] != .null && draft != item["agentMessage"].reachObject {
        Button(reachText("b.message.restore")) { draft = item["agentMessage"].reachObject }
      }
      if dirty { Button(reachText("t.variant.save")) { perform("save") } }
    } else {
      if let subject = draft["subject"]?.text, !subject.isEmpty { Text(subject).bold() }
      if email {
        ReachReadEmail(api: api, words: draft["body"]?.text ?? "")
      } else {
        Text(draft["body"]?.text ?? "").textSelection(.enabled)
      }
    }
    if !mediaError.isEmpty { ReachFailure(message: mediaError) { mediaAttempt += 1 } }
    if email && (status == "to_review" || status == "scheduled"),
      let sender = senders.first(where: { $0.id == from }) {
      ReachSignature(api: api, endpoint: sender, navigate: navigate).id(sender.id)
    }
    ForEach(media["documents"].items, id: \.self) { doc in
      LabeledContent(doc.label, value: reachText("share." + doc["state"].text))
    }
    if !media["refusals"].items.isEmpty { Text(reachText("b.failure.media")).foregroundStyle(.red) }
  }

  @ViewBuilder private var actions: some View {
    if item["canChange"].yes && conflict == nil {
      if status == "with_agent" || status == "skipped" {
        Button(reachText(status == "skipped" ? "b.actions.restore" : "b.actions.takeBack")) { perform("restore") }
      }
      if editable {
        Button(reachText("b.actions.skip")) { perform("skip") }
        if item["agent"] != .null {
          DisclosureGroup(reachText("b.actions.sendBack"), isExpanded: expanded("note")) {
            TextField(reachText("b.sendBack.note"), text: $note, axis: .vertical)
            if others > 0 {
              let everyKey = others == 1 ? "b.sendBack.every_one" : "b.sendBack.every_other"
              Toggle(reachText(everyKey, ["count": "\(others)"]), isOn: $every)
            }
            Button(reachText("b.sendBack.submit")) { perform("send-back") }
              .disabled(note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          }
        }
        if senderAllowed {
          DisclosureGroup(reachText("b.actions.schedule"), isExpanded: expanded("schedule")) {
            DatePicker(reachText("b.schedule.when"), selection: $edit.date)
            Button(reachText("b.schedule.confirm")) { perform("schedule") }
              .disabled(!validForSend || date <= Date() || date.timeIntervalSinceNow > 90 * 86400)
          }
        }
      }
      if status == "scheduled" { Button(reachText("b.actions.unschedule")) { perform("unschedule") } }
      if editable || status == "scheduled" {
        if senderAllowed {
          let sendKey = status == "scheduled"
            ? "b.actions.sendNow" : (email ? "b.actions.sendEmail" : "b.actions.sendSms")
          Button(reachText(sendKey)) {
            perform("send")
          }.disabled(!validForSend)
        } else { Text(reachText("b.notice.cannotSend", ["from": item["from"].text])) }
      }
    }
  }

  private func expanded(_ key: String) -> Binding<Bool> {
    Binding(get: { panel == key }, set: { panel = $0 ? key : "" })
  }
  @MainActor private func reload() async {
    let scope = grant
    let read = UUID()
    latestRead = read
    do {
      let latest = try await api.get(path)
      try Task.checkCancellation()
      guard read == latestRead, grant == scope, api.isActive else { return }
      if !admitted { senders = []; media = .null; others = 0 }
      edit.accept(latest); admittedGrant = scope; error = ""
      let version = max(1, latest["contentVersion"].count)
      if latest["seen"] != .flag(true) && markedSeenVersion < version {
        markedSeenVersion = version
        ReachOutboxSession.scoped(api).queue.markSeen(id, contentVersion: version)
        Task { _ = try? await api.get(path + "/seen", "POST", [:]) }
      }
      if latest["channel"].text == "email" {
        do {
          let endpoints = try await api.get("/api/v1/comms/endpoints")["endpoints"].items
          guard read == latestRead, !Task.isCancelled, grant == scope else { return }
          senders = endpoints.filter { $0["provider"].text == "email" && $0["canReply"].yes }
        } catch {
          guard read == latestRead, !Task.isCancelled, grant == scope else { return }
          senders = []; self.error = error.localizedDescription
        }
      }
      if latest["requestId"] != .null && latest["agent"] != .null {
        let request = try? await api.get("/api/v1/comms/outbox/requests/" + latest["requestId"].text)
        guard read == latestRead, !Task.isCancelled, grant == scope else { return }
        others = max(0, (request?["counts"]["to_review"].count ?? 0) - 1)
      }
    } catch {
      guard read == latestRead, !Task.isCancelled, grant == scope else { return }
      if ReachOutboxEdit.denied(error) || !api.isActive { edit.clear(); admittedGrant = nil; senders = [] }
      self.error = error.localizedDescription
    }
  }
}

private extension ReachReader {
  @MainActor func checkMedia() async {
    let scope = grant
    media = .null; mediaError = ""; checkedWords = nil
    guard admitted && email && ["scheduled", "to_review"].contains(status) else { return }
    do {
      try await Task.sleep(nanoseconds: 250_000_000)
      let words = draft["body"]?.text ?? ""
      let result = try await api.get("/api/v1/comms/email-media/check", "POST", ["body": words])
      try Task.checkCancellation()
      guard grant == scope else { return }
      media = result; checkedWords = words
    } catch { if !Task.isCancelled { mediaError = error.localizedDescription } }
  }
  func perform(_ action: String) {
    guard admitted && !busy && item["canChange"].yes else { return }
    let scope = grant
    busy = true
    Task {
      defer { busy = false }
      do {
        let approved = draft
        let saved = try await edit.flush(api, path: path)
        guard grant == scope && admitted else { return }
        guard conflict == nil && !dirty && item["canChange"].yes && saved.id == id
          && item["revision"] == saved["revision"] && draft == approved else {
          error = reachText("b.problem.conflict"); return
        }
        let message = ReachOutboxEdit.payload(draft)
        error = ""
        if action == "save" {
          ReachOutboxSession.scoped(api).queue.applyUpdatedItem(saved, criteria: reachCriteria(parameters))
          return
        }
        var input: [String: Any] = ["expectedRevision": item["revision"].count]
        if ["send", "schedule"].contains(action) { input["message"] = message }
        if action == "schedule" { input["sendAt"] = ISO8601DateFormatter().string(from: date) }
        if action == "send-back" { input["note"] = note; input["everyWaiting"] = every && others > 0 }
        let result = try await api.get(path + "/" + action, "POST", input)
        guard grant == scope && admitted else { return }
        edit.accept(result); panel = ""; note = ""
        ReachOutboxSession.scoped(api).queue.applyUpdatedItem(result, criteria: reachCriteria(parameters))
        if action == "unschedule" {
          var criteria = reachCriteria(parameters)
          criteria["view"] = "to_review"; criteria.removeValue(forKey: "delivery")
          navigate(reachURL(reachBox + "/" + id, criteria))
        } else if ["send", "schedule", "skip", "send-back"].contains(action) {
          var criteria = reachCriteria(parameters)
          if action == "send-back" && (input["everyWaiting"] as? Bool == true) {
            criteria["view"] = "with_agent"; criteria.removeValue(forKey: "delivery")
            navigate(reachURL(reachBox, criteria))
          } else {
            let next = ReachOutboxSession.scoped(api).adjacent(id, criteria: criteria)
            navigate(reachURL(reachBox + (next.map { "/" + $0 } ?? ""), criteria))
          }
        }
      } catch {
        busy = false
        guard grant == scope else { return }
        await reload()
        self.error = error.localizedDescription
      }
    }
  }
}
