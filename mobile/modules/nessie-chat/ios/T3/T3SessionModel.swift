import SwiftUI

/// One open T3 session: what the computer said last, what T3's rules make of it, and what the person has chosen.
/// The same thread can be reached from the team list, a computer or a ticket. Its persisted draft and display
/// snapshot follow the computer and thread, never the entry route.
@MainActor @Observable final class T3SessionModel {
  let api: ChatAPI
  let executorID: String
  let threadID: String
  let path: String
  /// The name this screen's rules go by in the app's JavaScript.
  @ObservationIgnored let screen = "t3-" + UUID().uuidString

  var detail: ChatValue
  var failed = false
  var errorKey: String?
  var busy = false
  var revision = 0
  var sent: [ChatValue] = []
  var accessEpoch = 0
  var historyRetry = 0

  /// Drawn by T3's rules. Nil until they have answered once.
  var drawing: T3Drawing?
  var drawFailed = false
  /// Where the drawn rows begin. It changes with them, so the list can keep its place.
  var drawnCursor = ""
  /// Runs and groups of tool calls the person opened.
  var open: Set<String> = []
  /// Rows the person unfolded in place, and messages long enough to fold. A row far from the screen is not drawn,
  /// so it cannot remember this itself.
  var unfolded: Set<String> = []
  var long: Set<String> = []
  /// What opened tool calls showed last, by row.
  var details: [String: T3WorkDetail] = [:]
  /// Something was just opened: the list grows under it instead of keeping to its end.
  var holds = false
  /// The session's items by their id, which an opened tool call reads.
  var items: [String: ChatValue] = [:]
  /// Finished runs whose tool calls are on their way.
  var loadingRuns: Set<String> = []

  /// A model chosen here that the session does not have yet.
  var picked: ChatValue = .null
  var pickedMode = ""
  /// Stars pressed here that the computer has not confirmed.
  var stars: [String: ChatValue] = [:]
  var savingStars: Set<String> = []
  /// Only changes after JavaScript has accepted the new catalogue.
  var catalogVersion = 0

  @ObservationIgnored var linkTask: Task<Void, Never>?
  @ObservationIgnored var anchor = DevHistoryAnchor()
  @ObservationIgnored var drawnDetail: ChatValue = .null
  @ObservationIgnored var drawnModels: ChatValue = .null
  @ObservationIgnored var redraw = false
  @ObservationIgnored var isDrawing = false
  @ObservationIgnored private var grace = DevGrace()

  init(api: ChatAPI, executorID: String, threadID: String) {
    self.api = api
    self.executorID = executorID
    self.threadID = threadID
    path = "/api/v1/executors/" + ClientsLink.segment(executorID) + "/t3-sessions/" + ClientsLink.segment(threadID)
    detail = DevSnapshots.shared.cachedSync(api, path)?.devDisplay ?? .null
    // The rows drawn last stand until T3's rules have read this visit's first answer.
    if detail != .null { drawing = T3DrawingCache.shared[Self.key(api, path)] }
  }

  static func key(_ api: ChatAPI, _ path: String) -> String {
    [api.endpoint.absoluteString, api.userID, api.organizationID, api.teamID, path].joined(separator: "\u{1f}")
  }

  var draft: ChatComposerDraft { api.drafts.composer(channel: "dev/steer/" + path) }
  var session: ChatValue { detail["session"] }
  var title: String {
    [detail["thread"]["title"].text, session["title"].text].first { !$0.isEmpty } ?? devText("t3Session.defaultTitle")
  }
  var subtitle: String { devDetails(session["projectTitle"].text, detail["machineLabel"].text, standing) }
  var run: String? {
    guard !detail["restored"].yes else { return nil }
    return detail["runs"].items.last {
      ["preparing", "starting", "running", "waiting"].contains($0["status"].text)
    }?.id
  }
  var currentRead: Bool { !failed && !detail["restored"].yes && detail["bridgeError"].text.isEmpty }
  var canSend: Bool { currentRead && detail["canSend"].yes }

  /// Only what the conversation itself does not say.
  private var standing: String {
    if session["archived"].yes || session["section"].text == "archived" { return devText("t3Organize.archived") }
    if (DevTime.date(session["snoozedUntil"].text) ?? .distantPast) > Date() {
      return devText("t3Session.shelves.snoozed")
    }
    if session["settled"].yes || !session["settledAt"].text.isEmpty { return devText("t3Organize.settled") }
    return ""
  }

