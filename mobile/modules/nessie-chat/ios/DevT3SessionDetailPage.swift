import NessieUI
import SwiftUI

/// The same thread can be reached from the team list, a computer or a ticket.
/// Its persisted draft and display snapshot follow the computer and thread, never the entry route.
struct DevT3SessionDetailPage: View {
  let api: ChatAPI
  let executorID: String
  let threadID: String
  let navigate: (String) -> Void
  @Environment(\.scenePhase) private var phase
  @Environment(\.nativeClientsPageVisible) private var visible
  @State private var detail: ChatValue
  @State private var failed = false
  @State private var errorKey: String?
  @State private var busy = false
  @State private var revision = 0
  @State private var drawer = ""
  @State private var groups: [ChatValue]?
  @State private var selection: Choice?
  @State private var sent: [ChatValue] = []
  @State private var historyAnchor = DevHistoryAnchor()

  init(api: ChatAPI, executorID: String, threadID: String, navigate: @escaping (String) -> Void) {
    self.api = api
    self.executorID = executorID
    self.threadID = threadID
    self.navigate = navigate
    let initialPath = "/api/v1/executors/" + ClientsLink.segment(executorID)
      + "/t3-sessions/" + ClientsLink.segment(threadID)
    _detail = State(initialValue: DevSnapshots.shared.cachedSync(api, initialPath) ?? .null)
  }

  private struct Choice: Hashable {
    let provider: String
    let model: String
  }

  private var path: String {
    "/api/v1/executors/" + ClientsLink.segment(executorID) + "/t3-sessions/" + ClientsLink.segment(threadID)
  }
  private var draft: ChatComposerDraft { api.drafts.composer(channel: "dev/steer/" + path) }
  private var session: ChatValue { detail["session"] }
  private var title: String {
    [detail["thread"]["title"].text, session["title"].text].first { !$0.isEmpty } ?? devText("t3Session.defaultTitle")
  }
  private var run: String? {
    detail["runs"].items.last { ["preparing", "starting", "running", "waiting"].contains($0["status"].text) }?.id
  }
  private var choices: [Choice] {
    detail["providers"].items.flatMap { row -> [Choice] in
      let provider = row["provider"].text
      let models = row["models"].items.map(\.text)
      return (models.isEmpty ? [""] : models).map { Choice(provider: provider, model: $0) }
    }
  }
  private func providerOption(_ choice: Choice) -> LeadingOption<Choice> {
    let label = detail["providers"].items.first { $0["provider"].text == choice.provider }?["label"].text ?? ""
    return LeadingOption(
      value: choice, name: t3ProviderName(choice.provider, label: label),
      detail: choice.model.isEmpty ? nil : choice.model, leading: t3ProviderLeading(choice.provider))
  }
  private var canSend: Bool { !failed && detail["canSend"].yes }
  private var current: Choice? {
    let selected = detail["thread"]["modelSelection"]
    let provider = selected["instanceId"].text.isEmpty ? session["provider"].text : selected["instanceId"].text
    let model = selected["model"].text.isEmpty ? session["model"].text : selected["model"].text
    if let selection, choices.contains(selection) { return selection }
    return choices.first { $0.provider == provider && $0.model == model } ?? choices.first
  }

  var body: some View {
    VStack(spacing: 8) {
      if detail != .null {
        menu
        if !drawer.isEmpty {
          DevT3Drawer(api: api, detail: detail, path: path, machine: executorID, thread: threadID,
                      kind: drawer, navigate: navigate).id(drawer).disabled(detail["restored"].yes)
        }
        timeline
        if let errorKey { NessieNotice(devText(errorKey), tone: .danger) }
        composer
      } else if failed {
        NessieNotice(devText("work.loadError"), tone: .danger)
        NessieButton(devText("monitor.retry")) { revision += 1 }
      } else { ProgressView(devText("detail.loading")) }
    }
    .padding(.horizontal)
    .navigationTitle(title)
    .task(id: visible && phase == .active ? revision : -1) {
      guard visible, phase == .active else { return }
      if detail == .null, let saved = DevSnapshots.shared.cachedSync(api, path) {
        detail = saved
      } else if detail == .null, let saved = await DevSnapshots.shared.read(api, path), !Task.isCancelled {
        detail = saved
      }
      var forceNetwork = revision > 0
      while api.isActive && !Task.isCancelled {
        do {
          let data = try await DevSnapshots.shared.fetch(api, path, forceNetwork: forceNetwork)
          try Task.checkCancellation()
          detail = data
          failed = false
        } catch {
          guard api.isActive, !Task.isCancelled else { return }
          if let status = (error as? ChatFailure)?.status, [401, 403, 404, 410].contains(status) {
            detail = .null
            sent = []
          } else { detail = detail.devDisplay }
          failed = true
        }
        forceNetwork = true
        try? await Task.sleep(for: .seconds(run == nil ? 8 : 3))
      }
    }
    .onDisappear { draft.flush() }
  }

