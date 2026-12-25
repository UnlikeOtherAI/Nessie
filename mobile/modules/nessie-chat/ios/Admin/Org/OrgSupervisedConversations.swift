import NessieUI
import QuickLook
import SwiftUI

/// A supervised member's conversations with agents, for reading only.
struct OrgSupervisedConversations: View {
  private enum Reading: Hashable {
    case thread(ChatValue)
    case memories
  }

  let session: AdminSession
  let userID: String
  @State private var people: [ChatValue] = []
  @State private var reading: Reading?
  @State private var followed = false

  private var copy: OrgCopy { OrgCopy(session) }
  private var base: String { "/api/v1/identity/people/\(orgQuery(userID))/supervision" }
  private var name: String {
    let found = people.first { $0.id == userID }?["displayName"].text ?? ""
    return found.isEmpty ? adminText("common.unknownUser") : found
  }

  var body: some View {
    let allowed = session.viewer.isOwnerOrAdmin && !session.viewer.teamID.isEmpty && !userID.isEmpty
      && userID != session.viewer.userID
    OrgScreen(
      session: session,
      title: allowed ? copy.supervision("reader.title", ["name": name]) : copy.supervision("reader.conversations")
    ) {
      if allowed {
        OrgNote(copy.supervision("reader.readOnly", ["name": name]))
        list
      } else {
        NessieEmptyState(copy.supervision("reader.loadFailed"), icon: .lock)
      }
    }
    .task { people = (try? await session.get("/api/v1/identity/users"))?.items ?? [] }
    .nessieSheet(
      sheetTitle, isPresented: .orgPresent($reading), subtitle: copy.supervision("reader.readOnlyBadge"), size: .large
    ) {
      switch reading {
      case .thread(let thread): OrgSupervisedThread(session: session, base: base, thread: thread)
      case .memories: OrgSupervisedMemories(session: session, base: base, name: name)
      case nil: EmptyView()
      }
    }
  }

  private var list: some View {
    OrgLoaded(
      session: session, path: base + "/conversations", failure: copy.supervision("reader.loadFailed"),
      poll: { _ in 30 }
    ) { answer, _ in
      let threads = answer["data"]["items"].items
      if threads.isEmpty {
        NessieEmptyState(copy.supervision("reader.empty", ["name": name]), icon: .message)
      } else {
        NessieSection(footer: answer["data"]["truncated"].yes ? copy.supervision("reader.truncated") : nil) {
          ForEach(threads, id: \.self) { thread in row(thread) }
        }
        .onAppear { follow(threads) }
      }
      NessieSection {
        NessieListRow(
          copy.supervision("reader.memories"), subtitle: copy.supervision("reader.memoriesHint", ["name": name]),
          leading: .icon(.info), accessory: .chevron
        ) { reading = .memories }
        NessieListRow(copy.supervision("reader.alertSettings"), leading: .icon(.notifications), accessory: .chevron) {
          session.open("/admin/personal/notifications")
        }
      }
    }
  }

  private func row(_ thread: ChatValue) -> some View {
    let unchecked = thread["unchecked"].yes
    let agents = ["agents": names(thread)]
    let source = thread["kind"].text == "group"
      ? copy.supervision("reader.group", agents) : copy.supervision("reader.withAgents", agents)
    let detail = [
      source, OrgFormat.moment(thread["lastMessageAt"].text),
      unchecked ? copy.supervision("reader.uncheckedHint") : "",
    ].filter { !$0.isEmpty }.joined(separator: "\n")
    return NessieListRow(
      title(thread), subtitle: detail,
      leading: .icon(unchecked ? .shieldAlert : .message, tone: unchecked ? .warning : .neutral),
      accessory: unchecked ? .pill(copy.supervision("reader.unchecked"), tone: .warning) : .chevron, subtitleLines: 6
    ) { reading = .thread(thread) }
  }

  private var sheetTitle: String {
    if case .thread(let thread) = reading { return title(thread) }
    return copy.supervision("reader.memories")
  }

