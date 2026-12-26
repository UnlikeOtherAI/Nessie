import NessieUI
import SwiftUI

/// The files kept with a page, as the web's drawer lists them.
struct DocsAttachments: View {
  let api: ChatAPI
  let page: DocsPage
  let writable: Bool

  @State private var files: [ChatValue] = []
  @State private var failure: String?
  @State private var busy = false
  @State private var picking = false
  @State private var chosen: ChatValue?
  @State private var deleting: ChatValue?
  @State private var preview: URL?
  @State private var folders: [URL] = []

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let failure { NessieNotice(failure, tone: .warning).nessiePageMargin() }
      if files.isEmpty && !writable && failure == nil { LoadStandIn() }
      if !files.isEmpty || writable {
        NessieSection(docsText("attachments.title")) {
          ForEach(files, id: \.id) { file in
            NessieListRow(
              file["filename"].text, subtitle: DocsFiles.size(file["sizeBytes"].text), leading: .icon(.paperclip),
              accessory: .chevron
            ) { tapped(file) }
          }
          if writable {
            NessieButton(docsText("attachments.add"), icon: .upload, fullWidth: true, isLoading: busy) {
              picking = true
            }
            .nessiePageMargin()
            .padding(.vertical, NessieSpace.s8)
          }
        }
      }
    }
    .task(id: page.id) { await load() }
    .fileImporter(isPresented: $picking, allowedContentTypes: [.item]) { result in Task { await add(result) } }
    .filePreview($preview, api: api)
    .nessieSheet(chosen?["filename"].text ?? "", isPresented: choosing, size: .medium) {
      VStack(spacing: NessieSpace.s8) {
        NessieButton(docsText("action.open"), icon: .eye, variant: .primary, fullWidth: true) {
          let file = chosen
          chosen = nil
          if let file { Task { await show(file) } }
        }
        NessieButton(docsText("action.delete"), icon: .trash, destructive: true, fullWidth: true) {
          deleting = chosen
          chosen = nil
        }
      }
      .nessiePageMargin()
    }
    .nessieConfirm(
      docsText("attachments.deleteTitle"), isPresented: confirming,
      message: docsText("attachments.deleteBody", ["filename": deleting?["filename"].text ?? ""]),
      confirmTitle: docsText("action.delete"), cancelTitle: docsText("action.cancel")
    ) { if let file = deleting { Task { await remove(file) } } }
    .onDisappear {
      guard preview == nil else { return }
      folders.forEach(DocsFiles.remove)
      folders = []
    }
  }

  private var choosing: Binding<Bool> { Binding(get: { chosen != nil }, set: { if !$0 { chosen = nil } }) }

  private var confirming: Binding<Bool> { Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }) }

  private var path: String { "/api/v1/knowledge/pages/" + ClientsLink.segment(page.id) + "/attachments" }

  private func attachmentPath(_ file: ChatValue) -> String {
    "/api/v1/knowledge/attachments/" + ClientsLink.segment(file.id)
  }

  private func tapped(_ file: ChatValue) {
    if writable { chosen = file } else { Task { await show(file) } }
  }

  @MainActor private func load() async {
    do {
      let found = try await api.get(path)
      guard !Task.isCancelled, api.isActive else { return }
      files = found.items
      failure = nil
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if DocsAPI.withdrawn(error) { files = [] }
      failure = reason(error, "attachments.loadFailed")
    }
  }

  @MainActor private func show(_ file: ChatValue) async {
    do {
      let folder = try DocsFiles.temporaryFolder()
      folders.append(folder)
      let target = folder.appendingPathComponent(mediaCopyName(file["filename"].text, mime: file["mime"].text))
      try await api.download(attachmentPath(file) + "/download", to: target)
      preview = target
    } catch {
      guard api.isActive else { return }
      failure = reason(error, "error.fileLoad")
    }
  }

  @MainActor private func add(_ result: Result<URL, Error>) async {
    do {
      let file = try DocsPickedFile(copying: result.get())
      defer { file.discard() }
      busy = true
      defer { busy = false }
      _ = try await api.upload(file.bytes(), name: file.name, mime: file.mime, path: path)
      await load()
    } catch {
      guard api.isActive else { return }
      failure = reason(error, "upload.failed")
    }
  }

  @MainActor private func remove(_ file: ChatValue) async {
    do {
      _ = try await api.get(attachmentPath(file), "DELETE")
      await load()
    } catch {
      guard api.isActive else { return }
      failure = reason(error, "error.actionFailed")
    }
  }

  private func reason(_ error: Error, _ fallback: String) -> String {
    (error as? ChatFailure)?.message ?? docsText(fallback)
  }
}

/// The documents that link to this one. It takes no space when there are none.
struct DocsBacklinks: View {
  let api: ChatAPI
  let pageID: String
  let open: (DocsDestination) -> Void

  @State private var links: [ChatValue] = []
  @State private var failure: String?

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let failure { NessieNotice(failure, tone: .warning).nessiePageMargin() }
      if links.isEmpty && failure == nil { LoadStandIn() }
      if !links.isEmpty {
        NessieSection(docsText("backlinks.title")) {
          ForEach(links, id: \.self) { link in
            NessieListRow(
              link["title"].text, subtitle: link["snippet"].text.isEmpty ? nil : link["snippet"].text,
              leading: .icon(.document), accessory: .chevron
            ) { open(.address(DocsLinks.address(link["pageId"].text))) }
          }
        }
      }
    }
    .task(id: pageID) { await load() }
  }

  @MainActor private func load() async {
    do {
      let found = try await api.get("/api/v1/knowledge/pages/" + ClientsLink.segment(pageID) + "/backlinks")
      guard !Task.isCancelled, api.isActive else { return }
      links = found.items
      failure = nil
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      links = []
      failure = (error as? ChatFailure)?.message ?? docsText("backlinks.loadFailed")
    }
  }
}

/// A document read in from Word says so, and gives back the file it came from.
struct DocsImportNotice: View {
  let api: ChatAPI
  let page: DocsPage

  @State private var shared: DocsSharedFile?
  @State private var busy = false
  @State private var failed = false

  var body: some View {
    if page.value["metadata"]["docxImport"].yes {
      NessieNotice(docsText(failed ? "docx.failed" : "docx.formatting"), tone: failed ? .warning : .info) {
        if !page.publishedReadOnly, let version = page.latestVersion {
          NessieButton(docsText("docx.download"), variant: .secondary, isLoading: busy) {
            Task { await download(version) }
          }
        }
      }
      .nessiePageMargin()
      .sheet(item: $shared) { DocsShareSheet(url: $0.url) }
    }
  }

  @MainActor private func download(_ version: DocsVersion) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      failed = false
      let file = try await DocsAPI.download(api, page: page, version: version)
      let original = (page.value["metadata"]["docxOriginalFilename"].text as NSString).lastPathComponent
      let name = ["", ".", "..", "/"].contains(original) ? page.title + ".docx" : original
      let named = file.deletingLastPathComponent().appendingPathComponent((name as NSString).lastPathComponent)
      try FileManager.default.moveItem(at: file, to: named)
      shared = DocsSharedFile(url: named)
    } catch {
      guard api.isActive else { return }
      failed = true
    }
  }
}
