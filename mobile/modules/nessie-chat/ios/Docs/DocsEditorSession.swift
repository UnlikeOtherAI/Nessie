import NessieUI
import SwiftUI

private enum DocsDraftField { case title, labels, summary, body }

/// The saving half of an open document, as the web's `usePageAutosave`: changes save themselves after a pause,
/// every write is fenced on the revision last read. What the server has not confirmed is held on the device, so a
/// failed or beaten write, a closed editor or a killed app loses nothing.
/// The server folds a sitting's writes into one version and mints it when the person seals it or leaves.
@MainActor final class DocsEditorSession: ObservableObject {
  private static let bodyRest = Duration.seconds(2)
  private static let fieldRest = Duration.milliseconds(800)

  @Published private(set) var page: DocsPage
  @Published private(set) var blocks: [DocsBlock]
  /// Set for a Markdown body, which is edited as text. The blocks are then not written.
  @Published private(set) var markdown: String?
  @Published private(set) var title: String
  @Published private(set) var labels: String
  @Published private(set) var summary: String
  @Published private(set) var state = NessieSaveState.idle
  @Published private(set) var message: String?
  /// Set when somebody else's write beat this one: the words are held, and the reader offers them back.
  @Published private(set) var beaten = false

  let api: ChatAPI
  private var dirty: Set<DocsDraftField> = []
  private var sending: Set<DocsDraftField> = []
  private let drafts: DocsDraftStore
  private var changedAt = Date()
  private var holding: Task<Void, Never>?
  /// Something was written since the last sealing save, so leaving has a version to mint.
  private var unsealed = false
  private var timer: Task<Void, Never>?
  private var writing: Task<Bool, Never>?

  init(api: ChatAPI, page: DocsPage, content: DocsContent, restoring draft: DocsDraft? = nil) {
    self.api = api
    self.page = page
    blocks = content.blocks.isEmpty ? [.paragraph([])] : content.blocks
    markdown = content.markdown
    title = page.title
    labels = page.labels.joined(separator: ", ")
    summary = page.summary
    drafts = DocsDraftStore(api: api, pageID: page.id)
    if let draft { restore(draft) }
  }

  private func restore(_ draft: DocsDraft) {
    if let value = draft.title { title = value; dirty.insert(.title) }
    if let value = draft.labels { labels = value; dirty.insert(.labels) }
    if let value = draft.summary { summary = value; dirty.insert(.summary) }
    if let value = draft.body {
      if DocsContent.heldAsSource(value, over: markdown) {
        markdown = value
      } else {
        let read = DocsHTMLReader.read(value).blocks
        blocks = read.isEmpty ? [.paragraph([])] : read
      }
      dirty.insert(.body)
    }
    changed(after: Self.bodyRest)
  }

  /// Changes not yet on the server.
  var unsaved: Bool { !dirty.isEmpty || writing != nil }

  @discardableResult
  func edit<Result>(_ change: (inout [DocsBlock]) -> Result) -> Result {
    var next = blocks
    let result = change(&next)
    if next != blocks {
      blocks = next
      dirty.insert(.body)
      changed(after: Self.bodyRest)
    }
    return result
  }

  func write(markdown value: String) {
    guard value != markdown else { return }
    markdown = value
    dirty.insert(.body)
    changed(after: Self.bodyRest)
  }

  func rename(_ value: String) {
    guard value != title else { return }
    title = value
    dirty.insert(.title)
    changed(after: Self.fieldRest)
  }

  func relabel(_ value: String) {
    guard value != labels else { return }
    labels = value
    dirty.insert(.labels)
    changed(after: Self.fieldRest)
  }

  func summarise(_ value: String) {
    guard value != summary else { return }
    summary = value
    dirty.insert(.summary)
    changed(after: Self.fieldRest)
  }

  private var name: String { title.trimmingCharacters(in: .whitespacesAndNewlines) }

