import NessieUI
import SwiftUI

/// A note's pictures and files: the document's own attachments.
struct FamilyNotesFiles: View {
  let api: ChatAPI
  let pageID: String
  let writable: Bool

  @State private var files: NessieLoadPhase<[ChatValue]> = .loading
  @State private var preview: URL?
  @State private var folder: URL?
  @State private var picking = false
  @State private var busy = false
  @State private var problem: String?
  @State private var removing: ChatValue?

  private var path: String { "/api/v1/knowledge/pages/" + ClientsLink.segment(pageID) + "/attachments" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let problem { NessieNotice(problem, tone: .danger).nessiePageMargin() }
      NessieLoadState(files, retry: { Task { await load() } }, content: { rows in
        if rows.isEmpty {
          NessieEmptyState(familyHouseText("files.noAttachments"), icon: .paperclip)
        } else {
          NessieSection { ForEach(rows, id: \.id) { row($0) } }
        }
      })
      if writable {
        NessieButton(familyHouseText("files.addAttachment"), icon: .upload, fullWidth: true, isLoading: busy) {
          picking = true
        }
        .disabled(busy)
        .nessiePageMargin()
      }
    }
    .task { await load() }
    .fileImporter(isPresented: $picking, allowedContentTypes: [.item]) { result in
      Task { await add(result) }
    }
    .filePreview($preview, api: api)
    .onChange(of: preview) { _, shown in if shown == nil { discard() } }
    .onDisappear { if preview == nil { discard() } }
    .nessieConfirm(
      familyHouseText("files.deleteAttachmentQuestion"),
      isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
      message: familyHouseText("files.attachmentDeleteBody", ["filename": removing?["filename"].text ?? ""]),
      confirmTitle: familyHouseText("files.delete"), cancelTitle: familyHouseText("files.cancel")
    ) {
      if let file = removing { Task { await remove(file) } }
    }
  }

  private func row(_ file: ChatValue) -> some View {
    HStack(spacing: NessieSpace.s4) {
      NessieListRow(file["filename"].text, leading: .icon(.paperclip)) { Task { await open(file) } }
      if writable {
        NessieMoreButton(items: [
          NessieMenuItem(familyHouseText("files.delete"), icon: .trash, destructive: true) { removing = file }
        ])
        .padding(.trailing, NessieSpace.s8)
      }
    }
  }

  private func discard() {
    folder.map(DocsFiles.remove)
    folder = nil
  }

  @MainActor private func load() async {
    do {
      let rows = try await api.get(path, forceNetwork: true).items
      guard !Task.isCancelled, api.isActive else { return }
      files = .loaded(rows)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = files, !DocsAPI.withdrawn(error) { return }
      files = .failed(familyHouseText("files.attachmentsLoadError"))
    }
  }

  @MainActor private func open(_ file: ChatValue) async {
    guard !busy else { return }
    busy = true
    problem = nil
    defer { busy = false }
    do {
      let target = try DocsFiles.temporaryFolder()
      let url = target.appendingPathComponent(mediaCopyName(file["filename"].text, mime: file["mime"].text))
      do {
        try await api.download(
          "/api/v1/knowledge/attachments/" + ClientsLink.segment(file.id) + "/download", to: url)
      } catch {
        DocsFiles.remove(target)
        throw error
      }
      discard()
      folder = target
      preview = url
    } catch {
      guard api.isActive else { return }
      problem = familyHouseText("files.openFailed")
    }
  }

  @MainActor private func add(_ result: Result<URL, Error>) async {
    busy = true
    problem = nil
    defer { busy = false }
    do {
      let file = try DocsPickedFile(copying: result.get())
      defer { file.discard() }
      _ = try await api.upload(file.bytes(), name: file.name, mime: file.mime, path: path)
      guard api.isActive else { return }
      await load()
    } catch {
      guard api.isActive else { return }
      problem = familyHouseText("files.addFailed")
    }
  }

  @MainActor private func remove(_ file: ChatValue) async {
    removing = nil
    problem = nil
    do {
      try await api.get("/api/v1/knowledge/attachments/" + ClientsLink.segment(file.id), "DELETE")
      guard api.isActive else { return }
      await load()
    } catch {
      guard api.isActive else { return }
      problem = familyHouseText("files.removeFailed")
    }
  }
}
