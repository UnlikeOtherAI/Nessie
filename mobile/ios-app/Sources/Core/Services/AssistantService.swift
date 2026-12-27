import Foundation
import NessieChat

/// Manages the Nessie in-app assistant (`/api/site-agent/{pilot,chat,page,procedures}`,
/// `/api/v1/identity/nessie-help`) and lazily loads + trims per-locale written page help so
/// zero help text stays resident in memory while backgrounded.
@MainActor
public final class AssistantService {
  struct ChatMsg {
    let id: Int
    let role: String
    let content: String
  }

  struct Observation {
    let id: String
    let page: [String: Any]
    let messages: [[String: String]]
    let result: [String: Any]?
  }

  public var onBack: (() -> Bool)?
  public var onOpenAddress: ((String) -> Void)?
  public var ownerForKey: ((String) -> String?)?

  let copy: CopyStore
  let store: SessionStore
  let nav: NavController

  var active = false
  var sessionGen = ""
  var enabled = false
  var canTeach = false
  var openView: String?
  var messages: [ChatMsg] = []
  var busy = false
  var failure: String?
  var candidate: String?
  var saving = false
  var saved: String?
  var lastMessageID = 0
  var lastSentJSON = ""

  var epoch = ""
  var instanceID = ""
  var currentPlace = ""
  var inference: [[String: String]] = []
  var awaitingInput = false
  var observation: Observation?
  var reopensAfterTurn = false
  var askingPilot = false
  var turnTask: Task<Void, Never>?

  var namedTopics: [String: String] = [:]
  var loadedHelpLocale: String?
  var loadedHelpMap: [String: JSONValue] = [:]

  public init(copy: CopyStore, store: SessionStore, nav: NavController) {
    self.copy = copy
    self.store = store
    self.nav = nav
  }

  public func start() {
    stop()
    guard let gen = store.session?.generation else { return }
    active = true
    sessionGen = gen
    instanceID = UUID().uuidString.lowercased()
    arrive()
    checkPilot()
  }

  public func stop() {
    turnTask?.cancel()
    turnTask = nil
    active = false
    sessionGen = ""
    enabled = false
    canTeach = false
    openView = nil
    messages.removeAll()
    busy = false
    failure = nil
    candidate = nil
    saving = false
    saved = nil
    inference.removeAll()
    awaitingInput = false
    observation = nil
    askingPilot = false
    reopensAfterTurn = false
    currentPlace = ""
    namedTopics.removeAll()
    trimHelpCache()
    publish()
  }

  public func setForeground(_ isFront: Bool) {
    if !isFront {
      trimHelpCache()
      return
    }
    if active && !enabled { checkPilot() }
  }

  public func trimHelpCache() {
    loadedHelpLocale = nil
    loadedHelpMap.removeAll()
  }

  public func onNavigationChanged() {
    guard active else { return }
    arrive()
  }

  public func receive(owner: String, value: String) {
    guard active else { return }
    let req = JSONValue.decode(value)
    guard req["session"].text == sessionGen else { return }
    switch req["do"].text {
    case "open":
      let view = req["view"].text == "help" ? "help" : "chat"
      if view == "chat" ? enabled : hasHelpForFront() {
        reopensAfterTurn = false
        openView = view
        publish()
      }
    case "close":
      reopensAfterTurn = false
      openView = nil
      publish()
    case "send":
      ask(req["text"].text)
    case "stop":
      stopTurn()
    case "save":
      Task { [weak self] in await self?.saveProcedure() }
    case "retry":
      Task { [weak self] in await self?.reconnect() }
    case "helps":
      let topic = req["topic"].stringValue
      if namedTopics[owner] != topic {
        namedTopics[owner] = topic
        publish()
      }
    default:
      break
    }
  }

  // MARK: - Pilot & Navigation Tracking

  private func checkPilot() {
    guard active, !askingPilot else { return }
    askingPilot = true
    let gen = sessionGen
    Task { [weak self] in
      guard let self else { return }
      if let data = try? await self.store.http.readData("/api/site-agent/pilot"),
         self.active, self.sessionGen == gen {
        self.enabled = data["enabled"].boolValue == true
        self.canTeach = data["canTeach"].boolValue == true
      }
      self.askingPilot = false
      if self.active, self.sessionGen == gen { self.publish() }
    }
  }