  private func changed(after rest: Duration) {
    timer?.cancel()
    changedAt = Date()
    holding?.cancel()
    holding = Task { [weak self] in
      do { try await Task.sleep(for: .milliseconds(300)) } catch { return }
      self?.hold()
    }
    guard !name.isEmpty else {
      message = docsText("message.titleRequired")
      return
    }
    message = nil
    timer = Task { [weak self] in
      do { try await Task.sleep(for: rest) } catch { return }
      await self?.save()
    }
  }

  /// Writes what the server has not confirmed to the device. Nothing left unconfirmed removes the copy.
  @discardableResult
  private func hold() -> Bool {
    holding?.cancel()
    let unconfirmed = dirty.union(sending)
    do {
      guard !unconfirmed.isEmpty else {
        try drafts.clear()
        return true
      }
      try drafts.write(DocsDraft(
        revision: page.revision, writtenAt: changedAt,
        title: unconfirmed.contains(.title) ? title : nil, labels: unconfirmed.contains(.labels) ? labels : nil,
        summary: unconfirmed.contains(.summary) ? summary : nil,
        body: unconfirmed.contains(.body) ? DocsContent.stored(markdown, blocks) : nil))
      return true
    } catch {
      message = docsText("held.notKept")
      return false
    }
  }

  /// The app is leaving the front: the words reach the device first, then the server.
  func flush() {
    if !dirty.isEmpty { hold() }
    Task { await save() }
  }

  /// Sends what has changed, one request at a time. `seal` closes the open version. False when nothing was stored.
  @discardableResult
  func save(seal: Bool = false, comment: String? = nil) async -> Bool {
    if !dirty.isEmpty { hold() }
    while let running = writing { _ = await running.value }
    guard !beaten else { return false }
    guard !dirty.isEmpty || (seal && unsealed) || comment != nil else { return true }
    guard !name.isEmpty else {
      message = docsText("message.titleRequired")
      return false
    }
    let task = Task { () -> Bool in
      defer { writing = nil }
      return await write(seal: seal, comment: comment)
    }
    writing = task
    return await task.value
  }

  private func write(seal: Bool, comment: String?) async -> Bool {
    sending = dirty
    dirty = []
    var body: [String: Any] = [
      "title": name, "version": seal || comment != nil,
      "labels": DocsDraft.names(labels),
    ]
    if sending.contains(.body) { body["body"] = DocsContent.stored(markdown, blocks) }
    if sending.contains(.summary) { body["summary"] = summary }
    if let comment { body["changeComment"] = comment }
    state = .saving
    do {
      let path = "/api/v1/knowledge/pages/" + ClientsLink.segment(page.id)
      let answer = try await api.docsFenced(path, "PATCH", body, revision: page.revision)
      guard let saved = DocsPage(answer) else { throw ChatFailure(message: docsText("message.saveError")) }
      page = saved
      sending = []
      unsealed = !(seal || comment != nil) || !dirty.isEmpty
      state = .saved
      hold()
      return true
    } catch let failure as ChatFailure where failure.code == "KNOWLEDGE_PAGE_REVISION_CONFLICT" {
      keepUnsent()
      // The reader offers the words beside what beat them. Without a copy on the device they stay here.
      if hold() {
        timer?.cancel()
        beaten = true
      }
      state = .failed
      return false
    } catch {
      keepUnsent()
      let reason = (error as? ChatFailure)?.message ?? docsText("message.saveError")
      if hold() { message = reason + " " + docsText("held.kept") }
      state = .failed
      return false
    }
  }

  private func keepUnsent() {
    dirty.formUnion(sending)
    sending = []
  }

  /// Seals this sitting, then publishes exactly the version that leaves.
  func publish() async -> Bool {
    timer?.cancel()
    guard await save(seal: true) else { return false }
    do {
      page = try await DocsAPI.publish(api, page: page)
      return true
    } catch {
      message = (error as? ChatFailure)?.message ?? docsText("error.actionFailed")
      return false
    }
  }

  /// Leaving the editor mints what this sitting wrote.
  func leave() {
    timer?.cancel()
    guard !beaten else { return }
    if !dirty.isEmpty { hold() }
    Task { await save(seal: true) }
  }
}