  private func title(_ thread: ChatValue) -> String {
    let own = thread["title"].text
    if !own.isEmpty { return own }
    return thread["kind"].text == "group" ? thread["roomLabel"].text : names(thread)
  }

  private func names(_ thread: ChatValue) -> String {
    thread["agents"].items.map(copy.agent).joined(separator: ", ")
  }

  /// An alert's link is only a choice from the list: a thread that is not in it stays closed.
  private func follow(_ threads: [ChatValue]) {
    guard !followed else { return }
    followed = true
    guard let asked = session.query["conversation"] else { return }
    if asked == "memories" {
      reading = .memories
    } else if let thread = threads.first(where: { $0["threadId"].text == asked }) {
      reading = .thread(thread)
    }
  }
}

private struct OrgSupervisedMemories: View {
  let session: AdminSession
  let base: String
  let name: String

  var body: some View {
    let copy = OrgCopy(session)
    OrgLoaded(
      session: session, path: base + "/memories", failure: copy.supervision("reader.loadFailed"), poll: { _ in 30 }
    ) { answer, _ in
      let memories = answer["data"]["items"].items
      if answer["data"]["memoryService"].text == "unavailable" {
        OrgNote(copy.supervision("reader.memoryServiceUnavailable"), tone: .warning)
      }
      if memories.isEmpty {
        NessieEmptyState(copy.supervision("reader.memoriesEmpty", ["name": name]))
      } else {
        NessieSection {
          ForEach(memories, id: \.self) { memory in
            let when = memory["createdAt"].text
            NessieListRow(
              memory["text"].text,
              subtitle: [memory["agent"]["name"].text, when.isEmpty ? "" : OrgFormat.moment(when)]
                .filter { !$0.isEmpty }.joined(separator: " · "),
              titleLines: 30)
          }
        }
      }
    }
  }
}

/// One conversation, oldest first, with earlier pages above.
private struct OrgSupervisedThread: View {
  let session: AdminSession
  let base: String
  let thread: ChatValue
  @StateObject private var earlier = OrgAction()
  @State private var newest: [ChatValue]?
  @State private var older: [ChatValue] = []
  /// Where the page before the oldest one on screen starts; empty at the beginning of the conversation.
  @State private var cursor = ""
  @State private var problem: String?
  @State private var attempt = 0

  private var copy: OrgCopy { OrgCopy(session) }
  private var path: String { base + "/conversations/" + orgQuery(thread["threadId"].text) }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let problem { NessieErrorState(problem, layout: .inline) { attempt += 1 } }
      if let newest {
        let shown = messages(newest)
        if !cursor.isEmpty {
          OrgButton(title: copy.supervision("reader.earlier"), loading: earlier.busy, run: readEarlier)
        }
        OrgProblem(action: earlier)
        if shown.isEmpty {
          NessieEmptyState(copy.supervision("reader.noMessages"), icon: .message)
        } else {
          NessieSection {
            ForEach(shown, id: \.id) { message in
              OrgSupervisedMessage(session: session, path: path, thread: thread, message: message)
            }
          }
        }
      } else if problem == nil {
        NessieSpinner().frame(maxWidth: .infinity)
      }
    }
    .task(id: attempt) { await follow() }
  }

  private func messages(_ newest: [ChatValue]) -> [ChatValue] {
    var known = Set<String>()
    return (newest + older)
      .filter { $0["threadId"].text == thread["threadId"].text && known.insert($0.id).inserted }
      .sorted { $0["createdAt"].text < $1["createdAt"].text }
  }

  @MainActor private func follow() async {
    problem = nil
    while !Task.isCancelled {
      do {
        let answer = try await session.page(path + "/messages")
        guard !Task.isCancelled else { return }
        // What scrolled out of the newest page stays on screen.
        if let newest { older = newest + older }
        if newest == nil { cursor = next(answer) }
        newest = answer["data"].items
        try await Task.sleep(nanoseconds: 15_000_000_000)
      } catch {
        if !Task.isCancelled { problem = copy.supervision("reader.loadFailed") }
        return
      }
    }
  }

  private func next(_ answer: ChatValue) -> String {
    answer["meta"]["hasMore"].yes ? answer["meta"]["nextCursor"].text : ""
  }

  private func readEarlier() {
    let before = cursor
    let failure = copy.supervision("reader.loadFailed")
    earlier.run(message: { _ in failure }) {
      let answer = try await session.page(path + "/messages?before=" + orgQuery(before))
      older += answer["data"].items
      cursor = next(answer)
    }
  }
}