  private func reconnect() async {
    guard active, let slot = store.session?.slot else { return }
    failure = nil
    publish()
    _ = await store.restore(slot: slot)
    if active { checkPilot() }
  }

  private func arrive() {
    let entry = nav.state.activeVisit
    let place = entry.map { "\($0.key) \($0.address)" } ?? ""
    if place != currentPlace {
      currentPlace = place
      epoch = UUID().uuidString.lowercased()
      observation = nil
      inference = (awaitingInput || turnTask != nil) ? inference.filter { $0["role"] == "user" } : []
      candidate = nil
      saved = nil
      openView = nil
      if turnTask != nil, let page = currentPagePayload() {
        Task { [weak self] in
          _ = try? await self?.store.http.readData("/api/site-agent/page", method: "POST", body: [
            "pageEpoch": page["epoch"] ?? "",
            "routeTemplate": page["routeTemplate"] ?? "",
            "instanceId": page["instanceId"] ?? "",
          ])
        }
      }
    }
    publish()
  }

}

extension AssistantService {
  // MARK: - Chat Rounds

  private func ask(_ rawText: String) {
    let content = String(rawText.trimmingCharacters(in: .whitespacesAndNewlines).prefix(4000))
    guard enabled, turnTask == nil, !content.isEmpty else { return }
    reopensAfterTurn = false
    appendMessage(role: "user", content: content)
    busy = true
    failure = nil
    saved = nil
    publish()
    let goal = ["role": "user", "content": content]
    turnTask = Task { [weak self] in
      guard let self else { return }
      await self.runRounds(goal: goal)
    }
  }

  private func stopTurn() {
    turnTask?.cancel()
    turnTask = nil
    reopensAfterTurn = false
    inference.removeAll()
    awaitingInput = false
    busy = false
    publish()
  }

  private func runRounds(goal: [String: String]) async {
    var conversation = Array(((awaitingInput ? inference : []) + [goal]).suffix(20))
    awaitingInput = false
    var roundEpoch = epoch
    var continuation: Any?
    var lastResult: [String: Any]?
    var progress: [[String: Any]] = []
    defer {
      turnTask = nil
      busy = false
      if reopensAfterTurn { openView = "chat" }
      reopensAfterTurn = false
      publish()
    }
    for _ in 0..<24 {
      guard !Task.isCancelled, active else { return }
      if roundEpoch != epoch {
        conversation = [goal]
        lastResult = nil
        roundEpoch = epoch
      }
      guard let page = currentPagePayload() else { failure = "service"; return }
      guard let answer = await requestChatRound(
        page: page, conversation: conversation, continuation: continuation, progress: progress, lastResult: lastResult
      ) else {
        if failure != nil || Task.isCancelled { return }
        lastResult = nil
        continue
      }
      continuation = answer["continuation"].isNull ? nil : answer["continuation"].toAny()
      if answer["pageEpoch"].text != epoch || answer["pageInstanceId"].text != instanceID {
        lastResult = nil
        continue
      }
      applyRoundReply(answer, page: page, conversation: &conversation, lastResult: lastResult)
      if answer["action"].isNull {
        awaitingInput = answer["turnState"].text == "needs_input"
        if !awaitingInput { inference.removeAll() }
        return
      }
      let actionName = answer["action"]["name"].text
      let outcome = await executeAction(name: actionName, args: answer["action"]["arguments"])
      guard !Task.isCancelled else { return }
      try? await Task.sleep(for: .milliseconds(350))
      guard !Task.isCancelled else { return }
      if let nextPage = currentPagePayload() {
        progress.append([
          "fromRouteTemplate": page["routeTemplate"] ?? "",
          "toRouteTemplate": nextPage["routeTemplate"] ?? "",
          "action": actionName, "status": outcome["status"] ?? "failed",
        ])
      }
      var res = outcome
      res["name"] = actionName
      lastResult = (roundEpoch == epoch) ? res : nil
    }
    failure = "connection"
  }