  /// Said only when the session is off the working shelves, as on the web.
  private var standing: String {
    if session["archived"].yes || session["section"].text == "archived" { return devText("t3Organize.archived") }
    if (DevTime.date(session["snoozedUntil"].text) ?? .distantPast) > Date() {
      return devText("t3Session.shelves.snoozed")
    }
    return session["settled"].yes || !session["settledAt"].text.isEmpty ? devText("t3Organize.settled") : ""
  }

  /// What an empty conversation says: why the computer cannot be read, else what may be done here.
  private var emptyMessage: String {
    let machine = ["machine": detail["machineLabel"].text]
    if failed { return devText("detail.historyFailed") }
    if !detail["bridgeError"].text.isEmpty { return devText(DevSync.bridgeReason(detail["bridgeErrorCode"].text)) }
    if canSend {
      let agent = detail["launchingAgent"]["name"].text
      return agent.isEmpty ? devText("t3Session.steering.connected", machine)
        : devText("t3Session.steering.connectedWithAgent", machine.merging(["agent": agent]) { first, _ in first })
    }
    return detail["bridgeReady"].yes ? devText("t3Session.ticketPlaceholder")
      : devText("t3Session.steering.readOnlyInfo", machine)
  }

  private var placeholder: String {
    if canSend { return devText(run == nil ? "t3Session.askAnything" : "t3Session.steerPlaceholder") }
    return devText(detail["bridgeReady"].yes ? "t3Session.ticketPlaceholder" : "t3Session.readOnlyPlaceholder")
  }

  private var menu: some View {
    HStack {
      Text(devDetails(
        session["projectTitle"].text,
        devText("t3Session.drawers.onMachine", ["machine": detail["machineLabel"].text]), standing)).font(.caption)
      Spacer()
      Menu(devText("t3Session.drawers.workspaceAndFiles")) {
        ForEach(["terminal", "branches", "workspace"], id: \.self) { name in
          Button(devWord("t3Session.drawers", name)) { drawer = drawer == name ? "" : name }
        }
      }.disabled(busy)
      if session["canOrganize"].yes && !failed {
        DevOrganizeMenu(
          api: api,
          subject: .thread(machine: executorID, row: session, computer: detail["machineLabel"].text, title: title),
          groups: groups, navigate: navigate, moved: { revision += 1 },
          label: { NessieIcon(.more).frame(minWidth: 44, minHeight: 44) })
      }
    }
  }

  @ViewBuilder private var timeline: some View {
    let items = DevExpanded.rows(detail)
    let messages = detail["messages"].items
    let known = Set(messages.map(\.id) + items.map { $0["item"]["messageId"].text })
    let pending = Set(detail["runtimeRequests"].items.filter { $0["status"].text == "pending" }.map(\.id))
    let before = detail["hasMoreHistory"].yes ? detail["historyCursor"].text : ""
    DevT3History(cursor: before, anchor: historyAnchor, enabled: !busy && !failed && errorKey == nil,
                 earlier: earlier) {
      if !before.isEmpty {
        NessieLoadMore(busy ? .loading : .more, title: L("Earlier messages")) { earlier() }
      }
      if items.isEmpty {
        ForEach(messages, id: \.id) { message in bubble(message).devHistoryRow(message.id) }
      } else {
        ForEach(items, id: \.devItemKey) { row in
          let extra = detail["expandedItems"][row.devItemKey]
          let cursor = DevExpanded.workCursor(row, extra)
          VStack(alignment: .leading, spacing: 12) {
            if !cursor.isEmpty {
              NessieButton(devText("detail.loadWork")) { expand(row, cursor: cursor) }.disabled(busy)
            }
            DevT3Item(load: { expand(row, cursor: "") }, bodyItem: extra["body"],
                      row: row, pending: pending, enabled: canSend && !busy, respond: { body in
              perform("t3Session.requests.failed") {
                let result = try await api.get(path + "/respond", "POST", body)
                guard result["responded"].yes else { throw URLError(.badServerResponse) }
              }
            })
          }.devHistoryRow(row.devItemKey)
        }
      }
      ForEach(sent.filter { !known.contains($0.id) }, id: \.id) { message in bubble(message) }
      if failed || (messages.isEmpty && items.isEmpty && sent.isEmpty) { NessieNotice(emptyMessage) }
    }.id(detail["environmentId"].text)
  }

