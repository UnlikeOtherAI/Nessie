import NessieUI
import SwiftUI

/// The rows of an uploaded workbook, read by the server, with the research progress linked to it.
/// The uploaded file is never changed.
struct DocsWorkbookSection: View {
  let api: ChatAPI
  let page: DocsPage
  let version: DocsVersion
  let writable: Bool
  let navigate: (String) -> Void
  let changed: () -> Void

  @State private var range = DocsWorkbookRange()
  @State private var jump = ""
  @State private var data: ChatValue?
  @State private var retryRange: DocsWorkbookRange?
  @State private var downloading: DocsWorkbookCopy?
  @State private var failedCopy: DocsWorkbookCopy?
  @State private var shared: DocsSharedFile?
  @State private var folders: [URL] = []
  @State private var linking = false
  @State private var revision = 0
  @Environment(\.openURL) private var openURL

  private var base: String {
    "/api/v1/knowledge/pages/" + ClientsLink.segment(page.id) + "/versions/" + ClientsLink.segment(version.id)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieNotice(docsText("workbook.originalHelp"), title: docsText("workbook.preview"), tone: .info)
        .nessiePageMargin()
      if retryRange != nil {
        NessieErrorState(docsText("workbook.loadError"), layout: .inline) { retry() }
      } else if let data {
        sheets(data)
        progress(data)
        rows(data)
      } else {
        NessieSpinner()
      }
    }
    .task(id: "\(version.id):\(version.draftRevision):\(range.sheet):\(range.firstRow):\(revision)") {
      await load(range)
    }
    .nessieSheet(docsText("workbook.linkProgress"), isPresented: $linking, size: .large) {
      if let data {
        DocsProgressLinkSheet(
          api: api, page: page, version: version, sheet: data["sheet"].text,
          linked: docsWorkbookHasProgress(data["progress"]["state"].text)
        ) {
          linking = false
          revision += 1
          changed()
        }
      }
    }
    .sheet(item: $shared) { DocsShareSheet(url: $0.url) }
    .onDisappear {
      folders.forEach(DocsFiles.remove)
      folders = []
    }
  }

  @ViewBuilder private func sheets(_ data: ChatValue) -> some View {
    let names = data["sheets"].items.map { $0["name"].text }
    if names.count > 1 {
      NessieTabStrip(
        selection: Binding(get: { max(0, names.firstIndex(of: data["sheet"].text) ?? 0) }, set: { open(names, $0) }),
        tabs: names.enumerated().map { NessieTab($0.offset, $0.element) })
    }
  }

  @ViewBuilder private func progress(_ data: ChatValue) -> some View {
    let linked = data["progress"]
    let state = linked["state"].text
    if state == "ready" {
      let copy = DocsWorkbookCopy(
        sourceVersionID: version.id, draftRevision: version.draftRevision,
        sheet: data["sheet"].text, progressVersionID: linked["versionId"].text)
      NessieSection {
        NessieListRow(
          docsText("workbook.openProgress", ["title": linked["title"].text]),
          leading: .icon(.fileSpreadsheet, tone: .info), accessory: .chevron
        ) { navigate(address(linked)) }
      }
      NessieButton(
        docsText("workbook.downloadProgress"), icon: .download, fullWidth: true, isLoading: downloading == copy
      ) {
        Task { await download(copy) }
      }
      .disabled(downloading != nil)
      .nessiePageMargin()
      if failedCopy == copy {
        NessieNotice(docsText("workbook.progressDownloadError"), tone: .warning).nessiePageMargin()
      }
      NessieNotice(docsText("workbook.progressCopyHelp"), tone: .info).nessiePageMargin()
    }
    if state == "unavailable" {
      NessieNotice(docsText("workbook.progressUnavailable"), tone: .warning).nessiePageMargin()
    }
    if writable {
      NessieButton(docsText("workbook.linkProgress"), icon: .link, fullWidth: true) { linking = true }
        .nessiePageMargin()
    }
    if docsWorkbookHasProgress(state) {
      NessieButton(docsText("workbook.refreshProgress"), variant: .plain, fullWidth: true) { revision += 1 }
    }
  }

  @ViewBuilder private func rows(_ data: ChatValue) -> some View {
    let found = data["rows"].items
    let firstRow = range.firstRow
    let empty = range.isEmpty(rowCount: found.count, hasMore: data["hasMore"].yes)
    let total = data["sheets"].items.first { $0["name"].text == data["sheet"].text }?["rows"].count ?? 0
    if found.isEmpty {
      NessieEmptyState(docsText(empty ? "workbook.empty" : "workbook.emptyRange"), icon: .fileSpreadsheet)
    }
    ForEach(Array(found.enumerated()), id: \.offset) { _, row in
      record(row)
    }
    let number = (firstRow - 1) / docsWorkbookRows + 1
    let pages: Int? = total > 0 ? max(1, (total + docsWorkbookRows - 1) / docsWorkbookRows) : nil
    NessiePager(
      page: number, pageCount: pages, hasNext: data["hasMore"].yes,
      onPrevious: { show(DocsWorkbookRange(sheet: range.sheet, firstRow: max(1, firstRow - docsWorkbookRows))) },
      onNext: { show(DocsWorkbookRange(sheet: range.sheet, firstRow: firstRow + docsWorkbookRows)) })
    if !empty {
      NessieFormField(docsText("workbook.goToRow")) { NessieTextField(String(firstRow), text: $jump) }
        .nessiePageMargin()
      NessieButton(docsText("workbook.go"), variant: .secondary, fullWidth: true) {
        guard let row = Int(jump), let target = range.jump(to: row, total: total) else { return }
        show(target)
      }
      .nessiePageMargin()
    }
  }

  @ViewBuilder private func record(_ row: ChatValue) -> some View {
    let values = row["cells"].items.map(\.text)
    let number = docsText("sheet.row", ["row": String(row["number"].count)])
    let lead = values.first ?? ""
    let cells: [NessieDataCell] = values.enumerated().dropFirst().compactMap { column, value in
      value.isEmpty
        ? nil : NessieDataCell(docsText("sheet.column", ["column": NessieSheetCell.columnName(column + 1)]), value)
    }
    let status = row["progress"]["status"].text
    NessieDataRow(
      lead.isEmpty ? number : lead, subtitle: lead.isEmpty ? nil : number,
      status: status.isEmpty ? nil : status, cells: cells)
    ForEach(["CRM record URL", "Research dossier URL"], id: \.self) { field in
      let address = row["progress"]["fields"][field].text
      if !address.isEmpty {
        NessieButton(
          docsText(field == "CRM record URL" ? "workbook.crm" : "workbook.dossier"), icon: .arrowUpRight,
          variant: .plain
        ) { follow(address) }
        .nessiePageMargin()
      }
    }
  }

  private func address(_ linked: ChatValue) -> String {
    "/knowledge-base/spaces/" + ClientsLink.segment(linked["spaceId"].text)
      + "/items/" + ClientsLink.segment(linked["pageId"].text)
  }

  /// A path of this product opens here; a web address opens outside the app.
  private func follow(_ address: String) {
    if address.hasPrefix("/"), !address.hasPrefix("//") {
      navigate(address)
    } else if let url = URL(string: address), ["http", "https"].contains(url.scheme?.lowercased() ?? ""),
      url.user == nil, url.password == nil {
      openURL(url)
    }
  }

  private func open(_ names: [String], _ index: Int) {
    guard names.indices.contains(index), names[index] != data?["sheet"].text else { return }
    show(DocsWorkbookRange(sheet: names[index]))
  }

  private func show(_ next: DocsWorkbookRange) {
    jump = ""
    // A same-page jump cannot restart .task. Keep the rows already loaded.
    guard next != range else { return }
    range = next
    data = nil
  }

  private func retry() {
    guard let target = retryRange else { return }
    retryRange = nil
    data = nil
    show(target)
    revision += 1
  }

  @MainActor private func load(_ request: DocsWorkbookRange) async {
    var input = [
      "draftRevision": String(version.draftRevision), "firstRow": String(request.firstRow),
      "limit": String(docsWorkbookRows)
    ]
    if !request.sheet.isEmpty { input["sheet"] = request.sheet }
    do {
      let read = try await api.get(docsQuery(base + "/workbook", input), forceNetwork: true)
      guard !Task.isCancelled else { return }
      data = read
      retryRange = nil
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      retryRange = request.retry(status: (error as? ChatFailure)?.status)
    }
  }

  @MainActor private func download(_ copy: DocsWorkbookCopy) async {
    guard downloading == nil else { return }
    downloading = copy
    failedCopy = nil
    defer { downloading = nil }
    let path = docsQuery(
      base + "/workbook-progress/download",
      ["draftRevision": String(copy.draftRevision), "sheet": copy.sheet])
    do {
      let folder = try DocsFiles.temporaryFolder()
      folders.append(folder)
      let title = (page.title as NSString).lastPathComponent
      let name = (title as NSString).deletingPathExtension + "-research-progress.xlsx"
      let target = folder.appendingPathComponent(name)
      try await api.download(path, to: target)
      shared = DocsSharedFile(url: target)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      failedCopy = copy
    }
  }
}

