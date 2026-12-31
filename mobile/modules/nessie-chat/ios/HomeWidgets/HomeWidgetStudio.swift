import Foundation

/// A widget being made: what the person and the designer said, and the widget as it stands. Nothing is kept until
/// they save it.
@MainActor final class HomeWidgetStudio: ObservableObject {
  struct Message: Hashable {
    let mine: Bool
    var words: String
  }

  enum Activity: String {
    case thinking, read, picture, design
  }

  @Published private(set) var messages: [Message] = []
  @Published var input = ""
  /// What the designer is doing now, or nil when it is the person's turn.
  @Published private(set) var activity: Activity?
  @Published private(set) var failed = false
  @Published private(set) var outOfCredits = false
  @Published private(set) var design: HomeWidgetDesign?
  /// The person's own values, once they were read.
  @Published private(set) var content: HomeWidgetContent?
  @Published private(set) var picture: URL?
  /// Something differs from what is on the Home Screen.
  @Published private(set) var isChanged = false

  let record: HomeWidgetRecord?
  private let api: ChatAPI
  private let language: String
  private var painted: (name: String, data: Data)?
  private var stream: Task<Void, Never>?

  init(api: ChatAPI, language: String, record: HomeWidgetRecord? = nil, starter: HomeWidgetDesign? = nil) {
    (self.api, self.language, self.record) = (api, language, record)
    design = record?.design ?? starter
    picture = record.flatMap { HomeWidgetLibrary.shared.picture(of: $0) }
    content = record.flatMap { HomeWidgetLibrary.shared.content(of: $0) }
    // An idea can be taken as it is.
    isChanged = record == nil && starter != nil
  }

  var isWorking: Bool { activity != nil }

  /// The values an idea or a kept widget shows for this person now.
  func readValues() async {
    guard let design, activity == nil, let read = await Self.values(of: design, api) else { return }
    if self.design?.document == design.document { content = read }
  }

  static func values(of design: HomeWidgetDesign, _ api: ChatAPI) async -> HomeWidgetContent? {
    guard design.readsData else { return design.sample }
    let answer = try? await api.get(
      "/api/v1/integrations/home-widgets/preview", "POST",
      ["timeZone": TimeZone.current.identifier, "data": design.sources], forceNetwork: true)
    return answer.flatMap { HomeWidgetContent(HomeWidgetJSON($0.json)) }
  }

  func send() {
    let words = input.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !words.isEmpty, !isWorking, api.isActive else { return }
    input = ""
    failed = false
    outOfCredits = false
    messages.append(Message(mine: true, words: String(words.prefix(8000))))
    activity = .thinking
    var body: [String: Any] = [
      "messages": messages.suffix(60).map { ["role": $0.mine ? "user" : "assistant", "content": $0.words] },
      "hasPicture": picture != nil, "timeZone": TimeZone.current.identifier, "language": language
    ]
    body["design"] = design.flatMap { try? JSONSerialization.jsonObject(with: $0.document) }
    stream = Task { @MainActor in
      do {
        try await read(try await api.postEventStream("/api/v1/integrations/home-widgets/design", body))
      } catch is CancellationError {
        // Somebody pressed Stop.
      } catch {
        if !Task.isCancelled { refuse((error as? ChatFailure)?.code ?? "") }
      }
      if !Task.isCancelled { activity = nil }
    }
  }

  func stop() {
    stream?.cancel()
    activity = nil
  }

  func save(team: String) throws {
    guard let design else { return }
    _ = try HomeWidgetLibrary.shared.save(
      design, as: record ?? HomeWidgetRecord(userID: api.userID, teamID: api.teamID, teamName: team, design: design),
      picture: painted, keepsPicture: picture != nil)
    isChanged = false
  }

  private func refuse(_ code: String) {
    failed = true
    outOfCredits = code == "CREDITS_EXHAUSTED"
  }

  private func read(_ bytes: URLSession.AsyncBytes) async throws {
    var event = ""
    for try await line in bytes.lines {
      try Task.checkCancellation()
      guard api.isActive else { throw CancellationError() }
      if line.hasPrefix("event:") {
        event = String(line.dropFirst(6)).trimmingCharacters(in: .whitespaces)
      } else if line.hasPrefix("data:"), let data = HomeWidgetJSON(data: Data(line.dropFirst(5).utf8)) {
        try take(event, data)
        event = ""
      }
    }
  }

  private func take(_ event: String, _ data: HomeWidgetJSON) throws {
    switch event {
    case "text.delta":
      if messages.last?.mine != false { messages.append(Message(mine: false, words: "")) }
      messages[messages.count - 1].words += data["content"].text ?? ""
    case "activity": activity = data["kind"].text.flatMap(Activity.init) ?? .thinking
    case "picture":
      guard let bytes = data["data"].text.flatMap({ Data(base64Encoded: $0) }) else { return }
      let name = UUID().uuidString.lowercased()
      let file = FileManager.default.temporaryDirectory.appendingPathComponent(name).appendingPathExtension("jpg")
      try bytes.write(to: file, options: .completeFileProtection)
      painted = (name, bytes)
      picture = file
    case "widget":
      guard let document = data["design"].data, let next = HomeWidgetDesign(document: document) else { return }
      design = next
      content = HomeWidgetContent(data["content"])
      isChanged = true
      activity = .thinking
    case "error": refuse(data["code"].text ?? "")
    default: break
    }
  }
}
