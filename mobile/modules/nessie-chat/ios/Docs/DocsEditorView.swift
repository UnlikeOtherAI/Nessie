import NessieUI
import SwiftUI

/// A document being written: its title, one row per line, and the state of the save.
struct DocsEditorView: View {
  @ObservedObject var session: DocsEditorSession
  /// What else the host can do with the page, after the editor's own actions.
  var more: [NessieMenuItem] = []
  /// A host that draws its own title gets the quiet editor: a line shows its menu while it is the chosen one.
  var title: AnyView?
  let done: () -> Void

  @Environment(\.scenePhase) private var scenePhase
  @State private var selected: [Int]?
  @State private var kinds: DocsKindChoice?
  /// The words selected in the chosen line, or the caret in it.
  @State private var selection = NSRange(location: 0, length: 0)
  @State private var linking: DocsLinkPlace?
  @State private var inserting: DocsInsertion?
  @State private var details = false
  @State private var naming = false
  @State private var toast: NessieToast?
  @State private var leaving = false

  var body: some View {
    NessieScreen {
      heading.nessiePageMargin()
      if let message = session.message { NessieNotice(message, tone: .warning).nessiePageMargin() }
      if session.markdown != nil {
        source
      } else {
        lines
        NessieLink(docsText("line.addBelow"), icon: .plus) { kinds = DocsKindChoice(path: [], turning: false) }
          .nessiePageMargin()
        NessieLink(docsText("line.addPicture"), icon: .image) { inserting = .picture(selected ?? []) }
          .nessiePageMargin()
      }
    }
    .nessieBottomBar { bar }
    .toolbar {
      NessieBarItems { NessieMoreButton(items: actions + more) }
    }
    .modifier(DocsEditorSheets(
      session: session, selected: $selected, kinds: $kinds, selection: $selection, linking: $linking, details: $details,
      naming: $naming))
    .modifier(DocsInsertSheets(session: session, inserting: $inserting, selection: $selection))
    .nessieToast($toast)
    .onChange(of: scenePhase) { _, phase in
      if phase != .active { session.flush() }
    }
    .onChange(of: session.beaten) { _, closed in if closed { done() } }
    .onDisappear { session.leave() }
  }

  @ViewBuilder private var heading: some View {
    if let title {
      title
    } else {
      NessieFormField(docsText("field.title"), isRequired: true) {
        NessieTextField(
          docsText("field.titlePlaceholder"),
          text: Binding(get: { session.title }, set: { session.rename($0) }))
      }
    }
  }

  /// A Markdown body is edited as its own text, as on the web.
  private var source: some View {
    NessieFormField(docsText("field.markdownSource")) {
      NessieTextArea(
        "", text: Binding(get: { session.markdown ?? "" }, set: { session.write(markdown: $0) }),
        minLines: 16, maxLines: 10_000)
        .typesStraightQuotes()
    }
    .nessiePageMargin()
  }

  private var lines: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      ForEach(session.blocks.docsLines) { line in
        DocsEditorLineView(
          session: session, line: line, isQuiet: title != nil, selected: $selected, kinds: $kinds,
          selection: $selection, linking: $linking, inserting: $inserting)
      }
    }
    .nessiePageMargin()
  }

  private var bar: some View {
    HStack(spacing: NessieSpace.s12) {
      NessieSaveStatus(session.state) { Task { await session.save() } }
      Spacer()
      NessieButton(docsText("action.done"), variant: .primary, isLoading: leaving) { Task { await finish() } }
    }
    .padding(.horizontal, NessieSpace.s16)
    .padding(.vertical, NessieSpace.s8)
  }

  private var actions: [NessieMenuItem] {
    var items = [
      NessieMenuItem(docsText("action.details"), icon: .info) { details = true },
      NessieMenuItem(docsText("action.nameVersion"), icon: .history) { naming = true },
    ]
    if session.page.canPublish {
      items.append(NessieMenuItem(docsText("action.publish"), icon: .rocket) { Task { await publish() } })
    }
    return items
  }

  /// Stays in the editor when the write is refused, so nothing typed is lost.
  @MainActor private func finish() async {
    leaving = true
    defer { leaving = false }
    if await session.save(seal: true) { done() }
  }

  @MainActor private func publish() async {
    if await session.publish() { toast = NessieToast(docsText("toast.published")) }
  }
}
