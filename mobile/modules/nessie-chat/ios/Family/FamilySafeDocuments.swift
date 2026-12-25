import NessieUI
import SwiftUI

/// The important papers: the parents' project documents, opened in the app or the system's viewer.
/// A copy made to open one is deleted when the viewer closes.
struct FamilySafeDocuments: View {
  @ObservedObject var store: FamilySafeStore
  let changed: () -> Void
  let say: (String) -> Void

  @State private var preview: URL?
  @State private var folder: URL?
  @State private var picking = false
  @State private var uploading = false
  @State private var opening = false
  @State private var renaming: DocsPage?
  @State private var name = ""
  @State private var saving = false
  @State private var removing: DocsPage?

  private func word(_ key: String, _ values: [String: String] = [:]) -> String {
    familyHouseText("safe.documents." + key, values)
  }

  var body: some View {
    NessieLoadState(store.files, retry: changed, content: { files in
      if files.writable {
        NessieButton(
          word(uploading ? "uploading" : "upload"), icon: .upload, variant: .primary, fullWidth: true,
          isLoading: uploading
        ) { picking = true }
        .disabled(uploading)
        .nessiePageMargin()
      }
      if files.pages.isEmpty {
        NessieEmptyState(word("empty"), icon: .document)
      } else {
        NessieSection(word("label")) {
          ForEach(files.pages, id: \.id) { page in row(page, writable: files.writable) }
        }
      }
    })
    .fileImporter(isPresented: $picking, allowedContentTypes: [.item]) { result in
      Task { await upload(result) }
    }
    .filePreview($preview, api: store.api)
    .onChange(of: preview) { _, shown in if shown == nil { discard() } }
    .nessieSheet(
      word("renameTitle"), isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } }),
      confirm: NessieSheetAction(
        word("save"), disabled: name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || saving,
        isLoading: saving
      ) { Task { await rename() } }
    ) {
      NessieFormField(word("name"), isRequired: true) {
        NessieTextField("", text: $name)
      }
      .nessiePageMargin()
    }
    .nessieConfirm(
      word("removeTitle", ["file": removing?.title ?? ""]),
      isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
      message: word("removeBody"), confirmTitle: word("remove"), cancelTitle: word("keep")
    ) {
      if let page = removing { Task { await remove(page) } }
    }
    .onDisappear {
      // The viewer standing over this screen still reads the copy.
      if preview == nil { discard() }
    }
  }

  @ViewBuilder private func row(_ page: DocsPage, writable: Bool) -> some View {
    HStack(spacing: NessieSpace.s4) {
      NessieListRow(page.title, subtitle: word("open"), leading: .icon(.document)) {
        Task { await open(page) }
      }
      if writable {
        NessieMoreButton(items: [
          NessieMenuItem(word("rename"), icon: .pencil) {
            name = page.title
            renaming = page
          },
          NessieMenuItem(word("remove"), icon: .trash, destructive: true) { removing = page }
        ])
        .padding(.trailing, NessieSpace.s8)
      }
    }
  }

  private func discard() {
    folder.map(DocsFiles.remove)
    folder = nil
  }

  @MainActor private func open(_ page: DocsPage) async {
    guard !opening, let version = page.latestVersion else { return }
    opening = true
    defer { opening = false }
    do {
      let url = try await DocsAPI.download(store.api, page: page, version: version)
      discard()
      folder = url.deletingLastPathComponent()
      preview = url
    } catch {
      guard !Task.isCancelled, store.api.isActive else { return }
      say(word("error"))
    }
  }

  @MainActor private func upload(_ result: Result<URL, Error>) async {
    guard case .loaded(let files) = store.files else { return }
    var fileName = ""
    do {
      let file = try DocsPickedFile(copying: result.get())
      defer { file.discard() }
      fileName = file.name
      uploading = true
      defer { uploading = false }
      try await DocsAPI.uploadFile(store.api, spaceID: files.spaceID, parentID: nil, file: file)
      guard store.api.isActive else { return }
      changed()
    } catch {
      guard store.api.isActive else { return }
      say(word("uploadFailed", ["file": fileName]))
    }
  }

  @MainActor private func rename() async {
    let title = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(200))
    guard let page = renaming, !title.isEmpty, !saving else { return }
    saving = true
    defer { saving = false }
    do {
      let path = "/api/v1/knowledge/pages/" + ClientsLink.segment(page.id)
      _ = try await store.api.docsFenced(path, "PATCH", ["title": title], revision: page.revision)
      guard store.api.isActive else { return }
      renaming = nil
      changed()
    } catch {
      guard store.api.isActive else { return }
      renaming = nil
      say(word("renameFailed"))
    }
  }

  @MainActor private func remove(_ page: DocsPage) async {
    removing = nil
    do {
      try await DocsAPI.delete(store.api, pageID: page.id)
      guard store.api.isActive else { return }
      changed()
    } catch {
      guard store.api.isActive else { return }
      say(word("removeFailed", ["file": page.title]))
    }
  }
}
