import Foundation

/// Asks T3's own rules, which the app's JavaScript runs (`mobile/src/core/services/t3-sessions.ts`).
extension T3SessionModel {
  /// The model the session itself runs.
  var stored: ChatValue {
    let selection = detail["thread"]["modelSelection"]
    if !selection["instanceId"].text.isEmpty { return selection }
    guard !session["provider"].text.isEmpty else { return .null }
    return .object(["instanceId": session["provider"], "model": .string(session["model"].text)])
  }
  /// The model the next message goes to.
  var selection: ChatValue { picked == .null ? stored : picked }
  var runtimeMode: String { pickedMode.isEmpty ? detail["thread"]["runtimeMode"].text : pickedMode }

  private func request(_ more: [String: ChatValue] = [:]) -> ChatValue {
    var fields: [String: ChatValue] = ["selection": selection, "stored": stored, "stars": .object(stars)]
    let project = detail["thread"]["projectId"].text
    if !project.isEmpty { fields["project"] = .string(project) }
    if !runtimeMode.isEmpty { fields["runtimeMode"] = .string(runtimeMode) }
    return .object(fields.merging(more) { _, new in new })
  }

  /// A long session is more than a megabyte of JSON, so it is written away from the main thread.
  func ask<Value: Decodable & Sendable>(
    _ kind: String, _ fields: [String: ChatValue] = [:], request more: [String: ChatValue] = [:]
  ) async throws -> Value? {
    var ask = fields
    ask["kind"] = .string(kind)
    ask["locale"] = .string(chatLocale().identifier(.bcp47))
    ask["request"] = request(more)
    let message: ChatValue = .object([
      "action": .string("session"), "screen": .string(screen), "ask": .object(ask)
    ])
    let words = try await Task.detached(priority: .userInitiated) {
      String(bytes: try JSONSerialization.data(withJSONObject: message.devJSON), encoding: .utf8)
    }.value
    guard let words else { throw URLError(.cannotParseResponse) }
    return try await DrawingReader.ask(json: words, for: Value.self)
  }

  /// Draws again after a change. Changes that come while it draws are drawn together afterwards.
  func draw() {
    Task { @MainActor in await drawNow() }
  }

  func drawNow(before show: () -> Void = {}) async {
    redraw = true
    guard !isDrawing else {
      // Whoever draws now takes this change too; the anchor has to be read before that.
      show()
      return
    }
    isDrawing = true
    defer { isDrawing = false }
    while redraw {
      redraw = false
      await drawOnce(before: show)
    }
  }

  private func drawOnce(before show: () -> Void) async {
    guard detail != .null else { return }
    let epoch = accessEpoch
    let rows = DevExpanded.rows(detail)
    let content: ChatValue = .object([
      "items": .array(rows), "runs": detail["runs"], "messages": detail["messages"],
      "environmentId": detail["environmentId"]
    ])
    let models: ChatValue = .object(["catalog": detail["catalog"], "providers": detail["providers"]])
    let cursor = detail["hasMoreHistory"].yes ? detail["historyCursor"].text : ""
    var fields: [String: ChatValue] = ["open": .array(open.sorted().map { .string($0) }), "sent": .array(sent)]
    if content != drawnDetail { fields["detail"] = content }
    if models != drawnModels { fields["models"] = models }
    do {
      var answer: T3Drawing? = try await ask("rows", fields)
      if answer == nil {
        // The rules were asked from another screen or a new start of JavaScript, and hold nothing of this one.
        fields["detail"] = content
        fields["models"] = models
        answer = try await ask("rows", fields)
      }
      guard let answer, epoch == accessEpoch else { return }
      drawnDetail = content
      if drawnModels != models { catalogVersion += 1 }
      drawnModels = models
      items = Dictionary(rows.map { ($0.devItemKey, $0) }, uniquingKeysWith: { _, last in last })
      if drawing != answer {
        show()
        drawing = answer
        T3DrawingCache.shared[Self.key(api, path)] = answer
      }
      drawnCursor = cursor
      drawFailed = false
    } catch {
      guard epoch == accessEpoch else { return }
      drawnDetail = .null
      drawnModels = .null
      if drawing == nil { drawFailed = true }
    }
  }

  func picker(rail: String?, query: String, toggled: Set<String>) async -> T3Picker? {
    var more: [String: ChatValue] = [
      "query": .string(query), "toggled": .array(toggled.sorted().map { .string($0) })
    ]
    if let rail { more["rail"] = .string(rail) }
    guard canSend else { return nil }
    if let answer: T3Picker = try? await ask("picker", request: more) { return answer }
    // A return to a cached screen can precede the first draw in a new JavaScript session.
    guard !Task.isCancelled, canSend else { return nil }
    let models: ChatValue = .object(["catalog": detail["catalog"], "providers": detail["providers"]])
    return try? await ask("picker", ["models": models], request: more)
  }

  func pick(_ key: String) async {
    let epoch = accessEpoch
    guard canSend, let choice: T3Choice = try? await ask("pick", ["key": .string(key)]),
      canSend, epoch == accessEpoch else { return }
    take(choice)
  }

  func setOption(_ id: String, _ value: ChatValue) async {
    let epoch = accessEpoch
    guard canSend, let choice: T3Choice = try? await ask("option", ["id": .string(id), "value": value]),
      canSend, epoch == accessEpoch else { return }
    take(choice)
  }

  /// T3 gives the session another model of the same account at once. Another account waits for the next message.
  private func take(_ choice: T3Choice) {
    picked = choice.selection == stored ? .null : choice.selection
    pickedMode = choice.runtimeMode == detail["thread"]["runtimeMode"].text ? "" : choice.runtimeMode
    draw()
    guard choice.save, canSend, picked != .null else { return }
    var body: [String: Any] = ["provider": picked["instanceId"].text, "model": picked["model"].text]
    if !picked["options"].items.isEmpty { body["options"] = picked["options"].devJSON }
    // A choice that could not be saved stays here and goes with the next message.
    let epoch = accessEpoch
    Task { @MainActor in
      guard canSend, epoch == accessEpoch else { return }
      if let result = try? await api.get(path + "/model", "PUT", body), result["saved"].yes,
        epoch == accessEpoch { revision += 1 }
    }
  }

  func star(_ key: String) async {
    guard canSend, savingStars.insert(key).inserted else { return }
    let epoch = accessEpoch
    defer { if epoch == accessEpoch { savingStars.remove(key) } }
    guard let changes: [T3FavoriteChange] = try? await ask("star", ["key": .string(key)]),
      let first = changes.first, canSend, epoch == accessEpoch else { return }
    if errorKey == "t3Session.errors.favoriteFailed" { errorKey = nil }
    stars[key] = .flag(first.favorite)
    do {
      let result = try await api.get(path + "/favorites", "POST", ["changes": changes.map(\.body)])
      guard epoch == accessEpoch else { return }
      guard result["saved"].yes else { throw URLError(.badServerResponse) }
      revision += 1
    } catch {
      guard epoch == accessEpoch else { return }
      stars[key] = nil
      errorKey = "t3Session.errors.favoriteFailed"
    }
  }
}