  /// What an empty conversation says: why the computer cannot be read, else what may be done here.
  var emptyMessage: String {
    let machine = ["machine": detail["machineLabel"].text]
    if failed { return devText("native.bridge.failed") }
    if !detail["bridgeError"].text.isEmpty { return devText(DevSync.bridgeReason(detail["bridgeErrorCode"].text)) }
    if canSend {
      let agent = detail["launchingAgent"]["name"].text
      return agent.isEmpty ? devText("t3Session.steering.connected", machine)
        : devText("t3Session.steering.connectedWithAgent", machine.merging(["agent": agent]) { first, _ in first })
    }
    return detail["bridgeReady"].yes ? devText("t3Session.ticketPlaceholder")
      : devText("t3Session.steering.readOnlyInfo", machine)
  }

  /// Requests that wait for this person, which T3 puts as cards above the composer.
  var requests: [ChatValue] {
    let pending = Set(detail["runtimeRequests"].items.filter { $0["status"].text == "pending" }.map(\.id))
    guard !pending.isEmpty, canSend else { return [] }
    return DevExpanded.rows(detail).map { $0["item"] }.filter { item in
      ["approval_request", "user_input_request", "secret_request"].contains(item["type"].text)
        && pending.contains(Self.request(of: item))
    }
  }

  static func request(of item: ChatValue) -> String {
    item["requestId"].text.isEmpty ? item.id : item["requestId"].text
  }

  /// Reads the session until its screen leaves: every three seconds while it works, less and less often at rest.
  func follow() async {
    if detail == .null {
      let saved: ChatValue?
      if let ready = DevSnapshots.shared.cachedSync(api, path) { saved = ready } else {
        saved = await DevSnapshots.shared.read(api, path)
      }
      if let saved, !Task.isCancelled { detail = saved.devDisplay }
    }
    draw()
    var idle = 8
    while api.isActive && !Task.isCancelled {
      let epoch = accessEpoch
      do {
        let data = try await DevSnapshots.shared.fetch(api, path)
        try Task.checkCancellation()
        guard epoch == accessEpoch else { continue }
        if data["bridgeError"].text.isEmpty { grace.end() } else if stands() {
          try? await Task.sleep(for: .seconds(3))
          continue
        }
        idle = !failed && data == detail ? min(30, idle * 2) : 8
        take(data)
      } catch {
        guard !Task.isCancelled else { return }
        if let status = (error as? ChatFailure)?.status, [401, 403, 404, 410].contains(status) {
          withdraw()
        } else if stands() {
          try? await Task.sleep(for: .seconds(3))
          continue
        } else {
          // The turn at work stays open, as in T3: nobody knows that it ended.
          detail = detail.devDisplay.devReplacing(["bridgeReady": .flag(false)])
        }
        failed = true
        draw()
      }
      try? await Task.sleep(for: .seconds(run != nil ? 3 : failed ? 5 : idle))
    }
  }

  /// Whether the session read last stays as it is after a miss: the turn at work, the questions, what is being typed.
  private func stands() -> Bool { detail != .null && currentRead && grace.covers() }

  private func take(_ data: ChatValue) {
    if data["environmentId"] != detail["environmentId"] {
      resetEnvironment()
    } else if data["historyGaps"].items.count > detail["historyGaps"].items.count {
      anchor.capture()
    }
    // A read may race a write to another star. Keep every edit whose own receipt is still outstanding.
    if data["bridgeError"].text.isEmpty {
      stars = stars.filter { savingStars.contains($0.key) }
    }
    if picked != .null, picked == data["thread"]["modelSelection"] { picked = .null }
    if pickedMode == data["thread"]["runtimeMode"].text { pickedMode = "" }
    detail = data
    failed = false
    draw()
  }

  private func resetEnvironment() {
    accessEpoch += 1
    linkTask?.cancel()
    drawing = nil
    drawnDetail = .null
    drawnModels = .null
    drawnCursor = ""
    items = [:]
    details = [:]
    open = []
    long = []
    unfolded = []
    loadingRuns = []
    sent = []
    picked = .null
    pickedMode = ""
    savingStars = []
    stars = [:]
    errorKey = nil
    anchor = DevHistoryAnchor()
    T3DrawingCache.shared[Self.key(api, path)] = nil
  }

  func withdraw() {
    resetEnvironment()
    DrawingReader.leave(screen)
    detail = .null
    failed = true
  }

  func leave() {
    linkTask?.cancel()
    draft.flush()
    DrawingReader.leave(screen)
    // The rules drop what they hold with the screen, so a return sends everything again.
    drawnDetail = .null
    drawnModels = .null
  }
}

/// The last rows of a few sessions, so that going back to one does not start from a spinner. Memory only.
@MainActor final class T3DrawingCache {
  static let shared = T3DrawingCache()
  private var held: [(key: String, drawing: T3Drawing)] = []

  subscript(key: String) -> T3Drawing? {
    get { held.first { $0.key == key }?.drawing }
    set {
      held.removeAll { $0.key == key }
      if let newValue { held.append((key, newValue)) }
      if held.count > 8 { held.removeFirst() }
    }
  }
}
