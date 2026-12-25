import NessieUI
import SwiftUI

/// Counted sentences, numbers, dates and lists in the reader's language, for the agent screens.
enum AdminAgentWords {
  /// The plural form the reader's language asks for, or the general form when that language has no other.
  static func adminCount(_ key: String, _ count: Int, _ values: [String: String] = [:]) -> String {
    var bindings = values
    if bindings["count"] == nil { bindings["count"] = number(count) }
    let language = chatLocale().language.languageCode?.identifier ?? "en"
    var form = "_other"
    if count == 1 || (language == "fr" && count == 0) { form = "_one" }
    if language == "cs", (2...4).contains(count) { form = "_few" }
    for tail in [form, "_other", ""] {
      let words = adminText(key + tail, bindings)
      if words != key + tail { return words }
    }
    return key
  }

  static func number(_ value: Int) -> String {
    value.formatted(.number.locale(chatLocale()))
  }

  static func number(_ value: ChatValue) -> String {
    if case .number(let amount) = value { return amount.formatted(.number.locale(chatLocale())) }
    return value.text
  }

  static func date(_ raw: String) -> String {
    chatDate(raw).map(date) ?? ""
  }

  static func date(_ date: Date) -> String {
    date.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened, locale: chatLocale()))
  }

  static func day(_ raw: String) -> String {
    chatDate(raw)?.formatted(Date.FormatStyle(date: .abbreviated, time: .omitted, locale: chatLocale())) ?? ""
  }

  static func list(_ words: [String]) -> String {
    let formatter = ListFormatter()
    formatter.locale = chatLocale()
    return formatter.string(from: words) ?? words.joined(separator: ", ")
  }

  static func joined(_ parts: [String?], _ separator: String = " · ") -> String {
    parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: separator)
  }

  static func bytes(_ count: Int) -> String {
    Int64(count).formatted(.byteCount(style: .file).locale(chatLocale()))
  }
}

/// Addresses of the agent API. Text a person typed is escaped fully, `+` and `&` included.
enum AdminAgentPath {
  static func mailbox(_ id: String) -> String { "/api/v1/comms/agents/" + part(id) + "/mailbox" }

  private static let plain = CharacterSet(
    charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.~")

  static func part(_ value: String) -> String {
    value.addingPercentEncoding(withAllowedCharacters: plain) ?? ""
  }

  static func agent(_ id: String, _ tail: String = "") -> String {
    "/api/v1/agents/" + part(id) + tail
  }

  /// The path with the parameters that have a value.
  static func query(_ path: String, _ values: [(String, String)]) -> String {
    let given = values.filter { !$0.1.isEmpty }.map { part($0.0) + "=" + part($0.1) }
    guard !given.isEmpty else { return path }
    return path + (path.contains("?") ? "&" : "?") + given.joined(separator: "&")
  }
}

/// One write at a time for a screen, with what went wrong. Raising `version` reads the screen again.
@MainActor final class AdminAgentActions: ObservableObject {
  @Published private(set) var busy: String?
  @Published private(set) var failed: String?
  @Published private(set) var problem: String?
  @Published private(set) var refusal: ChatFailure?
  @Published private(set) var version = 0

  func refresh() { version += 1 }

  func clear() {
    failed = nil
    problem = nil
    refusal = nil
  }

  func fail(_ id: String, _ words: String) {
    failed = id
    problem = words
  }

  func run(
    _ id: String, _ session: AdminSession, fallback: String? = nil,
    _ work: @escaping @MainActor () async throws -> Void
  ) {
    guard busy == nil else { return }
    busy = id
    clear()
    Task { @MainActor in
      do {
        try await work()
      } catch is CancellationError {
        // The page went away. Nobody is left to read about it.
      } catch {
        refusal = error as? ChatFailure
        fail(id, session.errorMessage(error, fallback: fallback))
      }
      busy = nil
    }
  }
}

/// What the last write ran into, wherever on the screen it belongs.
struct AdminAgentProblem: View {
  @ObservedObject var actions: AdminAgentActions
  var only: String?

  var body: some View {
    if let problem = actions.problem, only == nil || only == actions.failed {
      AdminAgentNote(problem, tone: .danger, onDismiss: { actions.clear() })
    }
  }
}

/// Reads one address and draws its whole answer. Keeps what it had while it reads again.
struct AdminAgentLoad<Content: View>: View {
  let session: AdminSession
  let path: String
  var version = 0
  /// Seconds between quiet reads, for what changes by itself.
  var poll: Double?
  var failure: String?
  /// Says what an error means, where its code says more than its words.
  var explain: ((Error) -> String)?
  /// Draws nothing until there is an answer, for a part the screen can do without.
  var quiet = false
  /// What to say when there is no such thing, or not for this reader.
  var missing: String?
  @ViewBuilder let content: (ChatValue) -> Content
  @State private var answer: ChatValue?
  @State private var answered = ""
  @State private var problem: String?
  @State private var gone = false
  @State private var attempt = 0

  var body: some View {
    Group {
      if let answer, answered == path {
        if quiet {
          // What it draws may be nothing, and the read needs something to stand on.
          ZStack(alignment: .topLeading) {
            LoadStandIn()
            VStack(alignment: .leading, spacing: NessieSpace.s16) { content(answer) }
          }
        } else {
          content(answer)
        }
      } else if quiet {
        LoadStandIn()
      } else if gone, let missing {
        NessieEmptyState(missing)
      } else if let problem {
        NessieErrorState(problem, layout: .inline) { attempt += 1 }
      } else {
        NessieSkeleton(.list, count: 3)
      }
    }
    .task(id: "\(path)|\(version)|\(attempt)") { await read() }
  }