/// Chooses the spreadsheet where agents record finished research, or lets go of the one linked.
struct DocsProgressLinkSheet: View {
  let api: ChatAPI
  let page: DocsPage
  let version: DocsVersion
  let sheet: String
  let linked: Bool
  let saved: () -> Void

  @State private var chosen: ChatValue?
  @State private var busy = false
  @State private var unlinking = false
  @State private var failure: DocsWorkbookProgressFailure?
  private var disabled: Bool { busy || failure == .changed }

  var body: some View {
    NessieNotice(docsText("workbook.progressHelp"), tone: .info).nessiePageMargin()
    NessieNotice(docsText("workbook.progressColumns"), tone: .info).nessiePageMargin()
    if let failure { NessieNotice(docsText(failure.rawValue), tone: .warning).nessiePageMargin() }
    if let chosen {
      NessieSection {
        NessieListRow(chosen["title"].text, leading: .icon(.fileSpreadsheet, tone: .accent), accessory: .check)
      }
    }
    NessieButton(
      docsText("workbook.linkProgress"), variant: .primary, fullWidth: true, isLoading: busy && !unlinking
    ) {
      if let chosen { Task { await save(chosen.id) } }
    }
    .disabled(chosen == nil || disabled)
    .nessiePageMargin()
    if linked {
      NessieButton(
        docsText("workbook.unlinkProgress"), variant: .secondary, fullWidth: true, isLoading: busy && unlinking
      ) {
        Task { await save(nil) }
      }
      .disabled(disabled)
      .nessiePageMargin()
    }
    NessieSection(docsText("workbook.progressSpreadsheet")) {
      DocsTicketBrowser(api: api, disabled: disabled, only: "spreadsheet") {
        chosen = $0
        failure = nil
      }
    }
  }

  @MainActor private func save(_ progress: String?) async {
    guard !disabled else { return }
    busy = true
    unlinking = progress == nil
    failure = nil
    defer { busy = false }
    var body: [String: Any] = [
      "sourceVersionId": version.id, "sourceDraftRevision": version.draftRevision, "sheet": sheet,
      "expectedRevision": page.value["revision"].count
    ]
    body["progressPageId"] = progress ?? NSNull()
    do {
      _ = try await api.get(
        "/api/v1/knowledge/pages/" + ClientsLink.segment(page.id) + "/workbook-progress", "POST", body)
      saved()
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      failure = DocsWorkbookProgressFailure(status: (error as? ChatFailure)?.status, unlinking: progress == nil)
    }
  }
}
