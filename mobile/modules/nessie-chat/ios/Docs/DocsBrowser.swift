import NessieUI
import SwiftUI

/// The pages of a space, or of one folder in it: where `/knowledge-base/spaces/*` and `/projects/*/docs*` land.
struct DocsBrowser: View {
  let api: ChatAPI
  let owner: DocsOwner
  /// Nil at the top of a space.
  var folder: DocsPage?
  let navigate: (String) -> Void

  @State private var phase: NessieLoadPhase<DocsListing> = .loading
  @State private var query = ""
  @ObservedObject private var queue: DocsUploadQueue
  @State private var revision = 0
  /// The project's spaces other than the one shown.
  @State private var otherSpaces: [ChatValue] = []
  @State private var spacesFailed = false
  @State private var reviews: [String: DocsReview] = [:]
  @State private var reviewFailure: String?
  @State private var moveFailure: String?
  /// Set while several rows are being picked.
  @State private var selection: Set<String>?
  @State private var request: DocsRequest?
  @State private var sharing = false
  @State private var settings = false
  @State private var sorting = false
  /// Only the agent drafts waiting for a person.
  @State private var needsReview = false
  @State private var mayTell = false
  @State private var tables = false
  @AppStorage("nessie.docs.sort") private var sort = "name"
  @Environment(\.dismiss) private var dismiss

