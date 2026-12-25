import NessieUI
import SwiftUI

@MainActor
struct NewsletterEditor: View {
  @ObservedObject var store: NewsletterStore
  let authorized: Bool
  @State private var document: ChatValue = .null
  @State private var saved: ChatValue = .null
  @State private var revision = 0
  @State private var catalogue: ChatValue = .null
  @State private var history = NewsletterHistory()
  @State private var selection: String?
  @State private var sheet: NewsletterSheet?
  @State private var width: NessieEmailWidth?
  @State private var template = ""
  @State private var confirmingReload = false
  @State private var subject = ""
  @State private var previewText = ""
  @State private var savedSubject = ""
  @State private var savedPreviewText = ""
  @State private var debounce: Task<Void,Never>?
  @State private var writer: Task<Void,Error>?
  @State private var saveProblem: String?
  @State private var conflict = false
  @State private var editorGrant: ClientsGrant?
  @State private var leaving = false
  private var dirty: Bool { document != saved || subject != savedSubject || previewText != savedPreviewText }
  private var locked: Bool { store.item["status"].text != "draft" || store.location.query("preview") == "1" }
  var body: some View {
    Group {
      if locked {
        emailPreview
      } else {
        ThemedList {
          Section {
            Text(newsletterText("builder.save." + saveState)).font(.caption).foregroundStyle(.secondary)
              .accessibilityAddTraits(.updatesFrequently)
            if conflict {
              Text(newsletterText("builder.conflict")).foregroundStyle(.orange)
              Button(newsletterText("builder.reload")) { reload() }
            } else if let saveProblem {
              Text(saveProblem).foregroundStyle(.red)
              Button(newsletterText("builder.retry")) { write(done: false) }
            }
            Button(newsletterText("actions.preview")) { sheet = .preview }
          }
          if document != .null && !conflict {
            if document["content"].items.isEmpty {
              Button(newsletterText("new.startFrom")) { sheet = .start }
            }
            if sizeClass == .regular { NewsletterWidthPicker(width: canvasWidth) { width = $0 } }
            NewsletterCanvas(store: store, document: document, width: canvasWidth, editor: builder.editor)
              .listRowInsets(EdgeInsets())
            NewsletterOutline(blocks: document["content"].items, selection: selection, open: builder.open)
            NewsletterDesigner(store: store, document: Binding(get: { document }, set: { change($0) }),
              subject: $subject, previewText: $previewText)
            TextField(newsletterText("setup.subjectLine"), text: $subject)
            TextField(newsletterText("setup.previewText"), text: $previewText)
            NewsletterStyle(style: document["root"]["props"], catalogue: catalogue) {
              change(document.changing("root", to: document["root"].changing("props", to: $0)), source: "root")
            }
            if store.records["settings"]?["picturesFolder"] == .null {
              Button(newsletterText("settings.pictures.choose")) { store.open("/comms/newsletter?tab=settings") }
            }
          }
          Button(newsletterText("native.save")) { write(done: false) }.disabled(!dirty || conflict)
          Button(newsletterText("builder.done")) { write(done: true) }
          DisclosureGroup(newsletterText("builder.saveTemplate")) {
            TextField(newsletterText("template.name"), text: $template)
            Button(newsletterText("template.save")) {
              store.perform {
                try await store.api.get(newsletterAPI + "/templates", "POST", ["name":template, "content":document.newsletterJSON])
                template = ""
                store.notice = newsletterText("settings.saved")
              }
            }.disabled(template.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || template.count > 120)
          }
          Button(newsletterText("builder.reload")) { confirmingReload = true }.disabled(writer != nil)
        }
        .nessieBottomBar {
          NewsletterBuilderBar(builder: builder, history: history, undo: undo, redo: redo).disabled(conflict)
        }
        .nessieAppearance(palette)
      }
    }
    .onChange(of: authorized, initial: true) { _, ready in
      guard ready else { debounce?.cancel(); return }
      let grant = ClientsGrant(store.api)
      if editorGrant != grant && !dirty && writer == nil { load() }
      editorGrant = grant
      if saveProblem == nil { scheduleSave() }
    }
    .onChange(of: locked) { _, _ in scheduleSave() }
    .onChange(of: document) { _, next in
      // Undone, or taken away by the designer: nothing is left to edit.
      if let id = selection, NewsletterTree.find(id, in: next["content"].items) == nil { selection = nil }
      edited()
    }
    .onChange(of: subject) { _, _ in edited() }
    .onChange(of: previewText) { _, _ in edited() }
    .sheet(item: $sheet) { shown in
      sheetContent(shown).opacity(authorized ? 1 : 0).disabled(!authorized).accessibilityHidden(!authorized)
    }
    .navigationBarBackButtonHidden(authorized && dirty && !locked)
    .toolbar {
      if authorized && dirty && !locked {
        ToolbarItem(placement: .topBarLeading) { Button(newsletterText("builder.back")) { leaving = true } }
      }
    }
    .confirmationDialog(newsletterText("native.unsaved"), isPresented: $leaving, titleVisibility: .visible) {
      if !conflict { Button(newsletterText("native.save")) { write(done: true) } }
      Button(newsletterText("native.discard"), role: .destructive) {
        debounce?.cancel()
        store.openItem(store.item.id)
      }.disabled(writer != nil)
    }
    .confirmationDialog(newsletterText("builder.reload"), isPresented: $confirmingReload, titleVisibility: .visible) {
      Button(newsletterText("builder.reload"), role: .destructive) { reload() }
    }
  }
  @Environment(\.horizontalSizeClass) private var sizeClass
  @EnvironmentObject private var palette: ChatPalette
  /// A phone edits at a phone's width: that is what its owner's readers see too.
  private var canvasWidth: NessieEmailWidth { sizeClass == .regular ? width ?? .wide : .phone }
  private var builder: NewsletterBuilder {
    NewsletterBuilder(content: document["content"].items, selection: $selection, sheet: $sheet) { next, source in
      change(document.changing("content", to: .array(next)), source: source)
    }
  }
  private var emailPreview: some View {
    let draft = store.item["status"].text == "draft"
    return NewsletterPreview(
      store: store, document: draft && document != .null ? document : store.item["content"],
      subject: draft ? subject : store.item["subject"].text,
      introduction: draft ? previewText : store.item["previewText"].text, sent: store.item["sendContext"])
  }
  @ViewBuilder private func sheetContent(_ shown: NewsletterSheet) -> some View {
    switch shown {
    case .preview:
      NavigationStack {
        emailPreview.navigationTitle(newsletterText("preview.title"))
          .toolbar { Button(newsletterText("builder.done")) { sheet = nil } }
      }
    case .start:
      NewsletterExistingStart(store: store) { content, meta in
        change(content)
        if subject.isEmpty { subject = meta["subject"] ?? "" }
        if previewText.isEmpty { previewText = meta["previewText"] ?? "" }
        sheet = nil
      }
    case .settings:
      NewsletterBlockSettings(builder: builder, catalogue: catalogue, assets: pictureChoices,
        accent: document["root"]["props"]["accentColor"].text)
    case .add(let place):
      NewsletterBlockPicker(kinds: kinds(at: place)) { add($0, at: place) }
    }
  }
  private func kinds(at place: NewsletterPlace) -> [String] {
    guard case .object(let types) = catalogue["settings"] else { return [] }
    return NewsletterTree.kinds(Array(types.keys), at: place.slot, in: document["content"].items)
  }
  private func add(_ type: String, at place: NewsletterPlace) {
    do { builder.add(try ClientsOfflineRenderer.value("newNewsletterBlock", [type, newsletterWords()]), at: place) }
    catch { store.error = newsletterRefusal(error, newsletterText("native.failed")) }
  }
  private func undo() { if let before = history.undo(from: document) { document = before } }
  private func redo() { if let after = history.redo(from: document) { document = after } }