private struct OrgSupervisedMessage: View {
  let session: AdminSession
  /// The conversation's own routes, which are the only ones a supervisor may read its files by.
  let path: String
  let thread: ChatValue
  let message: ChatValue
  @StateObject private var opener = OrgFileOpener()
  @State private var files: [ChatValue] = []
  @State private var failed = false
  @State private var attempt = 0

  private var withheld: Bool { message["restricted"].yes || !message["deletedAt"].text.isEmpty }
  private var filePath: String { path + "/messages/" + orgQuery(message.id) + "/attachments" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieListRow(
        author, subtitle: text, meta: OrgFormat.moment(message["createdAt"].text), subtitleLines: 200)
      if failed {
        NessieErrorState(OrgCopy(session).supervision("reader.loadFailed"), layout: .inline) { attempt += 1 }
      }
      ForEach(files, id: \.id) { file in
        NessieAttachmentPill(
          name: file["filename"].text,
          detail: opener.running == file.id
            ? adminText("common.attachment.downloading")
            : opener.failed == file.id
              ? adminText("common.attachment.downloadFailed") : adminText("common.attachment.download"),
          icon: file["kind"].text == "image" ? .image : .file,
          action: {
            opener.open(file.id, name: file["filename"].text) {
              try await session.api.download(path + "/attachments/" + orgQuery(file.id), to: $0)
            }
          }
        )
        .nessiePageMargin()
      }
    }
    .quickLookPreview($opener.preview)
    .task(id: attempt) {
      let count = message["attachmentCount"].orgNumber ?? 1
      guard !withheld, count > 0 else { return }
      failed = false
      do { files = try await session.get(filePath).items } catch { failed = !Task.isCancelled }
    }
  }

  private var author: String {
    switch message["role"].text {
    case "system": return adminText("channels.child.systemName")
    case "assistant":
      let agent = thread["agents"].items.first { $0.id == message["agentId"].text }
      return agent.map(OrgCopy(session).agent) ?? adminText("channels.child.genericAgent")
    default:
      let name = message["author"]["displayName"].text
      return name.isEmpty ? adminText("common.unknownUser") : name
    }
  }

  private var text: String {
    if !message["deletedAt"].text.isEmpty { return adminText("channels.messageFeed.deleted") }
    if message["restricted"].yes { return adminText("channels.child.restrictedWithheld") }
    return ChatAgentFailureNotice.text(message, localize: L) ?? ChatRunNotice.text(message) ?? message["content"].text
  }
}

/// Fetches a file to look at, and puts it away once it is closed.
@MainActor final class OrgFileOpener: ObservableObject {
  @Published var preview: URL? {
    didSet { if preview == nil { clean() } }
  }
  @Published private(set) var running: String?
  @Published private(set) var failed: String?
  private var folder: URL?

  func open(_ id: String, name: String, fetch: @escaping (URL) async throws -> Void) {
    guard running == nil else { return }
    running = id
    failed = nil
    Task {
      defer { running = nil }
      do {
        let place = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
        folder = place
        let plain = (name as NSString).lastPathComponent
        let url = place.appendingPathComponent(["", ".", "..", "/"].contains(plain) ? "file" : plain)
        try await fetch(url)
        preview = url
      } catch {
        clean()
        failed = id
      }
    }
  }

  private func clean() {
    if let folder { try? FileManager.default.removeItem(at: folder) }
    folder = nil
  }
}
