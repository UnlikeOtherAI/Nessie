import NessieUI
import SwiftUI
import UniformTypeIdentifiers

/// The Safe's documents: every file of the parents' project's documents space, newest first.
/// A file opens in the phone's own viewer from a private copy (`FamilyFileOpener`).
struct FamilySafeDocuments: View {
  let api: ChatAPI
  let projectID: String

  private struct Loaded {
    let spaceID: String
    let files: [ChatValue]
  }

  /// The largest file the Safe takes from a phone.
  private static let limit = 50 * 1024 * 1024

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var revision = 0
  @State private var picking = false
  @State private var uploading = false
  @StateObject private var opener = FamilyFileOpener()
  @State private var managing: ChatValue?
  @State private var renaming: ChatValue?
  @State private var removing: ChatValue?
  @State private var name = ""
  @State private var saving = false
  @State private var refusal: String?

  var body: some View {
    NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { loaded in
      NessieButton(
        familyText(uploading ? "safe.documents.uploading" : "safe.documents.upload"), icon: .upload,
        variant: .primary, isLoading: uploading
      ) { picking = true }
      .disabled(uploading)
      .nessiePageMargin()
      if let refusal { FamilyRefusalLine(text: refusal) }
      if loaded.files.isEmpty {
        NessieEmptyState(familyText("safe.documents.empty"), icon: .fileText)
      } else {
        NessieSection {
          ForEach(loaded.files, id: \.id) { file in row(file) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(familyText("safe.documents.label"))
      }
    })
    .fileImporter(isPresented: $picking, allowedContentTypes: [.item]) { result in
      guard let url = try? result.get() else { return }
      Task { await upload(url) }
    }
    .familyFilePreview(opener)
    .nessieSheet(
      familyText("safe.documents.renameTitle"),
      isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } }), size: .medium,
      confirm: NessieSheetAction(familyText("safe.documents.save"), disabled: saving, isLoading: saving) {
        Task { await rename() }
      }
    ) {
      NessieFormField(familyText("safe.documents.name"), isRequired: true) {
        NessieTextField("", text: $name)
      }
      .nessiePageMargin()
    }
    .nessieConfirm(
      familyText("safe.documents.removeTitle", ["file": removing?["title"].text ?? ""]),
      isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
      message: familyText("safe.documents.removeBody"), confirmTitle: familyText("safe.documents.remove"),
      cancelTitle: familyText("safe.documents.keep")
    ) {
      if let file = removing { Task { await remove(file) } }
    }
    .task(id: revision) { await load() }
  }

  private func row(_ file: ChatValue) -> some View {
    let title = file["title"].text
    return NessieRowLayout {
      NessieIcon(.fileText, role: .inkSubtle)
    } content: {
      Button { open(file) } label: {
        VStack(alignment: .leading, spacing: NessieSpace.s2) {
          Text(title).nessieText(.body, .ink)
          Text(familyText("safe.documents.open")).nessieText(.footnote, .inkMuted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .disabled(opener.opening != nil)
    } trailing: {
      if opener.opening == file.id {
        NessieSpinner()
      } else {
        NessieIconButton(
          .ellipsis, label: familyDetails(title, familyText("shell.navigation.more")) ?? title, variant: .plain,
          size: .compact
        ) { managing = file }
          // On a tablet the choices point at the file they are about.
          .nessieActions(
            title, isPresented: Binding(get: { managing?.id == file.id }, set: { if !$0 { managing = nil } }),
            items: choices(file), cancelTitle: familyText("safe.documents.cancel"))
      }
    }
  }

  private func choices(_ file: ChatValue) -> [NessieMenuItem] {
    [
      NessieMenuItem(familyText("safe.documents.open"), icon: .eye) { open(file) },
      NessieMenuItem(familyText("safe.documents.rename"), icon: .pencil) {
        name = file["title"].text
        renaming = file
      },
      NessieMenuItem(familyText("safe.documents.remove"), icon: .trash, destructive: true) { removing = file }
    ]
  }

  private func page(_ id: String) -> String { "/api/v1/knowledge/pages/" + ClientsLink.segment(id) }

  /// The newest version of a file is what opens; the page says which one that is.
  private func open(_ file: ChatValue) {
    refusal = nil
    let address = page(file.id)
    opener.open(api, id: file.id, name: file["title"].text, path: {
      let version = try await api.get(address)["latestVersion"].id
      guard !version.isEmpty else { throw ChatFailure(message: "") }
      return address + "/versions/" + ClientsLink.segment(version) + "/download"
    }, failed: { refusal = familyText("safe.documents.error") })
  }

  @MainActor private func upload(_ url: URL) async {
    guard case .loaded(let loaded) = phase else { return }
    let file = url.lastPathComponent
    uploading = true
    refusal = nil
    defer { uploading = false }
    do {
      let bytes = try await AdminFilePicker.read(url, limit: Self.limit)
      let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
      _ = try await api.upload(
        bytes, name: file, mime: mime,
        path: "/api/v1/knowledge/spaces/" + ClientsLink.segment(loaded.spaceID) + "/files")
      guard api.isActive else { return }
      revision += 1
    } catch {
      guard api.isActive else { return }
      refusal = familyText("safe.documents.uploadFailed", ["file": file])
    }
  }

  @MainActor private func rename() async {
    guard let file = renaming else { return }
    let title = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !title.isEmpty else { return }
    saving = true
    defer { saving = false }
    let read = file["revision"].familyNumber
    let done = (try? await api.page(
      page(file.id), "PATCH", ["title": title],
      headers: read.map { ["If-Match": String(Int($0))] } ?? [:])) != nil
    guard api.isActive else { return }
    renaming = nil
    if done { revision += 1 } else { refusal = familyText("safe.documents.renameFailed") }
  }

  @MainActor private func remove(_ file: ChatValue) async {
    refusal = nil
    let done = (try? await api.page(page(file.id), "DELETE")) != nil
    guard api.isActive else { return }
    if done {
      revision += 1
    } else {
      refusal = familyText("safe.documents.removeFailed", ["file": file["title"].text])
    }
  }

  @MainActor private func load() async {
    do {
      let space = try await api.get(
        "/api/v1/knowledge/projects/" + ClientsLink.segment(projectID) + "/documents", "POST", [:]).id
      let pages = try await api.get(
        "/api/v1/knowledge/spaces/" + ClientsLink.segment(space) + "/page-summaries").items
      guard !Task.isCancelled, api.isActive else { return }
      let files = pages.filter {
        $0["kind"].text != "folder" && $0["status"].text != "archived" && $0["deletedAt"].text.isEmpty
      }.sorted { $0["updatedAt"].text > $1["updatedAt"].text }
      phase = .loaded(Loaded(spaceID: space, files: files))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("safe.documents.error"))
    }
  }
}
