import NessieUI
import SwiftUI

/// The notes in the document that is being read, for the lines that show them and take new ones.
struct DocsNotesContext {
  /// What is marked in each line, by where the line stands.
  var marks: [[Int]: [NessieTextMark]] = [:]
  let open: (String) -> Void
  /// Adds a note to words of a line. Nil for a person who may only read.
  let add: (([Int], NSRange) -> Void)?
}

private struct DocsNotesKey: EnvironmentKey {
  static let defaultValue: DocsNotesContext? = nil
}

extension EnvironmentValues {
  /// Set only around the body of a document that has notes.
  var docsNotes: DocsNotesContext? {
    get { self[DocsNotesKey.self] }
    set { self[DocsNotesKey.self] = newValue }
  }
}

extension DocsAnchor {
  /// Nil for a note that hangs on no words.
  init?(_ value: ChatValue) {
    guard !value["quote"].text.isEmpty else { return nil }
    self.init(
      quote: value["quote"].text, prefix: value["prefix"].text, suffix: value["suffix"].text,
      startOffset: value["startOffset"].count)
  }

  var wire: [String: Any] {
    ["quote": quote, "prefix": prefix, "suffix": suffix, "startOffset": startOffset]
  }
}

extension DocsPassages {
  /// The marks of the notes whose words are still in the text. The others are found under Comments.
  func marks(_ notes: [ChatValue]) -> [[Int]: [NessieTextMark]] {
    var marks: [[Int]: [NessieTextMark]] = [:]
    for note in notes {
      guard let anchor = DocsAnchor(note["anchor"]), let place = find(anchor) else { continue }
      let isResolved = note["state"].text == "resolved"
      let label = docsText("notes.view") + (isResolved ? " · " + docsText("comments.resolved") : "")
      for (path, range) in shown(place) {
        marks[path, default: []].append(NessieTextMark(id: note.id, range: range, label: label, isQuiet: isResolved))
      }
    }
    return marks
  }
}

/// The body of a document with the notes made on its passages, as the web's `PageNotesLayer` draws them: noted words
/// are marked and open their note, and whoever may write adds a note to the words they select.
struct DocsNotesReader: View {
  let api: ChatAPI
  let page: DocsPage
  let blocks: [DocsBlock]
  let writable: Bool
  /// Counts up whenever the document was read again. The notes are then read again too.
  let revision: Int
  let open: (DocsDestination) -> Void

  @State private var notes: [ChatValue] = []
  @State private var marks: [[Int]: [NessieTextMark]] = [:]
  @State private var adding: DocsAnchor?
  @State private var opened: String?

  var body: some View {
    DocsBlocksView(blocks: blocks, api: api, open: open)
      .environment(\.docsNotes, DocsNotesContext(marks: marks, open: { opened = $0 }, add: writable ? add : nil))
      .task(id: revision) { await load() }
      .onChange(of: blocks) { _, now in marks = DocsPassages(now).marks(notes) }
      .modifier(DocsNoteWriter(api: api, page: page, anchor: $adding) { Task { await load() } })
      .nessieSheet(docsText("comments.note"), isPresented: reading, size: .large) {
        if let opened {
          DocsCommentsSheet(api: api, page: page, writable: writable, thread: opened) { Task { await load() } }
        }
      }
  }

  private var reading: Binding<Bool> { Binding(get: { opened != nil }, set: { if !$0 { opened = nil } }) }

  private func add(_ path: [Int], _ range: NSRange) {
    adding = DocsPassages(blocks).anchor(at: path, range)
  }

  @MainActor private func load() async {
    do {
      let found = try await DocsAPI.notes(api, pageID: page.id)
      guard !Task.isCancelled, api.isActive else { return }
      notes = found
      marks = DocsPassages(blocks).marks(found)
    } catch {
      // The document reads as well without its marks, and Comments says why the notes are missing.
      NSLog("Docs: notes could not be read: %@", error.localizedDescription)
    }
  }
}

/// The sheet a new note is written in, under the words it is about.
private struct DocsNoteWriter: ViewModifier {
  let api: ChatAPI
  let page: DocsPage
  @Binding var anchor: DocsAnchor?
  let added: () -> Void

  @State private var text = ""
  @State private var busy = false
  @State private var failed = false

  private var note: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

  func body(content: Content) -> some View {
    content
      .onChange(of: anchor) { _, _ in
        text = ""
        failed = false
      }
      .nessieSheet(
        docsText("notes.add"), isPresented: Binding(get: { anchor != nil }, set: { if !$0 { anchor = nil } }),
        size: .medium,
        confirm: NessieSheetAction(docsText("notes.add"), disabled: note.isEmpty || busy, isLoading: busy) {
          Task { await add() }
        }
      ) {
        VStack(alignment: .leading, spacing: NessieSpace.s12) {
          if failed { NessieNotice(docsText("error.actionFailed"), tone: .warning) }
          if let anchor { NessieInset { Text("“" + anchor.quote + "”").nessieText(.body, .inkMuted) } }
          NessieTextArea(docsText("notes.write"), text: $text)
        }
        .nessiePageMargin()
      }
  }

  @MainActor private func add() async {
    guard let anchor, !busy, !note.isEmpty else { return }
    busy = true
    defer { busy = false }
    do {
      try await DocsAPI.addNote(
        api, pageID: page.id, anchor: anchor, versionID: DocsVersion.shown(of: page)?.id, body: note)
      self.anchor = nil
      added()
    } catch {
      // What was typed stays, so it can be sent again.
      failed = true
    }
  }
}
