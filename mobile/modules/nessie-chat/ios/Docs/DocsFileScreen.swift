import NessieUI
import SwiftUI

/// A file kept in Documents: played here or opened with the system's own viewers, shared, saved and replaced.
struct DocsFileScreen: View {
  let api: ChatAPI
  let page: DocsPage
  let pin: DocsPin?
  let navigate: (String) -> Void
  let changed: () -> Void
  /// Asks to create the page an unwritten wikilink names.
  let create: (String) -> Void

  @State private var writable = false
  @State private var pinned: DocsVersion?
  @State private var pinFailed = false
  @State private var mayTell = false
  @State private var tables = false
  @State private var busy = false
  @State private var preview: URL?
  @State private var shared: DocsSharedFile?
  @State private var folders: [URL] = []
  @State private var markdown: DocsContent?
  @State private var picking = false
  @State private var toast: NessieToast?
  @State private var request: DocsRequest?
  /// Whether a web page is shown as its source.
  @State private var code = false
  @State private var detailed = false
  /// Whether the person is telling the designer what to change.
  @State private var asking = false
  @ObservedObject private var turn: DocsDesignTurn
  @StateObject private var presence = DocsPresence()
  @StateObject private var live = DocsLiveDraft()
  @Environment(\.dismiss) private var dismiss

  init(
    api: ChatAPI, page: DocsPage, pin: DocsPin? = nil, navigate: @escaping (String) -> Void,
    changed: @escaping () -> Void, create: @escaping (String) -> Void = { _ in }
  ) {
    self.api = api
    self.page = page
    self.pin = pin
    self.navigate = navigate
    self.changed = changed
    self.create = create
    turn = DocsDesignChats.turn(page: page.id)
  }

  private var kind: DocsFileKind { DocsFileKind(name: page.title) }
  /// Sound and video play on the page, by the name the file is kept under.
  private var played: NessieMediaKind? { mediaKind(name: page.title) }
  /// The web, too, draws no page longer than this and offers it as a file.
  private var isDrawnWeb: Bool { kind == .web && (Int(page.sizeBytes) ?? 0) <= 8 * 1024 * 1024 }
  private var version: DocsVersion? { pin == nil ? DocsVersion.shown(of: page) : pinned }