  init(api: ChatAPI, owner: DocsOwner, folder: DocsPage? = nil, navigate: @escaping (String) -> Void) {
    self.api = api
    self.owner = owner
    self.folder = folder
    self.navigate = navigate
    queue = DocsUploadQueue.shared(api: api, folder: folder?.id ?? "\(owner)")
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: refresh) {
      if let projectID = owner.projectID, folder == nil { projectDoorways(projectID) }
      NessieSearchField(text: $query, placeholder: projectsText("search.title"))
        .nessiePageMargin()
      DocsUploadSection(queue: queue)
      if let projectID = owner.projectID, folder == nil, needle.isEmpty, selection == nil {
        otherFolders(projectID)
      }
      if let reviewFailure { NessieNotice(reviewFailure, tone: .warning).nessiePageMargin() }
      if let moveFailure {
        NessieNotice(moveFailure, tone: .warning, onDismiss: { self.moveFailure = nil }).nessiePageMargin()
      }
      if let listing, !needle.isEmpty {
        DocsSearchResults(api: api, spaceID: listing.spaceID, query: needle) { open($0, in: listing) }
      } else if let listing, selection != nil {
        DocsSelectionBar(
          rows: rows(of: listing), selection: chosen, writable: listing.writable, ask: { request = $0 },
          done: { selection = nil })
      }
      if needle.isEmpty || listing == nil {
        NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: listed)
      }
    }
    .background { shortcuts }
    .modifier(DocsFileDrop(receive: receiver, failed: { moveFailure = $0 }))
    .navigationTitle(title)
    .modifier(DocsCreate(
      api: api, owner: owner, listing: listing, folder: folder, queue: queue, navigate: navigate,
      extra: menu, changed: { revision += 1 }))
    .modifier(DocsActions(api: api, request: $request, navigate: navigate, changed: changed))
    .modifier(DocsFolderSheets(
      api: api, folder: folder, spaceID: listing?.spaceID ?? "", sharing: $sharing, settings: $settings,
      navigate: navigate, changed: { revision += 1 }, deleted: { dismiss() }))
    .modifier(DocsSortSheet(isPresented: $sorting, stored: $sort))
    .task(id: revision) { await reload() }
    .task { tables = await DocsAPI.tablesEnabled(api) }
    .task(id: folder?.spaceID ?? "") {
      if let folder { mayTell = await DocsAPI.mayTellAgents(api, spaceID: folder.spaceID) }
    }
    .modifier(ClientsInboxLive(
      api: api, key: "docs:\(owner):\(folder?.id ?? "")", interval: 60, events: ["directory.updated"]
    ) { await reload() })
    .onChange(of: queue.arrived) { revision += 1 }
  }

  private var listing: DocsListing? {
    if case .loaded(let listing) = phase { return listing }
    return nil
  }

  private var chosen: Binding<Set<String>> {
    Binding(get: { selection ?? [] }, set: { selection = $0 })
  }

  private var menu: [NessieMenuItem] {
    guard let listing else { return [] }
    let tell = folder.map { folder in { navigate(DocsAPI.tellAgentAddress(folder)) } }
    var items = folder?.rowActions(writable: listing.writable, tell: mayTell ? tell : nil) { request = $0 } ?? []
    items += doorways(listing)
    if folder != nil {
      items.insert(NessieMenuItem(docsText("share.menu"), icon: .share) { sharing = true }, at: 0)
    } else {
      items += spaceItems(listing)
    }
    if !rows(of: listing).isEmpty {
      items.append(NessieMenuItem(docsText("action.select"), icon: .checklist) { selection = [] })
      let label = docsText("sort.label", ["sort": DocsSort(sort).key.label])
      items.append(NessieMenuItem(label, icon: .list) { sorting = true })
    }
    let drafts = listing.children(of: folder?.id).filter(\.isAgentDraft).count
    if drafts > 0 || needsReview {
      let label = docsText("review.needs", ["count": String(drafts)])
      items.append(NessieMenuItem(label, icon: needsReview ? .check : .eye) { needsReview.toggle() })
    }
    return items
  }

  /// What the top of a space offers about the space itself.
  private func spaceItems(_ listing: DocsListing) -> [NessieMenuItem] {
    let manages = listing.writable || listing.manageable
    var items = [
      NessieMenuItem(docsText("share.menu"), icon: .share) {
        request = .spaceAccess(id: listing.spaceID, settings: manages)
      },
      NessieMenuItem(docsText("info.title"), icon: .info) {
        request = .spaceInfo(id: listing.spaceID, name: listing.name)
      }
    ]
    if manages { items.append(NessieMenuItem(docsText("space.settings"), icon: .settings) { settings = true }) }
    return items
  }

  /// The ticket a task folder belongs to, and the project of a space reached from outside it.
  private func doorways(_ listing: DocsListing) -> [NessieMenuItem] {
    guard !listing.projectID.isEmpty else { return [] }
    let project = "/projects/" + ClientsLink.segment(listing.projectID)
    let task = folder?.value["metadata"]["taskId"].text ?? ""
    if !task.isEmpty {
      return [NessieMenuItem(docsText("action.openTicket"), icon: .arrowUpRight) {
        navigate(project + "/board?task=" + ClientsLink.segment(task))
      }]
    }
    guard folder == nil, owner.projectID == nil else { return [] }
    return [NessieMenuItem(docsText("action.openProject"), icon: .arrowUpRight) { navigate(project) }]
  }

  private var needle: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

  private func rows(of listing: DocsListing) -> [DocsPage] {
    let rows = DocsSort(sort).arrange(listing.children(of: folder?.id))
    return needsReview ? rows.filter(\.isAgentDraft) : rows
  }

  /// A found page inside this space keeps the address of its folders.
  private func open(_ found: ChatValue, in listing: DocsListing) {
    if let page = listing.pages.first(where: { $0.id == found.id }) {
      navigate(owner.address(spaceID: listing.spaceID, chain: listing.chain(to: page)))
    } else {
      navigate(DocsLinks.address(found.id))
    }
  }

  /// The folder this screen shows may be what was deleted or moved away; then there is nothing left to show.
  private func changed(_ gone: Bool) {
    let shownFolderLeft = gone && selection == nil && folder != nil
    selection = nil
    if shownFolderLeft { dismiss() } else { revision += 1 }
  }

  private var title: String {
    if let folder { return folder.title }
    if case .loaded(let listing) = phase, !listing.name.isEmpty { return listing.name }
    return projectsText("navigation.tileLabels.docs")
  }

  @ViewBuilder private func projectDoorways(_ projectID: String) -> some View {
    ProjectSectionTabs(projectID: projectID, active: .docs, navigate: navigate)
    if tables {
      NessieSection {
        NessieListRow(
          projectsText("tables.title"), leading: .icon(.database, tone: .info), accessory: .chevron
        ) { navigate(ProjectsRoute.project(projectID, tab: "docs") + "/tables") }
      }
    }
  }

  @ViewBuilder private func otherFolders(_ projectID: String) -> some View {
    if spacesFailed {
      NessieNotice(projectsText("knowledge.couldNotLoadYourDocumentSpaces"), tone: .warning).nessiePageMargin()
    }
    if !otherSpaces.isEmpty {
      NessieSection(docsText("home.otherProjectFolders")) {
        ForEach(otherSpaces, id: \.id) { space in
          NessieListRow(space["name"].text, leading: .icon(.folder, tone: .accent), accessory: .chevron) {
            navigate(DocsOwner.projectSpace(projectID, space.id).address(spaceID: space.id, chain: []))
          }
        }
      }
    }
  }

  @MainActor private func readOtherSpaces(_ projectID: String, shown: String) async {
    do {
      let found = try await DocsAPI.everyRow(api, "/api/v1/knowledge/spaces", ["projectId": projectID])
      guard !Task.isCancelled, api.isActive else { return }
      otherSpaces = found.filter { $0.id != shown }
        .sorted { $0["name"].text.localizedStandardCompare($1["name"].text) == .orderedAscending }
      spacesFailed = false
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if DocsAPI.withdrawn(error) { otherSpaces = [] }
      spacesFailed = true
    }
  }

  @ViewBuilder private func listed(_ listing: DocsListing) -> some View {
    let rows = rows(of: listing)
    if rows.isEmpty {
      NessieEmptyState(projectsText("knowledge.emptyList"), icon: .document)
    } else {
      NessieSection(title) {
        ForEach(rows, id: \.id) { page in
          NessieListRow(
            page.title.isEmpty ? projectsText("common.activity.untitled") : page.title,
            subtitle: docsDetails(
              DevTime.relative(page.updatedAt), DocsBadges.details(page.value), reviews[page.id]?.label),
            leading: .icon(page.icon, tone: page.kind == "folder" ? .accent : .info),
            accessory: accessory(page),
            isSelected: selection?.contains(page.id) == true
          ) { tap(page, in: listing) }
          .modifier(DocsRowGestures(
            page: page, writable: listing.writable, menu: rowMenu(page, in: listing),
            drop: { id in Task { await move(id, into: page, listing: listing) } }))
        }
      }
    }
  }

  private func rowMenu(_ page: DocsPage, in listing: DocsListing) -> [NessieMenuItem] {
    let open = NessieMenuItem(docsText("action.open"), icon: .eye) {
      navigate(owner.address(spaceID: listing.spaceID, chain: listing.chain(to: page)))
    }
    return [open] + page.rowActions(writable: listing.writable) { request = $0 }
  }

  private var receiver: (([URL]) throws -> Void)? {
    guard let listing, listing.writable else { return nil }
    return { urls in try queue.add(urls, api: api, spaceID: listing.spaceID, parentID: folder?.id) }
  }

  /// The shortcuts act on the picked rows, as the web's act on the selected ones.
  @ViewBuilder private var shortcuts: some View {
    if let listing, needle.isEmpty {
      let shown = rows(of: listing)
      let picked = shown.filter { selection?.contains($0.id) == true }
      let single = picked.count == 1 ? picked.first : nil
      DocsShortcut(
        title: docsText("action.selectAll"), key: "a",
        action: shown.isEmpty ? nil : { selection = Set(shown.map(\.id)) })
      DocsShortcut(
        title: docsText("action.open"), key: .return, modifiers: [],
        action: single.map { page in
          { navigate(owner.address(spaceID: listing.spaceID, chain: listing.chain(to: page))) }
        })
      DocsShortcut(title: docsText("info.title"), key: "i", action: single.map { page in { request = .info(page) } })
      DocsShortcut(
        title: docsText("action.delete"), key: .delete,
        action: picked.isEmpty || !listing.writable ? nil : { request = .delete(picked) })
      DocsShortcut(
        title: docsText("action.done"), key: .escape, modifiers: [],
        action: selection == nil ? nil : { selection = nil })
    }
  }

  /// A dragged row dropped on a folder: a move inside this space.
  @MainActor private func move(_ id: String, into folder: DocsPage, listing: DocsListing) async {
    guard let page = listing.pages.first(where: { $0.id == id }), id != folder.id else { return }
    do {
      try await DocsAPI.move(api, page: page, parentID: folder.id)
      moveFailure = nil
      selection = nil
      revision += 1
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      moveFailure = DocsAPI.moveRefusal(error)
    }
  }

  private func accessory(_ page: DocsPage) -> NessieRowAccessory {
    guard let selection else { return DocsBadges.accessory(page.value) ?? .chevron }
    return selection.contains(page.id) ? .check : .none
  }

  private func tap(_ page: DocsPage, in listing: DocsListing) {
    guard var picked = selection else {
      navigate(owner.address(spaceID: listing.spaceID, chain: listing.chain(to: page)))
      return
    }
    if picked.remove(page.id) == nil { picked.insert(page.id) }
    selection = picked
  }

  @MainActor private func review(_ listing: DocsListing) async {
    do {
      let found = try await DocsAPI.reviews(api, spaceID: listing.spaceID, pages: rows(of: listing))
      guard !Task.isCancelled, api.isActive else { return }
      reviews = found
      reviewFailure = nil
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      reviewFailure = (error as? ChatFailure)?.message ?? docsText("error.documentLoad")
    }
  }

  /// A pull asks the server, not the few seconds of memory behind a read.
  @MainActor private func refresh() async {
    api.noteMutation()
    await reload()
  }

  @MainActor private func reload() async {
    if case .loaded = phase {
    } else if let cached = DocsAPI.cachedListing(api, owner: owner, folder: folder) {
      phase = .loaded(cached)
    } else {
      phase = .loading
    }
    do {
      let listing = try await DocsAPI.listing(api, owner: owner, folder: folder)
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(listing)
      if let projectID = owner.projectID, folder == nil { await readOtherSpaces(projectID, shown: listing.spaceID) }
      if let projectID = owner.projectID {
        await projectsClearAttention(api: api, projectID: projectID, kind: .knowledge)
      }
      await review(listing)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase, !DocsAPI.withdrawn(error) { return }
      phase = .failed((error as? ChatFailure)?.message ?? projectsText("knowledge.couldNotLoadTheseDocuments"))
    }
  }
}
