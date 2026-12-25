import Foundation

/// One file of a page as somebody is writing it, ahead of its save. An HTML file has no name of its own here.
struct DocsDraftFile: Equatable, Sendable {
  let path: String
  let text: String
}

/// What the designer is writing into the open page, as it is written. The page's lane says that there is more, and
/// the server's copy of the draft says what, so nothing that was missed on the way matters. The draft stands over the
/// saved page until what it was saved as has arrived: the page never falls back in between. The same rules live in
/// docs/DocsLiveDraft.kt, and in `facades/knowledge/live-draft.ts` on the web.
@MainActor final class DocsLiveDraft: ObservableObject {
  /// Nil while nobody writes.
  @Published private(set) var files: [DocsDraftFile]?

  private static let rest = Duration.milliseconds(500)
  /// Nobody has written for this long: the writer may be gone, so the server is asked.
  private static let silence: TimeInterval = 10
  /// A saved revision that never arrives stops hiding the page.
  private static let grace = Duration.seconds(15)

  private var api: ChatAPI?
  private var pageID = ""
  private var writes = false
  /// The lane told of something that has not been read yet.
  private var isBehind = false
  private var saved: String?
  private var revision = ""
  private var reading: Task<Void, Never>?

  /// Hears about one page on its lane. The lane is opened after this.
  func listen(on presence: DocsPresence, api: ChatAPI, pageID: String) {
    self.api = api
    self.pageID = pageID
    // Whatever happened while the lane was not open is read back.
    presence.connected = { [weak self] in self?.follow() }
    presence.heard = { [weak self] name, data in
      if name == "page.draft" { self?.hear(data) }
    }
  }

  /// The screen is gone, and with it the lane.
  func leave() {
    reading?.cancel()
    reading = nil
    writes = false
    saved = nil
    files = nil
  }

  /// The page now shows this saved revision.
  func shown(_ revision: String) {
    self.revision = revision
    if saved == revision { settle() }
  }

  private func hear(_ event: ChatValue) {
    guard event["type"].text == "end" else {
      saved = nil
      follow()
      return
    }
    writes = false
    let saved = event["saved"].text
    if saved.isEmpty || saved == revision {
      settle()
      return
    }
    self.saved = saved
    Task { [weak self] in
      try? await Task.sleep(for: Self.grace)
      if self?.saved == saved { self?.settle() }
    }
  }

  private func settle() {
    saved = nil
    files = nil
  }

  private func follow() {
    writes = true
    isBehind = true
    guard reading == nil else { return }
    reading = Task { [weak self] in
      var looked = Date.distantPast
      while !Task.isCancelled, await self?.look(since: &looked) == true {
        do { try await Task.sleep(for: Self.rest) } catch { return }
      }
      if !Task.isCancelled { self?.reading = nil }
    }
  }

  /// Reads the draft when there is more of it. Answers false once nobody writes.
  private func look(since looked: inout Date) async -> Bool {
    guard writes, let api, api.isActive else { return false }
    guard isBehind || Date().timeIntervalSince(looked) > Self.silence else { return true }
    isBehind = false
    looked = Date()
    let path = "/api/v1/knowledge/pages/" + ClientsLink.segment(pageID) + "/live-draft"
    guard let found = try? await api.get(path)["draft"], !Task.isCancelled else { return writes }
    if found == .null {
      // The lane has said more since the question was asked: the answer is older than that.
      guard !isBehind else { return true }
      writes = false
      if saved == nil { files = nil }
      return false
    }
    // An end that was heard meanwhile keeps the last words there were.
    guard writes || saved != nil else { return false }
    let next = found["files"].items.map { DocsDraftFile(path: $0["path"].text, text: $0["text"].text) }
    DocsDesignChats.began(page: pageID)
    if next != files { files = next }
    return writes
  }
}
