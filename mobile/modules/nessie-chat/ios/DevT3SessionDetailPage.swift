import NessieUI
import SwiftUI

/// The same thread can be reached from the team list, a computer or a ticket.
/// Its persisted draft and display snapshot follow the computer and thread, never the entry route.
struct DevT3SessionDetailPage: View {
  let api: ChatAPI
  let executorID: String
  let threadID: String
  let navigate: (String) -> Void
  @Environment(\.nessiePalette) private var palette
  @Environment(\.scenePhase) private var phase
  @Environment(\.nativeClientsPageVisible) private var visible
  @State private var detail: ChatValue
  @State private var failed = false
  @State private var errorKey: String?
  @State private var busy = false
  @State private var revision = 0
  @State private var drawer = ""
  @State private var selection: Choice?
  @State private var sent: [ChatValue] = []
  @State private var historyAnchor = DevHistoryAnchor()
  @State private var historyRetry = 0
  @State private var accessEpoch = 0

  init(api: ChatAPI, executorID: String, threadID: String, navigate: @escaping (String) -> Void) {
    self.api = api
    self.executorID = executorID
    self.threadID = threadID
    self.navigate = navigate
    let initialPath = "/api/v1/executors/" + ClientsLink.segment(executorID)
      + "/t3-sessions/" + ClientsLink.segment(threadID)
    _detail = State(initialValue: DevSnapshots.shared.cachedSync(api, initialPath)?.devDisplay ?? .null)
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
    guard !detail["restored"].yes else { return nil }
    return detail["runs"].items.last {
      ["preparing", "starting", "running", "waiting"].contains($0["status"].text)
    }?.id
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
  private var currentRead: Bool { !failed && !detail["restored"].yes && detail["bridgeError"].text.isEmpty }
  private var canSend: Bool { currentRead && detail["canSend"].yes }
  private var current: Choice? {
    let selected = detail["thread"]["modelSelection"]
    let provider = selected["instanceId"].text.isEmpty ? session["provider"].text : selected["instanceId"].text
    let model = selected["model"].text.isEmpty ? session["model"].text : selected["model"].text
    if let selection, choices.contains(selection) { return selection }
    return choices.first { $0.provider == provider && $0.model == model } ?? choices.first
  }

  var body: some View {
    VStack(spacing: NessieSpace.s4) {
      if detail != .null {
        menu
        timeline
        if failed || !detail["bridgeError"].text.isEmpty { NessieNotice(emptyMessage) }
        if let errorKey { NessieNotice(devText(errorKey), tone: .danger) }
      } else if failed {
        NessieNotice(devText("work.loadError"), tone: .danger)
        NessieButton(devText("monitor.retry")) { revision += 1 }
      } else { ProgressView(devText("detail.loading")) }
    }
    .padding(.horizontal, NessieSpace.s16)
    .navigationTitle(title)
    .nessieBottomBar {
      if detail != .null { composer }
    }
    .nessieSheet(drawer.isEmpty ? "" : devWord("t3Session.drawers", drawer), isPresented: Binding(
      get: { !drawer.isEmpty && detail != .null }, set: { if !$0 { drawer = "" } }
    )) {
      DevT3Drawer(api: api, detail: detail, path: path, machine: executorID, thread: threadID,
                  kind: drawer, navigate: { route in drawer = ""; navigate(route) }).id(drawer).disabled(!currentRead)
    }
    .task(id: visible && phase == .active ? revision : -1) {
      guard visible, phase == .active else { return }
      if detail == .null, let saved = DevSnapshots.shared.cachedSync(api, path) {
        detail = saved.devDisplay
      } else if detail == .null, let saved = await DevSnapshots.shared.read(api, path), !Task.isCancelled {
        detail = saved.devDisplay
      }
      var idleInterval = 8
      while api.isActive && !Task.isCancelled {
        let epoch = accessEpoch
        do {
          let data = try await DevSnapshots.shared.fetch(api, path)
          try Task.checkCancellation()
          guard epoch == accessEpoch else { continue }
          idleInterval = !failed && data == detail ? min(30, idleInterval * 2) : 8
          if data["environmentId"] != detail["environmentId"] {
            accessEpoch += 1
            drawer = ""
            sent = []
            historyAnchor = DevHistoryAnchor()
          } else if data["historyGaps"].items.count > detail["historyGaps"].items.count {
            historyAnchor.capture()
          }
          detail = data
          failed = false
        } catch {
          guard !Task.isCancelled else { return }
          if let status = (error as? ChatFailure)?.status, [401, 403, 404, 410].contains(status) {
            withdraw()
          } else { detail = detail.devDisplay.devReplacing(["bridgeReady": .flag(false), "runs": .array([])]) }
          failed = true
        }
        try? await Task.sleep(for: .seconds(run == nil ? idleInterval : 3))
      }
    }
    .onDisappear { draft.flush() }
  }

  private var standing: String {
    if session["archived"].yes || session["section"].text == "archived" { return devText("t3Organize.archived") }
    if (DevTime.date(session["snoozedUntil"].text) ?? .distantPast) > Date() {
      return devText("t3Session.shelves.snoozed")
    }
    if session["settled"].yes || !session["settledAt"].text.isEmpty { return devText("t3Organize.settled") }
    guard currentRead else { return "" }
    let status = session["status"].text
    let phase = status.isEmpty && session["running"].yes ? "working" : status
    return devT3Status(phase, startedAt: session["workingStartedAt"].text)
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
    HStack(spacing: NessieSpace.s0) {
      Text(devDetails(standing, session["projectTitle"].text, detail["machineLabel"].text))
        .nessieText(.footnote, .inkMuted).lineLimit(2)
        .frame(maxWidth: .infinity, alignment: .leading)
      Group {
        NessieIconButton(.terminal, label: devText("t3Session.drawers.terminal")) { drawer = "terminal" }
        NessieIconButton(.merge, label: devText("t3Session.drawers.branches")) { drawer = "branches" }
        NessieIconButton(.folder, label: devText("t3Session.drawers.workspace")) { drawer = "workspace" }
      }.disabled(busy || !currentRead)
      if session["canOrganize"].yes && currentRead {
        DevOrganizeMenu(
          api: api,
          subject: .thread(machine: executorID, row: session, computer: detail["machineLabel"].text, title: title),
          navigate: navigate, moved: { revision += 1 },
          label: { NessieIcon(.more).frame(minWidth: NessieSize.touchTarget, minHeight: NessieSize.touchTarget) })
      }
    }
  }

  @ViewBuilder private var timeline: some View {
    let items = DevExpanded.rows(detail)
    let messages = detail["messages"].items
    let known = Set(messages.map(\.id) + items.map { $0["item"]["messageId"].text })
    let pending = Set(detail["runtimeRequests"].items.filter { $0["status"].text == "pending" }.map(\.id))
    let before = detail["hasMoreHistory"].yes ? detail["historyCursor"].text : ""
    DevT3History(cursor: before, anchor: historyAnchor, enabled: !busy && !failed && !detail["restored"].yes,
                 retry: historyRetry,
                 earlier: earlier) {
      if !before.isEmpty {
        NessieLoadMore(busy ? .loading : .more, title: L("Earlier messages")) { earlier() }
          .disabled(failed || detail["restored"].yes)
      }
      if items.isEmpty {
        ForEach(messages, id: \.id) { message in bubble(message).devHistoryRow(message.id) }
      } else {
        ForEach(items, id: \.devItemKey) { row in
          let extra = detail["expandedItems"][row.devItemKey]
          let cursor = DevExpanded.workCursor(row, extra)
          VStack(alignment: .leading, spacing: NessieSpace.s12) {
            if !cursor.isEmpty {
              NessieButton(devText("detail.loadWork")) { expand(row, cursor: cursor) }.disabled(busy || !currentRead)
            }
            DevT3Item(load: { expand(row, cursor: "") }, bodyItem: extra["body"],
                      row: row, pending: pending, enabled: canSend && !busy, respond: { body in
              perform("t3Session.requests.failed") {
                let result = try await api.get(path + "/respond", "POST", body)
                guard result["responded"].yes else { throw URLError(.badServerResponse) }
              }
            })
          }.disabled(!currentRead).devHistoryRow(row.devItemKey)
        }
      }
      ForEach(sent.filter { !known.contains($0.id) }, id: \.id) { message in bubble(message) }
      if !failed && detail["bridgeError"].text.isEmpty && messages.isEmpty && items.isEmpty && sent.isEmpty {
        NessieNotice(emptyMessage)
      }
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
    if canSend {
      let text = draft.text.trimmingCharacters(in: .whitespacesAndNewlines)
      let sendable = !busy && !text.isEmpty && text.utf16.count <= 32_000
      let stop = run.map { id in
        NessieBarAction(.stop, label: L("Stop")) {
          perform("t3Session.errors.interruptFailed") {
            let result = try await api.get(path + "/interrupt", "POST", ["runId": id])
            guard result["interrupted"].yes else { throw URLError(.badServerResponse) }
          }
        }
      }
      if draft.devDispatch != nil {
        NessieButton(devText("newSession.retry"), size: .compact) { send() }.disabled(!sendable)
      }
      let canQueue = stop != nil && !text.isEmpty && detail["bridgeReady"].yes && draft.devDispatch == nil
      let queue = canQueue ? NessieBarAction(.clock, label: devText("t3Session.queue"), disabled: !sendable) {
        send(queue: true)
      } : nil
      HStack(alignment: .bottom, spacing: NessieSpace.s8) {
        HStack(alignment: .bottom, spacing: NessieSpace.s0) {
          if draft.devDispatch == nil, let selected = current {
            LeadingPicker(
              title: devText("t3Session.chooseProvider"), value: selected,
              options: choices.map { providerOption($0) }, compact: true, onPick: { selection = $0 }
            ).disabled(busy).padding(.leading, NessieSpace.s8)
          }
          NessieComposer(text: Binding(get: { draft.text }, set: { if !busy { draft.text = $0 } }),
                         placeholder: placeholder, isBusy: busy,
                         canSend: sendable && draft.devDispatch == nil, leading: queue, onSend: { send() })
        }
        .background(palette.surfaceRaised, in: .rect(cornerRadius: NessieRadius.xxl))
        if let stop {
          NessieButton(stop.label, variant: .tinted, size: .compact, destructive: true, action: stop.action)
            .disabled(busy)
        }
      }
    } else if !failed && detail["bridgeError"].text.isEmpty {
      NessieNotice(placeholder)
    }
  }

  private func withdraw() {
    accessEpoch += 1
    detail = .null
    sent = []
    drawer = ""
    selection = nil
    errorKey = nil
    historyAnchor = DevHistoryAnchor()
    failed = true
  }

  private func perform(
    _ key: String, readStatuses: Set<Int> = [], onFailure: @escaping () -> Void = {},
    action: @escaping () async throws -> Void
  ) {
    guard !busy, api.isActive else { return }
    busy = true
    errorKey = nil
    let epoch = accessEpoch
    Task { @MainActor in
      defer { busy = false }
      do {
        try await action()
        if accessEpoch == epoch { revision += 1 }
      } catch where accessEpoch == epoch {
        if let status = (error as? ChatFailure)?.status, readStatuses.contains(status) {
          withdraw()
          await DevSnapshots.shared.withdraw(api, path: path, status: status)
          return
        }
        errorKey = key
        onFailure()
      } catch {}
    }
  }

  private func expand(_ row: ChatValue, cursor: String) {
    let environment = detail["environmentId"]
    let epoch = accessEpoch
    perform("detail.historyFailed", readStatuses: cursor.isEmpty ? [401, 403, 410] : [401, 403, 404, 410]) {
      let response = try await DevSnapshots.shared.expand(api, path: path, environment: environment,
                                                           row: row, cursor: cursor)
      if accessEpoch == epoch && detail != .null && detail["environmentId"] == environment {
        detail = DevExpanded.apply(response, row: row, cursor: cursor, to: detail)
      }
    }
  }

  private func earlier() {
    let cursor = detail["historyCursor"].text
    let epoch = accessEpoch
    let environment = detail["environmentId"]
    guard !cursor.isEmpty, !failed, !detail["restored"].yes else { return }
    perform("log.loadError", readStatuses: [401, 403, 404, 410], onFailure: { historyRetry += 1 }) {
      let page = try await DevSnapshots.shared.earlier(api, path: path, cursor: cursor, current: detail)
      if accessEpoch == epoch, detail["environmentId"] == environment, detail["historyCursor"].text == cursor {
        historyAnchor.capture()
        detail = DevSync.prepend(page, to: detail)
      }
    }
  }

  private func send(queue: Bool = false) {
    let text = draft.text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard canSend && !text.isEmpty && text.utf16.count <= 32_000 else { return }
    guard !queue || (detail["bridgeReady"].yes && run != nil) else { return }
    let epoch = accessEpoch
    let target = queue ? nil : run
    let chosen = selection == current ? selection : nil
    let dispatch = draft.devDispatch ?? DevMessageDispatch(
      mode: queue ? .queue : target == nil ? .start : .steer, targetRunId: target,
      provider: chosen?.provider, model: chosen?.model)
    perform("t3Session.errors.sendFailed") {
      let steering = dispatch.mode == .steer
      let id = try draft.beginSubmission(dispatch: dispatch).uuidString.lowercased()
      var body: [String: Any] = ["message": text, "clientActionId": id, "mode": dispatch.mode.rawValue]
      if let target = dispatch.targetRunId { body["targetRunId"] = target }
      if let provider = dispatch.provider { body["provider"] = provider }
      if let model = dispatch.model, !model.isEmpty { body["model"] = model }
      let result = try await api.get(path + "/send", "POST", body)
      guard result["delivered"].yes else { throw URLError(.badServerResponse) }
      guard accessEpoch == epoch else { return }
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