  @ViewBuilder private func bubble(_ message: ChatValue) -> some View {
    if message["kind"].text == "status" {
      DevNote(text: message["text"].text)
    } else {
      DevT3Bubble(user: message["kind"].text == "user", text: message["text"].text, when: message["at"].text,
                  note: message["note"].text)
    }
  }

  @ViewBuilder private var composer: some View {
    let agent = detail["launchingAgent"]["name"].text
    if !agent.isEmpty { DevNote(text: devText("t3Session.steering.managedBy", ["agent": agent])) }
    HStack {
      if let selected = current {
        LeadingPicker(
          title: devText("t3Session.chooseProvider"), value: selected,
          options: choices.map { providerOption($0) }, onPick: { selection = $0 }
        ).disabled(!canSend || busy)
      }
      if let run, canSend {
        NessieButton(L("Stop"), size: .compact, destructive: true) {
          perform("t3Session.errors.interruptFailed") {
            let result = try await api.get(path + "/interrupt", "POST", ["runId": run])
            guard result["interrupted"].yes else { throw URLError(.badServerResponse) }
          }
        }.disabled(busy)
      }
    }
    NessieComposer(text: Binding(get: { draft.text }, set: { if !busy { draft.text = $0 } }),
                   placeholder: placeholder,
                   isBusy: busy, canSend: canSend && !busy && !draft.text.isEmpty && draft.text.count <= 32_000) {
      send()
    }
  }

  private func perform(_ key: String, action: @escaping () async throws -> Void) {
    guard !busy, api.isActive else { return }
    busy = true
    errorKey = nil
    Task { @MainActor in
      defer { busy = false }
      do { try await action(); revision += 1 } catch { errorKey = key }
    }
  }

  private func expand(_ row: ChatValue, cursor: String) {
    let environment = detail["environmentId"]
    perform("detail.historyFailed") {
      let response = try await DevSnapshots.shared.expand(api, path: path, environment: environment,
                                                           row: row, cursor: cursor)
      if detail != .null && detail["environmentId"] == environment {
        detail = DevExpanded.apply(response, row: row, cursor: cursor, to: detail)
      }
    }
  }

  private func earlier() {
    let cursor = detail["historyCursor"].text
    perform("log.loadError") {
      let page = try await DevSnapshots.shared.earlier(api, path: path, cursor: cursor, current: detail)
      if detail["environmentId"] == page["environmentId"], detail["historyCursor"].text == cursor {
        historyAnchor.capture()
        detail = DevSync.refresh(page, detail, path: path)
      }
    }
  }

  private func send() {
    let text = draft.text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard canSend && !text.isEmpty && text.count <= 32_000 else { return }
    perform("t3Session.errors.sendFailed") {
      let steering = run != nil
      let id = try draft.beginSubmission().uuidString.lowercased()
      var body: [String: Any] = ["message": text, "clientActionId": id, "steer": run != nil]
      if let run { body["targetRunId"] = run }
      if let selection, selection == current {
        body["provider"] = selection.provider
        if !selection.model.isEmpty { body["model"] = selection.model }
      }
      let result = try await api.get(path + "/send", "POST", body)
      guard result["delivered"].yes else { throw URLError(.badServerResponse) }
      let messageID = "nessie-" + id
      if !sent.contains(where: { $0.id == messageID }) {
        let agent = detail["launchingAgent"]["name"].text
        let note = devDetails(
          steering ? devText("t3Session.steering.steerTag") : "",
          result["notifiedAgents"].count >= 1 && !agent.isEmpty
            ? devText("t3Session.steering.notified", ["agent": agent]) : "")
        sent.append(.object(["id": .string(messageID), "kind": .string("user"), "text": .string(text),
                             "at": result["steeredAt"], "note": .string(note)]))
      }
      draft.clear()
    }
  }
}
