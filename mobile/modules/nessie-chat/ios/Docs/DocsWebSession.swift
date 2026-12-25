import NessieUI
import SwiftUI

/// The saving half of an open HTML file: what is typed saves itself after a pause, every upload names the version its
/// words were written over, and what the server has not confirmed is held on the device.
@MainActor final class DocsWebSession: ObservableObject {
  /// Each save uploads the whole file.
  private static let rest = Duration.seconds(1)

  @Published private(set) var edit: DocsHTMLEdit?
  @Published private(set) var state = NessieSaveState.idle
  @Published private(set) var failed = false
  /// Says which words are newer, when some were still held on this device.
  @Published private(set) var restored: String?
  @Published private(set) var notKept = false
  /// False for a file that is not UTF-8: saving its words would change the rest of it.
  @Published private(set) var isPlain = true

  private struct Wish {
    var seal = false
    var review: String?
  }

  private let api: ChatAPI
  private var page: DocsPage?
  private var changed: () -> Void = {}
  private var looked = false
  private var wish: Wish?
  /// What a refused save was to do.
  private var lost: Wish?
  private var writing = false
  private var timer: Task<Void, Never>?
  private var holding: Task<Void, Never>?

  init(api: ChatAPI) { self.api = api }

  /// Reads a version unless this screen is past it. `changed` asks for the newest version of the page.
  func read(_ page: DocsPage, _ version: DocsVersion, writable: Bool, changed: @escaping () -> Void) async {
    self.page = page
    self.changed = changed
    if edit?.wants(version.file) ?? true {
      do {
        let bytes = try await DocsAPI.bytes(api, page: page, version: version)
        guard !Task.isCancelled else { return }
        take(bytes, version.file)
      } catch {
        guard !Task.isCancelled, api.isActive else { return }
        failed = edit == nil
        return
      }
    }
    if writable, isPlain { lookForHeld(over: version) }
    if writable, edit?.isWaiting == true { rest() }
  }

  private func take(_ bytes: Data, _ revision: DocsFileRevision) {
    let text = String(bytes: bytes, encoding: .utf8)
    isPlain = text != nil
    // An old file that says nothing else is in the letters browsers take it for.
    let words = text ?? String(bytes: bytes, encoding: .windowsCP1252)
      ?? String(bytes: bytes, encoding: .isoLatin1) ?? ""
    if edit == nil { edit = DocsHTMLEdit(revision, words) } else { edit?.arrive(revision, words) }
    failed = false
  }

  private var drafts: DocsDraftStore? { page.map { DocsDraftStore(api: api, pageID: $0.id) } }

  /// Words that an earlier sitting could not save.
  private func lookForHeld(over version: DocsVersion) {
    guard !looked, let page else { return }
    looked = true
    do {
      guard let draft = try drafts?.read(), let words = draft.body, words != edit?.draft else { return }
      let later = chatDate(page.updatedAt).map { $0 > draft.writtenAt } ?? false
      let moved = later || draft.revision != version.draftRevision
      edit?.restore(words, moved: moved)
      restored = draft.standing(moved: moved, theirs: page.updatedAt)
    } catch {
      NSLog("Docs: a held edit was not read: %@", error.localizedDescription)
    }
  }

  // MARK: Typing

  func type(_ text: String) {
    guard text != edit?.draft else { return }
    edit?.type(text)
    holding?.cancel()
    holding = Task { [weak self] in
      do { try await Task.sleep(for: .milliseconds(300)) } catch { return }
      self?.hold()
    }
    if edit?.isWaiting == true { rest() } else { timer?.cancel() }
  }

  private func rest() {
    timer?.cancel()
    timer = Task { [weak self] in
      do { try await Task.sleep(for: Self.rest) } catch { return }
      self?.save(Wish())
    }
  }

  /// Keeps what the server has not confirmed on the device. Nothing left unconfirmed removes the copy.
  private func hold() {
    holding?.cancel()
    // Words that were not looked for yet must not be cleared.
    guard let edit, let drafts, looked else { return }
    do {
      if let words = edit.unsaved {
        try drafts.write(DocsDraft(revision: edit.head.draft, writtenAt: Date(), body: words))
      } else {
        try drafts.clear()
        restored = nil
      }
      notKept = false
    } catch {
      notKept = edit.unsaved != nil
    }
  }

  /// Leaving the text or the app: what was typed is saved now.
  func flush() {
    guard edit?.isWaiting == true else { return }
    hold()
    save(Wish())
  }

  /// Leaving the file closes the sitting, so that the next one starts a version of its own.
  func leave() {
    guard looked else { return }
    if edit?.unsaved != nil { hold() }
    save(Wish(seal: true))
  }

  func retry() {
    let last = lost ?? Wish()
    lost = nil
    save(last)
  }

  /// The person has looked at the newer words and settled what stands.
  func resolve() {
    guard let review = edit?.review else { return }
    save(Wish(review: review))
  }

  // MARK: Saving

  /// One request at a time: what is asked for meanwhile goes into the next.
  private func save(_ next: Wish) {
    timer?.cancel()
    wish = Wish(seal: next.seal || wish?.seal == true, review: next.review ?? wish?.review)
    guard !writing else { return }
    writing = true
    Task {
      while let next = wish {
        wish = nil
        await send(next)
      }
      writing = false
    }
  }

  private func send(_ next: Wish) async {
    guard let page, let upload = edit?.upload(seal: next.seal, review: next.review) else {
      hold()
      return
    }
    let before = state
    state = .saving
    do {
      let file = try DocsPickedFile(text: upload.text, name: page.title)
      defer { file.discard() }
      let saved = try await DocsAPI.uploadVersion(api, page: page, file: file, over: upload.base, seal: upload.seal)
      if let saved { edit?.stored(upload, as: saved.file) }
      lost = nil
      hold()
      showSaved()
      changed()
    } catch let failure as ChatFailure where failure.code == "KNOWLEDGE_FILE_VERSION_CONFLICT" {
      // Nothing is lost: these words go on top of the newer version as soon as it is read.
      hold()
      state = before == .saving ? .idle : before
      changed()
    } catch {
      lost = Wish(seal: next.seal || wish?.seal == true, review: next.review ?? wish?.review)
      wish = nil
      hold()
      state = .failed
    }
  }

  /// "Saved" stands for a moment and leaves by itself.
  private func showSaved() {
    state = .saved
    Task { [weak self] in
      try? await Task.sleep(for: .seconds(2))
      if self?.state == .saved { self?.state = .idle }
    }
  }
}
