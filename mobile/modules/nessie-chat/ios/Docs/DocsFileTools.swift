import NessieUI
import SwiftUI

/// The names the spreadsheet importer reads, and the ones the web edits as text.
enum DocsFileNames {
  static func ending(_ name: String) -> String {
    name.contains(".") ? (name as NSString).pathExtension.lowercased() : ""
  }

  static func isSpreadsheetSource(_ name: String) -> Bool { ["xlsx", "csv", "tsv"].contains(ending(name)) }

  /// An HTML file is edited beside its drawn page, unless it was made from another source.
  static func isEditableWeb(_ page: DocsPage) -> Bool {
    ["html", "htm"].contains(ending(page.title)) && (Int(page.sizeBytes) ?? 0) <= docsTextFileLimit
      && page.latestVersion != nil && page.value["latestVersion"]["sourceContentHash"].text.isEmpty
  }

  static func isText(_ name: String) -> Bool {
    [
      "txt", "text", "md", "markdown", "mdown", "mkd", "mdx", "csv", "tsv", "json", "jsonc", "json5", "xml",
      "yml", "yaml", "toml", "ini", "cfg", "conf", "config", "properties", "log", "diff", "patch", "srt", "vtt"
    ].contains(ending(name))
  }
}

/// The largest file that is edited in place, as on the web.
private let docsTextFileLimit = 5 * 1024 * 1024

/// What a person who may write can do with a file beyond replacing it: edit its words, or open it as a
/// spreadsheet.
struct DocsFileTools: View {
  let api: ChatAPI
  let page: DocsPage
  let open: (DocsDestination) -> Void
  let changed: () -> Void

  @State private var editing = false
  @State private var converting = false
  @State private var failure: String?
  @State private var imported: DocsSheetImported?

  private var editable: Bool {
    DocsFileNames.isText(page.title) && (Int(page.sizeBytes) ?? 0) <= docsTextFileLimit && page.latestVersion != nil
  }

  var body: some View {
    VStack(spacing: NessieSpace.s8) {
      if let failure { NessieNotice(failure, tone: .warning) }
      if editable {
        NessieButton(docsText("action.edit"), icon: .pencil, fullWidth: true) { editing = true }
      }
      if DocsFileNames.isSpreadsheetSource(page.title) {
        NessieButton(
          docsText("action.openAsSpreadsheet"), icon: .fileSpreadsheet, fullWidth: true, isLoading: converting
        ) { Task { await convert() } }
      }
    }
    .nessiePageMargin()
    .modifier(DocsSheetImportResult(api: api, imported: $imported) { open(.address($0)) })
    .sheet(isPresented: $editing) {
      DocsTextFileEditor(api: api, page: page) { saved in
        editing = false
        if saved { changed() }
      }
      .interactiveDismissDisabled()
    }
  }

  @MainActor private func convert() async {
    guard !converting else { return }
    converting = true
    defer { converting = false }
    do {
      failure = nil
      let path = "/api/v1/knowledge/pages/" + ClientsLink.segment(page.id) + "/convert-to-spreadsheet"
      let made = try await api.get(path, "POST", [:])
      guard api.isActive else { return }
      api.noteMutation()
      imported = DocsSheetImported(made) { DocsLinks.address($0) }
    } catch {
      guard api.isActive else { return }
      failure = (error as? ChatFailure)?.message ?? docsText("error.spreadsheetOpen")
    }
  }
}

/// A text file's words. What is typed is held on the device until it is saved as a new version.
struct DocsTextFileEditor: View {
  let api: ChatAPI
  let page: DocsPage
  /// Closes the editor; true when a new version was saved.
  let done: (Bool) -> Void

  @State private var text = ""
  @State private var stored: String?
  /// Says whether held words are newer or older than what is saved.
  @State private var restored: (line: String, moved: Bool)?
  /// The version the words were read from.
  @State private var base: DocsVersion?
  @State private var saving = false
  @State private var discarding = false
  @State private var failure: String?
  @Environment(\.scenePhase) private var phase