  private func read() async {
    problem = nil
    repeat {
      do {
        let next = try await session.page(path)
        if Task.isCancelled { return }
        answer = next
        answered = path
        problem = nil
        gone = false
      } catch {
        if Task.isCancelled { return }
        let status = (error as? ChatFailure)?.status
        problem = explain?(error) ?? session.errorMessage(error, fallback: failure)
        gone = status == 404
        if let status, [403, 404, 410].contains(status) { answer = nil }
      }
      guard let poll else { return }
      try? await Task.sleep(for: .seconds(poll))
    } while !Task.isCancelled && session.active
  }
}

/// A page of rows and where the next one starts.
struct AdminAgentSlice {
  let rows: [ChatValue]
  let next: String

  /// The two shapes the API pages with: rows in `data`, or in `data.items` with the cursor beside them.
  init(_ answer: ChatValue) {
    let data = answer["data"]
    rows = data.items.isEmpty ? data["items"].items : data.items
    let cursors = [answer["meta"]["nextCursor"].text, data["nextCursor"].text]
    let more = answer["meta"]["hasMore"] != .flag(false) && data["hasMore"] != .flag(false)
    next = more ? cursors.first { !$0.isEmpty } ?? "" : ""
  }

  init(rows: [ChatValue], next: String) {
    self.rows = rows
    self.next = next
  }
}

/// A list that grows a page at a time.
struct AdminAgentFeed<Content: View>: View {
  let session: AdminSession
  /// The address without its cursor.
  let path: String
  var version = 0
  var failure: String?
  /// Says what an error means, where its code says more than its words.
  var explain: ((Error) -> String)?
  var slice: (ChatValue) -> AdminAgentSlice = { AdminAgentSlice($0) }
  @ViewBuilder let content: ([ChatValue]) -> Content
  @State private var rows: [ChatValue]?
  @State private var shown = ""
  @State private var next = ""
  @State private var problem: String?
  @State private var paging: NessiePagingState = .more
  @State private var attempt = 0

  var body: some View {
    VStack(spacing: NessieSpace.s16) {
      if let rows, shown == path {
        content(rows)
        if !next.isEmpty { NessieLoadMore(paging) { Task { await more() } } }
      } else if let problem {
        NessieErrorState(problem, layout: .inline) { attempt += 1 }
      } else {
        NessieSkeleton(.list, count: 5)
      }
    }
    .task(id: "\(path)|\(version)|\(attempt)") { await first() }
  }

  private func first() async {
    problem = nil
    do {
      let page = slice(try await session.page(path))
      if Task.isCancelled { return }
      rows = page.rows
      next = page.next
      shown = path
      paging = .more
    } catch {
      if Task.isCancelled { return }
      rows = nil
      problem = explain?(error) ?? session.errorMessage(error, fallback: failure)
    }
  }

  private func more() async {
    guard paging != .loading else { return }
    let wanted = path
    paging = .loading
    do {
      let page = slice(try await session.page(AdminAgentPath.query(path, [("cursor", next)])))
      guard wanted == path else { return }
      let known = Set((rows ?? []).map(\.id))
      rows = (rows ?? []) + page.rows.filter { $0.id.isEmpty || !known.contains($0.id) }
      next = page.next
      paging = .more
    } catch {
      paging = .failed(explain?(error) ?? session.errorMessage(error, fallback: failure))
    }
  }
}

/// An agent's own picture, or its initials when it has none or the reader may not see it.
struct AdminAgentPicture<Content: View>: View {
  let session: AdminSession
  let attachment: String
  @ViewBuilder let content: (Image?) -> Content
  @State private var picture: UIImage?

  var body: some View {
    content(attachment.isEmpty ? nil : picture.map { Image(uiImage: $0) })
      .task(id: attachment) {
        picture = nil
        guard !attachment.isEmpty else { return }
        let path = "/api/attachments/" + AdminAgentPath.part(attachment)
        let found = await ChatAvatarStore.shared.image(session.api, paths: [path])
        if !Task.isCancelled { picture = found }
      }
  }
}

/// A list row led by an agent's picture.
struct AdminAgentRow: View {
  let session: AdminSession
  let name: String
  var attachment = ""
  var subtitle: String?
  var meta: String?
  var subtitleLines = 3
  var accessory: NessieRowAccessory = .chevron
  var action: (() -> Void)?

  var body: some View {
    AdminAgentPicture(session: session, attachment: attachment) { image in
      NessieListRow(
        name, subtitle: subtitle, meta: meta,
        leading: .avatar(NessieAvatar(name: name, image: image, icon: .bot, shape: .tile)),
        accessory: accessory, subtitleLines: subtitleLines, action: action)
    }
  }
}

extension Binding {
  /// Whether an optional holds something, for a sheet about it. Closing the sheet empties it.
  func adminAgentShown<Wrapped>() -> Binding<Bool> where Value == Wrapped? {
    Binding<Bool>(get: { wrappedValue != nil }, set: { if !$0 { wrappedValue = nil } })
  }

  /// The same value for a picker that starts empty. Picking always leaves a value.
  func adminAgentChoice() -> Binding<Value?> {
    Binding<Value?>(get: { wrappedValue }, set: { if let next = $0 { wrappedValue = next } })
  }
}
