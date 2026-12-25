import NessieUI
import SwiftUI
import UniformTypeIdentifiers

/// The documents of one ticket, for the ticket sheet: its own notes and files, links, and ways to add more.
struct DocumentsOnTicket: View {
  let api: ChatAPI
  let taskID: String
  let canEdit: Bool
  /// Nil where the sheet cannot leave for another screen.
  var navigate: ((String) -> Void)?

  @State private var phase: NessieLoadPhase<[DocsPage]> = .loading
  @State private var links: [ChatValue] = []
  @State private var linksFailed = false
  /// The kind being named: `document` or `spreadsheet`; nil while nothing is.
  @State private var naming: String?
  @State private var name = ""
  @State private var linking = false
  @State private var picking = false
  @State private var busy = false
  @State private var problem: String?
  @State private var revision = 0

  var body: some View {
    NessieSection(docsText("ticket.title")) {
      if let problem { NessieNotice(problem, tone: .warning).nessiePageMargin() }
      linkedRows
      ownRows
      if canEdit { additions }
    }
    .task(id: revision) { await reload() }
    .fileImporter(isPresented: $picking, allowedContentTypes: [.item]) { result in
      Task { await upload(result) }
    }
  }

  @ViewBuilder private var linkedRows: some View {
    if linksFailed {
      NessieErrorState(docsText("ticket.loadLinksError"), layout: .inline) { revision += 1 }
    }
    ForEach(links, id: \.self) { link in
      let page = link["page"]
      let title = page["title"].text.isEmpty ? docsText("ticket.linkUnavailable") : page["title"].text
      NessieListRow(
        title, subtitle: page.id.isEmpty ? nil : docsText("ticket.linked"),
        leading: .icon(page["kind"].text == "folder" ? .folder : .link, tone: .info)
      ) { open(page) }
      if canEdit {
        NessieButton(docsText("ticket.removeLink", ["name": title]), variant: .plain, destructive: true) {
          Task { await unlink(link["pageId"].text) }
        }
        .disabled(busy)
        .nessiePageMargin()
      }
    }
  }

  @ViewBuilder private var ownRows: some View {
    switch phase {
    case .loading:
      NessieSpinner()
    case .failed(let message):
      NessieErrorState(message, layout: .inline) { revision += 1 }
    case .loaded(let pages):
      if pages.isEmpty, links.isEmpty, !linksFailed {
        NessieEmptyState(docsText("ticket.empty"), icon: .document)
      }
      ForEach(pages, id: \.id) { page in
        NessieListRow(
          page.title.isEmpty ? projectsText("common.activity.untitled") : page.title,
          leading: .icon(page.icon, tone: .info),
          accessory: .pill(docsText("status." + (page.status.isEmpty ? "draft" : page.status)), tone: page.tone)
        ) { open(page.value) }
      }
    }
  }

  @ViewBuilder private var additions: some View {
    if linking {
      DocsTicketLinkPicker(api: api, taskID: taskID) { changed in
        linking = false
        if changed { revision += 1 }
      }
    } else if let kind = naming {
      let sheet = kind == "spreadsheet"
      NessieFormField(docsText(sheet ? "ticket.spreadsheetTitle" : "ticket.noteTitle"), isRequired: true) {
        NessieTextField(
          docsText(sheet ? "ticket.spreadsheetTitlePlaceholder" : "ticket.noteTitlePlaceholder"), text: $name)
      }
      .nessiePageMargin()
      NessieButton(docsText("ticket.create"), variant: .primary, fullWidth: true, isLoading: busy) {
        Task { await create(kind) }
      }
      .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || busy)
      .nessiePageMargin()
      NessieButton(docsText("action.cancel"), variant: .plain, fullWidth: true) { naming = nil }
    } else {
      NessieListRow(docsText("ticket.linkExisting"), leading: .icon(.link, tone: .accent)) { linking = true }
      NessieListRow(docsText("ticket.uploadFile"), leading: .icon(.upload, tone: .accent)) {
        if !busy { picking = true }
      }
      NessieListRow(docsText("ticket.newSpreadsheet"), leading: .icon(.fileSpreadsheet, tone: .accent)) {
        name = ""
        naming = "spreadsheet"
      }
      NessieListRow(docsText("ticket.newNote"), leading: .icon(.plus, tone: .accent)) {
        name = ""
        naming = "document"
      }
    }
  }

  private func open(_ page: ChatValue) {
    guard !page.id.isEmpty else { return }
    navigate?(DocsLinks.address(page.id))
  }

  @MainActor private func reload() async {
    let base = DocsTicketAPI.path(taskID)
    do {
      let pages = try await api.get(base + "/pages").items.compactMap { DocsPage($0) }
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(pages)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase, !DocsAPI.withdrawn(error) { return }
      phase = .failed((error as? ChatFailure)?.message ?? docsText("ticket.loadError"))
    }
    do {
      let found = try await api.get(base + "/links").items
      guard !Task.isCancelled, api.isActive else { return }
      links = found
      linksFailed = false
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if DocsAPI.withdrawn(error) { links = [] }
      linksFailed = links.isEmpty
    }
  }

  @MainActor private func create(_ kind: String) async {
    let title = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !title.isEmpty, !busy else { return }
    busy = true
    defer { busy = false }
    do {
      let page = try await DocsTicketAPI.create(api, taskID: taskID, title: title, kind: kind)
      naming = nil
      problem = nil
      revision += 1
      open(page.value)
    } catch {
      problem = (error as? ChatFailure)?.message ?? docsText("error.actionFailed")
    }
  }

  @MainActor private func upload(_ result: Result<URL, Error>) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      let file = try DocsPickedFile(copying: result.get())
      defer { file.discard() }
      try await DocsTicketAPI.upload(api, taskID: taskID, file: file)
      problem = nil
      revision += 1
    } catch {
      problem = (error as? ChatFailure)?.message ?? docsText("upload.failed")
    }
  }

  @MainActor private func unlink(_ pageID: String) async {
    busy = true
    defer { busy = false }
    do {
      try await DocsTicketAPI.unlink(api, taskID: taskID, pageID: pageID)
      problem = nil
      revision += 1
    } catch {
      problem = docsText("ticket.linkError")
    }
  }
}
