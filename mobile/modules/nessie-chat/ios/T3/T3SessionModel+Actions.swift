import SwiftUI

/// What a person does in a session: read further back, answer, stop, and send.
extension T3SessionModel {
  func perform(
    _ key: String, readStatuses: Set<Int> = [], onFailure: @escaping @MainActor () -> Void = {},
    action: @escaping @MainActor () async throws -> Void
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

  func earlier() {
    let cursor = detail["historyCursor"].text
    let epoch = accessEpoch
    let environment = detail["environmentId"]
    guard !cursor.isEmpty, !failed, !detail["restored"].yes else { return }
    perform("log.loadError", readStatuses: [401, 403, 404, 410], onFailure: { self.historyRetry += 1 }) { [self] in
      let page = try await DevSnapshots.shared.earlier(api, path: path, cursor: cursor, current: detail)
      if accessEpoch == epoch, detail["environmentId"] == environment, detail["historyCursor"].text == cursor {
        detail = DevSync.prepend(page, to: detail)
        await drawNow { self.anchor.capture() }
      }
    }
  }

  /// Opens or closes a finished run or a group of tool calls. A run the computer only summarised loads first.
  func toggle(_ id: String, loads: [String] = []) {
    hold()
    if open.remove(id) == nil {
      open.insert(id)
      if !loads.isEmpty { load(loads, for: id) }
    }
    draw()
  }

  /// Opens or closes one row under its own line.
  func unfold(_ row: String) {
    hold()
    withAnimation(.easeInOut(duration: 0.18)) { unfolded.formSymmetricDifference([row]) }
  }

  /// Opens the last finished turn that agents worked in, and says which row it is. While they work there is none.
  func openAgents() -> String? {
    guard let fold = drawing?.rows.last(where: { $0.kind == "fold" && $0.agents != nil }), let run = fold.run
    else { return nil }
    if !open.contains(run) { toggle(run, loads: fold.loads ?? []) }
    return fold.id
  }

  func hold() {
    holds = true
    Task { @MainActor in
      try? await Task.sleep(for: .seconds(1))
      holds = false
    }
  }

  private func load(_ summaries: [String], for run: String) {
    guard currentRead, loadingRuns.insert(run).inserted else { return }
    Task { @MainActor in
      defer { loadingRuns.remove(run) }
      do {
        for id in summaries { try await load(summary: id) }
      } catch {
        open.remove(run)
        errorKey = "detail.historyFailed"
        draw()
      }
    }
  }

  private func load(summary id: String) async throws {
    // A long run comes in pages.
    for _ in 0..<40 {
      guard let row = detail["items"].items.first(where: { $0["sourceItemId"].text == id }) else { return }
      let cursor = DevExpanded.workCursor(row, detail["expandedItems"][row.devItemKey])
      guard !cursor.isEmpty else { return }
      try await expand(row, cursor: cursor)
      draw()
    }
  }

  private func expand(_ row: ChatValue, cursor: String) async throws {
    let environment = detail["environmentId"]
    let epoch = accessEpoch
    let response = try await DevSnapshots.shared.expand(
      api, path: path, environment: environment, row: row, cursor: cursor)
    guard accessEpoch == epoch, detail != .null, detail["environmentId"] == environment else { return }
    detail = DevExpanded.apply(response, row: row, cursor: cursor, to: detail)
  }

  /// What a tool call did. One whose output was left out of the history is read whole first.
  func work(_ row: ChatValue) async throws -> T3WorkDetail? {
    let left = ["textOmitted", "outputOmitted", "filesOmitted", "promptOmitted", "resultOmitted", "inputOmitted"]
    var item = row["item"]
    if left.contains(where: { item[$0].yes }) {
      let held = detail["expandedItems"][row.devItemKey]["body"]
      if held == .null, currentRead { try await expand(row, cursor: "") }
      let body = detail["expandedItems"][row.devItemKey]["body"]
      if body != .null { item = body }
    }
    return try await ask("work", ["item": item])
  }

  /// Reads what an opened call shows. False when there is nothing to show for it.
  func read(_ row: T3Row, _ item: ChatValue) async -> Bool {
    do {
      if let answer = try await work(item) { details[row.id] = answer }
    } catch { if Task.isCancelled { return true } }
    return details[row.id] != nil
  }

  func interrupt() {
    guard let run else { return }
    perform("t3Session.errors.interruptFailed") { [self] in
      let result = try await api.get(path + "/interrupt", "POST", ["runId": run])
      guard result["interrupted"].yes else { throw URLError(.badServerResponse) }
    }
  }

  func respond(_ body: [String: Any]) {
    perform("t3Session.requests.failed") { [self] in
      let result = try await api.get(path + "/respond", "POST", body)
      guard result["responded"].yes else { throw URLError(.badServerResponse) }
    }
  }

  var sendable: Bool {
    let text = draft.text.trimmingCharacters(in: .whitespacesAndNewlines)
    return canSend && !busy && !text.isEmpty && text.utf16.count <= 32_000
  }

  /// A message can wait for the run at work to end instead of steering it.
  var canQueue: Bool { sendable && run != nil && detail["bridgeReady"].yes && draft.devDispatch == nil }

  private func dispatch(queue: Bool) -> DevMessageDispatch {
    let target = queue ? nil : run
    // An older Nessie Computer refuses a message with options, and knows no catalogue.
    let held = detail["catalog"] != .null
    let changed = picked != .null && picked != stored
    var options: String?
    if changed, held, !picked["options"].items.isEmpty,
      let bytes = try? JSONSerialization.data(withJSONObject: picked["options"].devJSON) {
      options = String(bytes: bytes, encoding: .utf8)
    }
    return DevMessageDispatch(
      mode: queue ? .queue : target == nil ? .start : .steer, targetRunId: target,
      provider: changed ? picked["instanceId"].text : nil, model: changed ? picked["model"].text : nil,
      options: options, runtimeMode: held && !pickedMode.isEmpty ? pickedMode : nil)
  }

  func send(queue: Bool = false) {
    let text = draft.text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard sendable else { return }
    guard !queue || (detail["bridgeReady"].yes && run != nil) else { return }
    let epoch = accessEpoch
    let dispatch = draft.devDispatch ?? dispatch(queue: queue)
    perform("t3Session.errors.sendFailed") { [self] in
      let id = try draft.beginSubmission(dispatch: dispatch).uuidString.lowercased()
      var body: [String: Any] = ["message": text, "clientActionId": id, "mode": dispatch.mode.rawValue]
      if let target = dispatch.targetRunId { body["targetRunId"] = target }
      if let provider = dispatch.provider { body["provider"] = provider }
      if let model = dispatch.model, !model.isEmpty { body["model"] = model }
      if let options = dispatch.options { body["options"] = try JSONSerialization.jsonObject(with: Data(options.utf8)) }
      if let mode = dispatch.runtimeMode { body["runtimeMode"] = mode }
      let result = try await api.get(path + "/send", "POST", body)
      guard result["delivered"].yes else { throw URLError(.badServerResponse) }
      guard accessEpoch == epoch else { return }
      note(sent: id, text: text, result: result, steering: dispatch.mode == .steer)
      draft.clear()
      draw()
    }
  }

  private func note(sent id: String, text: String, result: ChatValue, steering: Bool) {
    let messageID = "nessie-" + id
    guard !sent.contains(where: { $0.id == messageID }) else { return }
    let agent = detail["launchingAgent"]["name"].text
    let note = devDetails(
      steering ? devText("t3Session.steering.steerTag") : "",
      result["notifiedAgents"].count >= 1 && !agent.isEmpty
        ? devText("t3Session.steering.notified", ["agent": agent]) : "")
    var message: [String: ChatValue] = [
      "id": .string(messageID), "text": .string(text), "at": .string(result["steeredAt"].text)
    ]
    if !note.isEmpty { message["note"] = .string(note) }
    sent.append(.object(message))
  }
}