  private func load() {
    document = store.item["content"]
    saved = document
    subject = store.item["subject"].text
    previewText = store.item["previewText"].text
    savedSubject = subject
    savedPreviewText = previewText
    saveProblem = nil
    conflict = false
    revision = store.item["contentRevision"].count
    history = NewsletterHistory()
    selection = nil
    do { catalogue = try ClientsOfflineRenderer.value("catalogue") }
    catch { store.error = newsletterRefusal(error, newsletterText("native.failed")) }
  }
  private func change(_ next: ChatValue, source: String? = nil) {
    guard document != next else { return }
    history.record(document, source: source)
    document = next
  }
  private var pictureChoices: NewsletterPictureChoices {
    NewsletterPictureChoices(
      api: store.api, folder: store.records["settings"]?["picturesFolder"] ?? .null,
      pictures: store.records["pictures"]?.items ?? [], loaded: store.records["pictures"] != nil,
      refresh: { await store.refresh() })
  }
  private var saveState: String {
    if conflict { return "conflict" }
    if saveProblem != nil { return "failed" }
    return dirty || writer != nil ? "pending" : "saved"
  }
  private func reload() {
    debounce?.cancel()
    store.perform {
      if let writer { _ = try? await writer.value }
      await store.refresh()
      if store.error == nil { load() }
    }
  }
  /// A failed write is tried again on the next change, as on the web; a conflict is not.
  private func edited() {
    if !conflict { saveProblem = nil }
    scheduleSave()
  }
  private func write(done: Bool) {
    debounce?.cancel()
    // Somebody else's email stands: leaving writes nothing over it.
    if conflict {
      if done { store.openItem(store.item.id) }
      return
    }
    store.perform {
      try await flush()
      if done { store.openItem(store.item.id) } else { store.notice = newsletterText("settings.saved") }
    }
  }
  private func scheduleSave() {
    debounce?.cancel()
    guard authorized, store.ready, !locked, !conflict, dirty, saveProblem == nil else { return }
    debounce = Task { @MainActor in
      do { try await Task.sleep(for:.milliseconds(800)) } catch { return }
      try? await flush()
    }
  }
  /// Once a write is dispatched, finish it and advance its base revision before
  /// starting another. Cancelling an in-flight HTTP write could lose its receipt.
  private func flush() async throws {
    if let writer { return try await writer.value }
    guard store.ready && !locked else { throw CancellationError() }
    let grant = ClientsGrant(store.api)
    let task = Task { @MainActor in
      defer { writer = nil }
      do {
        while dirty {
          guard store.ready, ClientsGrant(store.api) == grant, !locked else { throw CancellationError() }
          let snapshot = document
          let title = subject
          let intro = previewText
          if saved != snapshot {
            let response = try await store.api.get(store.base + "/content","PUT",
              ["baseRevision":revision,"content":snapshot.newsletterJSON])
            revision = response["contentRevision"].count
            saved = snapshot
          }
          var patch: [String:Any] = [:]
          if title != savedSubject { patch["subject"] = title }
          if intro != savedPreviewText { patch["previewText"] = intro }
          if !patch.isEmpty {
            guard store.ready, ClientsGrant(store.api) == grant else { throw CancellationError() }
            let row = try await store.api.get(store.base,"PATCH",patch)
            savedSubject = row["subject"].text
            savedPreviewText = row["previewText"].text
            if subject == title { subject = savedSubject }
            if previewText == intro { previewText = savedPreviewText }
          }
        }
        saveProblem = nil
      } catch {
        if ClientsGrant(store.api) == grant && !(error is CancellationError) {
          if (error as? ChatFailure)?.code == "NEWSLETTER_CONTENT_CONFLICT" { conflict = true }
          saveProblem = newsletterRefusal(error, newsletterText("builder.saveFailed"))
        }
        throw error
      }
    }
    writer = task
    try await task.value
  }
}