  private var drafts: DocsDraftStore { DocsDraftStore(api: api, pageID: page.id) }
  private var dirty: Bool { stored.map { $0 != text } ?? false }
  private var prose: Bool { ["txt", "text", "md", "markdown"].contains(DocsFileNames.ending(page.title)) }

  var body: some View {
    NessieSheetScaffold(
      page.title,
      confirm: NessieSheetAction(docsText("action.save"), disabled: !dirty || saving, isLoading: saving) {
        Task { await save() }
      },
      onClose: {
        guard !saving else { return }
        if dirty { discarding = true } else { done(false) }
      }
    ) {
      if let failure { NessieNotice(failure, tone: .warning).nessiePageMargin() }
      if let restored {
        NessieNotice(restored.line, tone: restored.moved ? .warning : .info).nessiePageMargin()
      }
      if stored == nil {
        if failure == nil { NessieSpinner() }
      } else {
        NessieFormField(docsText("field.editor")) {
          NessieTextArea("", text: $text, minLines: 16, maxLines: 10_000)
            // Code is typed as it is meant: no corrected words and no capital a tag did not ask for.
            .autocorrectionDisabled(!prose)
            .textInputAutocapitalization(prose ? .sentences : .never)
            .typesStraightQuotes()
        }
        .nessiePageMargin()
      }
    }
    .task { await load() }
    .onChange(of: phase) { _, next in if next != .active { hold() } }
    .nessieConfirm(
      docsText("held.discardTitle"), isPresented: $discarding, message: docsText("held.discardBody"),
      confirmTitle: docsText("held.discard"), cancelTitle: docsText("action.cancel")
    ) {
      forget()
      done(false)
    }
  }

  @MainActor private func load() async {
    guard stored == nil, let version = page.latestVersion else { return }
    do {
      let url = try await DocsAPI.download(api, page: page, version: version)
      defer { DocsFiles.remove(url.deletingLastPathComponent()) }
      let read = try String(contentsOf: url, encoding: .utf8)
      let held = try drafts.read()
      if let held, let body = held.body, body != read {
        let theirs = chatDate(page.updatedAt)
        let moved = held.revision != version.draftRevision || (theirs.map { $0 > held.writtenAt } ?? false)
        restored = (held.standing(moved: moved, theirs: page.updatedAt), moved)
      }
      text = held?.body ?? read
      base = version
      stored = read
    } catch {
      guard api.isActive else { return }
      failure = (error as? ChatFailure)?.message ?? docsText("error.fileLoad")
    }
  }

  /// Keeps the words on the device, so leaving the app never loses them.
  private func hold() {
    guard dirty, let version = base else { return }
    do {
      try drafts.write(DocsDraft(revision: version.draftRevision, writtenAt: Date(), body: text))
    } catch {
      failure = docsText("held.notKept")
    }
  }

  private func forget() {
    do {
      try drafts.clear()
    } catch {
      NSLog("Docs: a held edit stayed: %@", error.localizedDescription)
    }
  }

  @MainActor private func save() async {
    saving = true
    defer { saving = false }
    hold()
    do {
      failure = nil
      let file = try DocsPickedFile(text: text, name: page.title)
      defer { file.discard() }
      try await DocsAPI.uploadVersion(api, page: page, file: file, over: base?.file)
      forget()
      done(true)
    } catch {
      guard api.isActive else { return }
      failure = (error as? ChatFailure)?.message ?? docsText("message.saveError")
    }
  }
}

extension View {
  /// A quote or two dashes typed in the text inside stay as typed. The keyboard would turn them into curly quotes and
  /// a long dash, which break Markdown and HTML; SwiftUI has no setting for it, so the text view itself is told.
  func typesStraightQuotes() -> some View {
    onReceive(NotificationCenter.default.publisher(for: UITextView.textDidBeginEditingNotification)) { note in
      guard let view = note.object as? UITextView else { return }
      view.smartQuotesType = .no
      view.smartDashesType = .no
      view.reloadInputViews()
    }
  }
}