  private func requestChatRound(
    page: [String: Any], conversation: [[String: String]],
    continuation: Any?, progress: [[String: Any]], lastResult: [String: Any]?
  ) async -> JSONValue? {
    var body: [String: Any] = ["page": page, "locale": copy.currentLocale, "messages": conversation]
    if let continuation { body["continuation"] = continuation }
    if !progress.isEmpty { body["progress"] = progress }
    if let lastResult { body["result"] = lastResult }
    do {
      return try await store.http.readData("/api/site-agent/chat", method: "POST", body: body)
    } catch let err as APIFailure where err.code == "SITE_AGENT_ROUND_ABANDONED" {
      return nil
    } catch {
      if !Task.isCancelled { failure = Self.failureCode(error) }
      return nil
    }
  }

  private func applyRoundReply(
    _ answer: JSONValue, page: [String: Any],
    conversation: inout [[String: String]], lastResult: [String: Any]?
  ) {
    let teachable = answer["canTeach"].boolValue == true
    observation = teachable
      ? Observation(id: answer["observationId"].text, page: page, messages: conversation, result: lastResult)
      : nil
    candidate = teachable ? answer["procedureCandidate"].stringValue : nil
    let replyText = answer["reply"].text.trimmingCharacters(in: .whitespacesAndNewlines)
    if !replyText.isEmpty {
      let clipped = String(replyText.prefix(4000))
      conversation.append(["role": "assistant", "content": clipped])
      appendMessage(role: "assistant", content: clipped)
    }
    inference = conversation
    publish()
  }

  private func executeAction(name: String, args: JSONValue) async -> [String: Any] {
    if name == "help_show" {
      let mode = args["mode"].text == "chat" ? "chat" : "help"
      if mode == "help" && !hasHelpForFront() { return ["status": "unsupported", "error": "help_unavailable"] }
      openView = mode
      publish()
      return ["status": "dispatched"]
    }
    if name == "page_back" { return await moveScreen { _ = self.onBack?() } }
    guard name == "page_tool_execute" else { return ["status": "unsupported", "error": "unknown_tool"] }
    let ref = args["ref"].text
    let toolArgs = args["arguments"]
    if ref == "nessie_help" {
      var params: [String] = ["language=\(toolArgs["language"].stringValue ?? copy.currentLocale)"]
      if let query = toolArgs["query"].stringValue, !query.isEmpty,
         let enc = query.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
        params.append("query=\(enc)")
      }
      if let section = toolArgs["section"].stringValue, !section.isEmpty,
         let enc = section.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
        params.append("section=\(enc)")
      }
      guard let data = try? await store.http.readData("/api/v1/identity/nessie-help?\(params.joined(separator: "&"))")
      else { return ["status": "failed", "error": "help_unavailable"] }
      return ["status": "observed", "value": data.toAny()]
    }
    if ref == "nessie_open_page" {
      let target = toolArgs["page"].text
      guard target.hasPrefix("/"),
            SurfaceRegistry.shared.match(ScreenBarRoutes.normalizePathname(target)) != nil else {
        return ["status": "failed", "error": "unknown_page"]
      }
      return await moveScreen { self.onOpenAddress?(target) }
    }
    return ["status": "failed", "error": "stale_capability"]
  }

  private func moveScreen(_ action: () -> Void) async -> [String: Any] {
    let beforePlace = currentPlace
    if openView != nil {
      reopensAfterTurn = true
      openView = nil
      publish()
      try? await Task.sleep(for: .milliseconds(450))
    }
    guard !Task.isCancelled else { return ["status": "failed", "error": "cancelled"] }
    guard currentPlace == beforePlace else { return ["status": "failed", "error": "stale_page"] }
    action()
    return currentPlace == beforePlace
      ? ["status": "failed", "error": "navigation_unavailable"]
      : ["status": "dispatched"]
  }

  private func saveProcedure() async {
    guard let obs = observation, let cand = candidate, !saving else { return }
    saving = true
    saved = nil
    publish()
    defer { saving = false; publish() }
    do {
      var ctx: [String: Any] = ["messages": obs.messages]
      ctx["result"] = obs.result ?? NSNull()
      let data = try await store.http.readData("/api/site-agent/procedures", method: "POST", body: [
        "observationId": obs.id, "pageEpoch": obs.page["epoch"] ?? "",
        "candidate": cand, "page": obs.page, "context": ctx,
      ])
      saved = data["status"].text == "saved" ? "saved" : "refused"
    } catch {
      failure = Self.failureCode(error)
    }
  }
}
