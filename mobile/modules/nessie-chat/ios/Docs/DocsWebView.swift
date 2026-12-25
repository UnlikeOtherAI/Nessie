import NessieUI
import SwiftUI

/// An HTML file: the page as the phone draws it, and its source to read or to change.
struct DocsWebView: View {
  let api: ChatAPI
  let page: DocsPage
  let version: DocsVersion
  /// Whether this person may change this file here.
  let writable: Bool
  /// Whether the source is shown in place of the page.
  @Binding var code: Bool
  let presence: DocsPresence
  /// What the designer is writing into it.
  @ObservedObject var live: DocsLiveDraft
  /// Whether the designer owes this person an answer about it.
  let waits: Bool
  let navigate: (String) -> Void
  let changed: () -> Void

  @StateObject private var session: DocsWebSession
  @StateObject private var player: DocsWebPlayer
  @State private var width: CGFloat = 0
  @State private var attempt = 0
  @State private var kept: DocsKeptWords?
  @FocusState private var typing: Bool
  @Environment(\.scenePhase) private var phase
  @Environment(\.dynamicTypeSize) private var letters

  init(
    api: ChatAPI, page: DocsPage, version: DocsVersion, writable: Bool, code: Binding<Bool>,
    presence: DocsPresence, live: DocsLiveDraft, waits: Bool, navigate: @escaping (String) -> Void,
    changed: @escaping () -> Void
  ) {
    self.api = api
    self.page = page
    self.version = version
    self.writable = writable
    _code = code
    self.presence = presence
    self.live = live
    self.waits = waits
    self.navigate = navigate
    self.changed = changed
    _session = StateObject(wrappedValue: DocsWebSession(api: api))
    _player = StateObject(wrappedValue: DocsWebPlayer(api: api))
  }

  private var editable: Bool { writable && session.isPlain }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      if let edit = session.edit {
        NessieSegmentedControl(docsText("view.label"), selection: $code, options: [
          NessieOption(false, docsText("view.preview")), NessieOption(true, docsText("view.code"))
        ])
        .nessiePageMargin()
        if hasStanding(edit) { standing(edit) }
        if code { source(edit) } else { preview }
      } else if session.failed {
        NessieErrorState(docsText("web.loadError"), retry: { attempt += 1 })
      } else {
        NessieSkeleton(.detail)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .background {
      GeometryReader { proxy in
        Color.clear.onChange(of: proxy.size.width, initial: true) { _, next in width = next }
      }
    }
    .task(id: DocsWebReading(version: version.file.key, writable: writable, attempt: attempt)) {
      await session.read(page, version, writable: writable, changed: changed)
      live.shown(version.file.key)
    }
    .onChange(of: request, initial: true) { _, next in
      if let next { player.draw(next, page: page) }
    }
    .onChange(of: code) { _, shown in
      if shown { player.rest() } else { stopTyping() }
    }
    .onChange(of: typing) { _, now in
      presence.became(editing: now && editable)
      if !now { session.flush() }
    }
    .onChange(of: phase) { _, next in if next != .active { session.flush() } }
    .onDisappear { session.leave() }
    .nessieSheet(
      docsText("held.title"), isPresented: Binding(get: { kept != nil }, set: { if !$0 { kept = nil } }), size: .large
    ) {
      if let kept { DocsBlocksView(blocks: [.code(language: "", text: kept.text)]).nessiePageMargin() }
    }
  }

  private func stopTyping() {
    typing = false
    session.flush()
  }

  // MARK: How the words stand

  /// The page follows its two views at once when there is nothing to say about the words.
  private func hasStanding(_ edit: DocsHTMLEdit) -> Bool {
    session.restored != nil || session.notKept || edit.held != nil || session.state != .idle
  }

  @ViewBuilder private func standing(_ edit: DocsHTMLEdit) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      if let line = session.restored { NessieNotice(line, tone: edit.held == nil ? .info : .warning) }
      if session.notKept { NessieNotice(docsText("held.notKept"), tone: .danger) }
      if edit.held != nil {
        NessieNotice(docsText("web.conflict"), tone: .warning) {
          // What stands is settled in the text, so the way to save it is there.
          if code, edit.review != nil {
            NessieButton(docsText("action.retry"), variant: .primary) { session.resolve() }
          }
        }
      } else if session.state != .idle {
        NessieSaveStatus(session.state) { session.retry() }
      }
    }
    .nessiePageMargin()
    if edit.held != nil {
      NessieSection {
        ForEach([edit.held, edit.heldAgain].compactMap { $0 }, id: \.self) { words in
          NessieListRow(docsText("held.title"), leading: .icon(.fileText), accessory: .chevron) {
            kept = DocsKeptWords(text: words)
          }
        }
      }
    }
  }

  // MARK: The two views

  @ViewBuilder private func source(_ edit: DocsHTMLEdit) -> some View {
    if editable {
      NessieFormField(docsText("web.source")) {
        NessieTextArea(
          "", text: Binding(get: { edit.draft }, set: { session.type($0) }), minLines: 16, maxLines: 10_000
        )
        .focused($typing)
        // Code is typed as it is meant: no corrected words and no capital a tag did not ask for.
        .autocorrectionDisabled()
        .textInputAutocapitalization(.never)
        .typesStraightQuotes()
      }
      .nessiePageMargin()
    } else {
      DocsSourceView(api: api, page: page, version: version, drawn: true)
    }
  }

  @ViewBuilder private var preview: some View {
    if player.isBlank, !player.failed {
      blank
    } else if let document = player.document {
      NessieDrawnPage(document, pictures: player.pictures, label: page.title, reach: player.reach) { name in
        Task { if let id = await player.act(name) { navigate(DocsLinks.address(id)) } }
      }
      if !player.isWhole { NessieNotice(docsText("web.partly"), tone: .info).nessiePageMargin() }
    } else if player.failed {
      NessieErrorState(docsText("web.loadError"), retry: { attempt += 1 })
    } else {
      NessieSkeleton(.detail)
    }
  }

  /// The designer has the page to write, or nobody has asked for anything yet.
  @ViewBuilder private var blank: some View {
    if live.files != nil || waits {
      let missed = DocsDesignChats.missedPhotos(page: page.id)
      NessieEmptyState(
        docsText("design.working"), message: docsText(missed ? "design.photosMissed" : "design.workingHint"),
        icon: .sparkles)
    } else {
      NessieEmptyState(
        docsText("design.blank"), message: editable ? docsText("design.blankHint") : nil, icon: .document)
    }
  }

  /// Nothing is drawn behind the source: it is drawn from the newest words when it is looked at.
  private var request: DocsWebRequest? {
    let draft = live.files?.first?.text
    guard !code, width > 0, let source = draft ?? session.edit?.draft else { return nil }
    let window = UIApplication.shared.connectedScenes.lazy.compactMap { ($0 as? UIWindowScene)?.windows.first }.first
    return DocsWebRequest(
      source: source, width: width, height: window?.bounds.height ?? 800,
      scale: UIFontMetrics.default.scaledValue(for: 16, compatibleWith: letters.traits) / 16, attempt: attempt,
      isDraft: draft != nil)
  }
}

private struct DocsWebReading: Equatable {
  let version: String
  let writable: Bool
  let attempt: Int
}

/// Words that could not be saved, to be read and copied.
private struct DocsKeptWords { let text: String }