  /// A web page is there to be looked at, so it has the screen, and what else is known about it is in its details.
  private var isPageFirst: Bool { isDrawnWeb && pin == nil && version != nil }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: changed) {
      if let version, isPageFirst {
        // Whoever changes the source has to know who else is in it.
        if code { DocsPresenceSection(peers: presence.peers) }
        content(version)
      } else {
        parts
      }
    }
    // In this order a toast stands above what floats.
    .nessieToast($toast)
    .nessieFloating {
      if isPageFirst, !code, writable, DocsFileNames.isEditableWeb(page) {
        let title = docsText(turn.question == nil ? "wireframe.edit" : "design.changing")
        NessieFAB(turn.question == nil ? .message : .sparkles, label: title, title: title, action: { asking = true })
      }
    }
    .modifier(DocsDesignAsk(
      api: api, page: page, turn: turn, isPresented: $asking, toast: $toast, navigate: navigate))
    .nessieSheet(docsText("action.details"), isPresented: $detailed, size: .large) {
      if let version { details(version) }
    }
    .navigationTitle(page.title)
    .toolbar {
      NessieBarItems {
        NessieMoreButton(items: menu)
      }
    }
    .modifier(DocsActions(api: api, request: $request) { gone in
      if gone { dismiss() } else { changed() }
    })
    .fileImporter(isPresented: $picking, allowedContentTypes: [.item]) { result in
      Task { await replace(result) }
    }
    .filePreview($preview, api: api)
    .sheet(item: $shared) { DocsShareSheet(url: $0.url) }
    .task(id: page.id) { await allow() }
    // A version another person saved is read as soon as they are done.
    .task(id: page.id) {
      // One saved version stays as it was.
      if pin == nil { live.listen(on: presence, api: api, pageID: page.id) }
      await presence.run(api: api, pageID: page.id, writerDone: changed)
      live.leave()
    }
    .task(id: pin?.versionID) { await readPin() }
    .task { tables = await DocsAPI.tablesEnabled(api) }
    .task(id: page.spaceID) { mayTell = await DocsAPI.mayTellAgents(api, spaceID: page.spaceID) }
    .onDisappear(perform: clean)
  }

  /// A file that is not drawn as a page of its own: what it is, what can be done with it, and what is in it.
  @ViewBuilder private var parts: some View {
    NessieCardHeader(page.title, status: docsText("status." + page.status), tone: page.tone).nessiePageMargin()
    NessieSection {
      NessieListRow(
        docsDetails(DocsFiles.size(page.sizeBytes), DevTime.relative(page.updatedAt)), leading: .icon(page.icon))
    }
    DocsPresenceSection(peers: presence.peers)
    DocsReviewNotices(
      api: api, page: page, writable: writable, open: follow, publish: { request = .publish(page) })
    if let version {
      if pin != nil {
        Text(docsText("versions.number", ["number": String(version.number)]))
          .nessieText(.footnote, .inkSubtle).nessiePageMargin()
      }
      if isDrawnWeb { NessieNotice(docsText("web.differs"), tone: .info).nessiePageMargin() }
      actions(version)
      if writable { DocsFileTools(api: api, page: page, open: follow, changed: changed) }
      content(version)
      if DocsFileNames.ending(page.title) == "xlsx" {
        DocsWorkbookSection(
          api: api, page: page, version: version, writable: writable, navigate: navigate, changed: changed
        ).id(version.id)
      }
      if DocsReadablePreview.offered(page) {
        DocsReadablePreview(api: api, page: page, version: version).id(version.id)
      }
      DocsAttachments(api: api, page: page, writable: writable)
      DocsExtras(api: api, page: page, writable: writable, open: follow, changed: changed)
    } else if pinFailed {
      NessieNotice(docsText("version.unavailable"), tone: .danger).nessiePageMargin()
    } else if pin != nil {
      NessieSkeleton(.detail)
    } else {
      NessieEmptyState(docsText("state.noContent"), icon: .document)
    }
  }

  private func details(_ version: DocsVersion) -> some View {
    let open: (DocsDestination) -> Void = { destination in
      detailed = false
      follow(destination)
    }
    return DocsDesignDetails(
      api: api, page: page, peers: presence.peers, writable: writable, open: open,
      changed: {
        detailed = false
        changed()
      },
      about: {
        DocsWebAbout(api: api, page: page, version: version, writable: writable, open: open) { gone in
          detailed = false
          if gone { dismiss() } else { changed() }
        }
      })
  }

  private var menu: [NessieMenuItem] {
    var items: [NessieMenuItem] = []
    if isPageFirst {
      items.append(NessieMenuItem(docsText("action.details"), icon: .list) { detailed = true })
    }
    if writable {
      items.append(NessieMenuItem(docsText("action.uploadNewVersion"), icon: .upload) { picking = true })
    }
    if tables, DocsAPI.isImportable(page.title) {
      items.append(NessieMenuItem(docsText("action.makeTable"), icon: .database) {
        navigate(DocsAPI.tableImportAddress(page))
      })
    }
    if let version = pin == nil ? page.latestVersion : pinned, let format = DocsAPI.batchFormat(page.title) {
      items.append(NessieMenuItem(docsText("action.processRows"), icon: .rows) {
        navigate(DocsAPI.batchJobAddress(page, version: version, format: format))
      })
    }
    let tell = { navigate(DocsAPI.tellAgentAddress(page)) }
    return items + page.rowActions(writable: writable, tell: mayTell ? tell : nil) { request = $0 }
  }

  @ViewBuilder private func actions(_ version: DocsVersion) -> some View {
    VStack(spacing: NessieSpace.s8) {
      if let played {
        MediaFileView(
          api: api,
          file: MediaFile(name: page.title, kind: played, place: .server(DocsAPI.downloadPath(page, version))))
      } else if kind == .other {
        NessieButton(
          docsText("action.open"), icon: .eye, variant: .primary, fullWidth: true, isLoading: busy
        ) { Task { await fetch(version) { preview = $0 } } }
      }
      NessieButton(docsText("action.download"), icon: .download, fullWidth: true, isLoading: busy) {
        Task { await fetch(version) { shared = DocsSharedFile(url: $0) } }
      }
    }
    .nessiePageMargin()
  }

  @ViewBuilder private func content(_ version: DocsVersion) -> some View {
    switch kind {
    case .archive:
      DocsArchiveSection(api: api, page: page, version: version, writable: writable, extracted: changed)
    case .web:
      if isDrawnWeb {
        DocsWebView(
          api: api, page: page, version: version, writable: writable && DocsFileNames.isEditableWeb(page),
          code: $code, presence: presence, live: live, waits: turn.question != nil, navigate: navigate,
          changed: changed
        )
        .id(page.id)
      } else {
        DocsSourceView(api: api, page: page, version: version)
      }
    case .drawing:
      DocsDrawingView(api: api, page: page, version: version)
    case .markdown:
      Group {
        if let markdown {
          DocsBlocksView(blocks: markdown.blocks, api: api, open: follow).nessiePageMargin()
        } else {
          NessieSkeleton(.detail)
        }
      }
      .task(id: version.id) { await read(version) }
    case .other:
      EmptyView()
    }
  }

  private func follow(_ destination: DocsDestination) {
    switch destination {
    case .address(let address): navigate(address)
    case .createPage(let title): create(title)
    }
  }

  /// The version the address names, with its draft revision, so a draft that has since changed is not shown.
  @MainActor private func readPin() async {
    guard let pin else { return }
    do {
      pinned = try await DocsAPI.version(api, pageID: page.id, pin: pin)
      pinFailed = false
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      pinned = nil
      pinFailed = true
    }
  }

  @MainActor private func allow() async {
    // One saved version is only read, never changed.
    guard pin == nil else { return }
    do {
      writable = try await DocsAPI.canEdit(api, page: page)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      toast = NessieToast(reason(error, "error.documentLoad"))
    }
  }

  @MainActor private func fetch(_ version: DocsVersion, then use: (URL) -> Void) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      let url = try await DocsAPI.download(api, page: page, version: version)
      folders.append(url.deletingLastPathComponent())
      use(url)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      toast = NessieToast(reason(error, "error.fileLoad"))
    }
  }

  @MainActor private func read(_ version: DocsVersion) async {
    do {
      let url = try await DocsAPI.download(api, page: page, version: version)
      defer { DocsFiles.remove(url.deletingLastPathComponent()) }
      let text = try String(contentsOf: url, encoding: .utf8)
      markdown = await Task.detached(priority: .userInitiated) { DocsContent.read(text) }.value
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      markdown = .empty
      toast = NessieToast(reason(error, "error.fileLoad"))
    }
  }

  @MainActor private func replace(_ result: Result<URL, Error>) async {
    do {
      let file = try DocsPickedFile(copying: result.get())
      defer { file.discard() }
      busy = true
      defer { busy = false }
      try await DocsAPI.uploadVersion(api, page: page, file: file)
      markdown = nil
      changed()
      toast = NessieToast(docsText("toast.saved"))
    } catch {
      toast = NessieToast(reason(error, "error.versionUpload"))
    }
  }

  private func reason(_ error: Error, _ fallback: String) -> String {
    (error as? ChatFailure)?.message ?? docsText(fallback)
  }

  private func clean() {
    // A viewer or share sheet standing over this screen still reads the files.
    guard preview == nil, shared == nil else { return }
    folders.forEach(DocsFiles.remove)
    folders = []
  }
}
