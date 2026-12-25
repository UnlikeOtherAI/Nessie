import Foundation

/// One saved state of a file. Version numbers order what was published, draft revisions order edits.
struct DocsFileRevision: Equatable {
  let id: String
  /// 0 where the server named none.
  let number: Int
  let draft: Int

  var key: String { "\(id):\(draft)" }

  func isOlder(than other: DocsFileRevision) -> Bool {
    if id != other.id {
      guard number > 0, other.number > 0 else { return false }
      if number != other.number { return number < other.number }
    }
    return draft < other.draft
  }
}

/// The words of an HTML file while somebody edits them, by the web's rules (`html-session.ts`, `html-merge.ts`,
/// `useHtmlAutosave.ts`): a version that arrives is taken at once and unsaved words go on top of it. Where both
/// changed the same stretch the person's words are held, and saving waits until they have looked at the newer ones.
/// The same rules live in docs/DocsHtmlEdit.kt.
struct DocsHTMLEdit {
  /// One upload: these words over that state. `seal` ends the sitting, `review` names the state a conflict was
  /// settled against.
  struct Upload: Equatable {
    let text: String
    let base: DocsFileRevision
    let seal: Bool
    let review: String?
  }

  /// The newest state this screen knows, and its words.
  private(set) var head: DocsFileRevision
  private(set) var saved: String
  /// The words as they are on screen.
  private(set) var draft: String
  /// The person's words that met somebody else's in one place.
  private(set) var held: String?
  /// What they had written over the newer words when yet another version arrived.
  private(set) var heldAgain: String?
  private var reviewed: String?
  /// The open version this sitting wrote, which leaving the file seals.
  private var open: String?
  private var passed: Set<String> = []

  init(_ revision: DocsFileRevision, _ text: String) {
    head = revision
    saved = text
    draft = text
  }

  /// Whether the words of this state are worth reading: a list may still name one that was passed.
  func wants(_ revision: DocsFileRevision) -> Bool {
    revision.key != head.key && !passed.contains(revision.key) && !revision.isOlder(than: head)
  }

  mutating func arrive(_ revision: DocsFileRevision, _ text: String) {
    guard wants(revision) else { return }
    move(to: revision)
    if held != nil { reviewed = nil }
    guard saved != text else { return }
    let next = draft == saved ? text : Self.merged(base: saved, mine: draft, theirs: text)
    saved = text
    if next == nil {
      if held == nil { held = draft } else { heldAgain = draft }
    }
    draft = next ?? text
  }

  mutating func type(_ text: String) {
    draft = text
    if held != nil { reviewed = head.key }
  }

  /// Words this device kept from an earlier sitting. `moved` when the file has changed since they were written.
  mutating func restore(_ words: String, moved: Bool) {
    guard words != draft, held == nil else { return }
    if moved { held = words } else { draft = words }
  }

  /// There are words to save, and nothing stands in their way.
  var isWaiting: Bool { held == nil && draft != saved }

  /// The state a person has looked at since their words were held, once they have.
  var review: String? { held != nil && reviewed == head.key ? reviewed : nil }

  /// Words the server does not have.
  var unsaved: String? { held ?? (draft == saved ? nil : draft) }

  /// What to send now, if anything. A review that ends on the newer words settles the conflict without a save.
  mutating func upload(seal: Bool = false, review: String? = nil) -> Upload? {
    guard review == nil ? held == nil : held != nil && review == head.key else { return nil }
    if draft == saved, !(seal && open == head.key) {
      if review != nil { settle() }
      return nil
    }
    return Upload(text: draft, base: head, seal: seal, review: review)
  }

  mutating func stored(_ upload: Upload, as revision: DocsFileRevision) {
    guard !revision.isOlder(than: head) else { return }
    if let review = upload.review, review == head.key { settle() }
    move(to: revision)
    saved = upload.text
    open = upload.seal ? nil : revision.key
  }

  private mutating func move(to revision: DocsFileRevision) {
    if revision.key != head.key { passed.insert(head.key) }
    head = revision
  }

  private mutating func settle() {
    held = nil
    heldAgain = nil
    reviewed = nil
  }
}

extension DocsHTMLEdit {
  /// Two changes to one text put together, each read as the one stretch it replaced. Nil when they meet: there is no
  /// telling whose words should stand.
  static func merged(base: String, mine: String, theirs: String) -> String? {
    let from = Array(base.utf16)
    guard let own = Stretch(from, Array(mine.utf16)) else { return theirs }
    guard let other = Stretch(from, Array(theirs.utf16)) else { return mine }
    if mine == theirs { return theirs }
    let (first, second) = own.start <= other.start ? (own, other) : (other, own)
    guard first.end < second.start else { return nil }
    var words = from[..<first.start] + first.insert
    words += from[first.end..<second.start] + second.insert
    words += from[second.end...]
    return String(decoding: words, as: UTF16.self)
  }

  /// The one stretch a change replaced, between the longest start and the longest end that stayed.
  private struct Stretch {
    let start: Int
    let end: Int
    let insert: ArraySlice<UInt16>

    init?(_ base: [UInt16], _ next: [UInt16]) {
      guard base != next else { return nil }
      let limit = min(base.count, next.count)
      var head = 0
      while head < limit, base[head] == next[head] { head += 1 }
      var tail = 0
      while tail < limit - head, base[base.count - 1 - tail] == next[next.count - 1 - tail] { tail += 1 }
      start = head
      end = base.count - tail
      insert = next[head..<(next.count - tail)]
    }
  }
}
