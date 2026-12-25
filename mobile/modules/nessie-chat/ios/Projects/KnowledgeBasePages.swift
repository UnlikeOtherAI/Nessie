import NessieUI
import SwiftUI

/// `/knowledge-base*` — Native Knowledge home, Latest, Shared with me, Agents, Spaces, and Team Tables.
struct KnowledgeBaseNativePage: View {
  let api: ChatAPI
  let route: ProjectsRoute
  let navigate: (String) -> Void
  let signOut: () -> Void

  var body: some View {
    if route.parts.count >= 2, route.value(1) == "tables" {
      let tid = route.parts.count >= 3 ? route.value(2) : nil
      let rid = route.parts.count >= 5 ? route.value(4) : nil
      ProjectTablesPage(
        api: api, projectID: nil, tableID: tid, rowID: rid, view: route.query["view"],
        importLink: TableImportLink(query: route.query), opensCreate: route.query["create"] == "1",
        navigate: navigate)
    } else {
      documents(DocsPlace.of(route.path))
    }
  }

  @ViewBuilder private func documents(_ place: DocsPlace?) -> some View {
    switch place {
    case .home: KnowledgeHomePage(api: api, navigate: navigate)
    case .latest:
      KnowledgeVirtualListPage(
        api: api, title: projectsText("knowledge.latest"),
        endpoint: "/api/v1/knowledge/latest", emptyKey: "knowledge.emptyLatest", navigate: navigate)
    case .sharedWithMe:
      KnowledgeVirtualListPage(
        api: api, title: projectsText("knowledge.sharedWithMe"),
        endpoint: "/api/v1/knowledge/shared-with-me", emptyKey: "knowledge.emptyShared", navigate: navigate)
    case .agents: KnowledgeAgentsListPage(api: api, navigate: navigate)
    case .view("deep-water-research"):
      ResearchListPage(api: api, initialRunID: route.query["research"], navigate: navigate, signOut: signOut)
    default: DocsPlaceScreen(api: api, place: place, address: route.path, navigate: navigate)
    }
  }
}

private struct KnowledgeHomePage: View {
  let api: ChatAPI
  let navigate: (String) -> Void

  /// The root column the web draws: unpaged, so no folder is ever out of reach.
  @State private var phase: NessieLoadPhase<ChatValue> = .loading
  @State private var showCreate = false
  @State private var newName = ""
  /// Who the new space is for; the web starts at private.
  @State private var visibility = "private"
  @State private var tables = false
  @State private var saving = false
  @State private var toast: NessieToast?
  @State private var revision = 0
  @State private var query = ""

  private var needle: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: refresh) {
      NessieSearchField(text: $query, placeholder: projectsText("search.title"))
        .nessiePageMargin()
      if needle.isEmpty {
        places
      } else {
        DocsSearchResults(api: api, query: needle) { navigate(DocsLinks.address($0.id)) }
      }
    }
    .nessieFloating {
      NessieFAB(.plus, label: projectsText("shell.create.title")) {
        newName = ""
        visibility = "private"
        showCreate = true
      }
    }
    .navigationTitle(projectsText("navigation.tileLabels.docs"))
    .nessieSheet(
      projectsText("shell.create.title"),
      isPresented: $showCreate,
      size: .large,
      confirm: NessieSheetAction(
        projectsText("shell.create.title"),
        disabled: newName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || saving,
        isLoading: saving
      ) { Task { await createSpace() } }
    ) {
      NessieFormField(projectsText("createDialog.name"), isRequired: true) {
        NessieTextField(projectsText("createDialog.namePlaceholder"), text: $newName)
      }
      .nessiePageMargin()
      NessieSection(docsText("space.visibility")) {
        ForEach(["private", "channel", "team", "project", "organization"], id: \.self) { value in
          NessieChoiceRow(
            docsText("space.visibility." + value), detail: docsText("space.visibilityDetail." + value),
            isSelected: visibility == value
          ) { visibility = value }
        }
      }
    }
    .nessieToast($toast)
    .task { tables = await DocsAPI.tablesEnabled(api) }
    .task(id: revision) { await reload() }
    .modifier(ClientsInboxLive(api: api, key: "docs:home", interval: 60, events: ["directory.updated"]) {
      await reload()
    })
  }

  @ViewBuilder private var places: some View {
    DocsSyncChip(api: api, navigate: navigate)
    DocsStorageRow(api: api)
    NessieSection {
      NessieListRow(
        projectsText("knowledge.latest"), leading: .icon(.clock, tone: .accent), accessory: .chevron
      ) { navigate("/knowledge-base/latest") }
      NessieListRow(
        projectsText("knowledge.sharedWithMe"), leading: .icon(.contacts, tone: .info), accessory: .chevron
      ) { navigate("/knowledge-base/shared-with-me") }
      if case .loaded(let root) = phase, !root["myDocuments"]["spaceId"].text.isEmpty {
        spaceRow(root["myDocuments"], docsText("home.myDocuments"), icon: .home)
      }
      NessieListRow(
        projectsText("knowledge.agents"), leading: .icon(.bot, tone: .accent), accessory: .chevron
      ) { navigate("/knowledge-base/agents") }
      if tables {
        NessieListRow(
          projectsText("tables.list.label"), leading: .icon(.database, tone: .accent), accessory: .chevron
        ) { navigate("/knowledge-base/tables") }
      }
      NessieListRow(
        L("Research"), leading: .icon(.search, tone: .accent), accessory: .chevron
      ) { navigate("/knowledge-base/views/deep-water-research") }
    }
    NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: folders)
  }

  /// Every project's Documents, then the shared folders. A project's other folders are among the shared ones.
  @ViewBuilder private func folders(_ root: ChatValue) -> some View {
    let projects = root["projects"].items
    if !projects.isEmpty {
      NessieSection(docsText("home.projects")) {
        ForEach(projects, id: \.projectKey) { project in
          spaceRow(project["space"], project["projectName"].text, icon: .folder)
        }
      }
    }
    NessieSection(docsText("home.spaces")) {
      let shared = root["shared"].items
      if shared.isEmpty {
        NessieEmptyState(projectsText("knowledge.empty"), icon: .folder)
      } else {
        ForEach(shared, id: \.homeSpaceID) { space in
          spaceRow(space, space["name"].text, icon: .folder)
        }
      }
    }
    if root["sharedTruncated"].yes {
      NessieNotice(docsText("home.moreFolders"), tone: .info).nessiePageMargin()
    }
  }

  private func spaceRow(_ space: ChatValue, _ title: String, icon: NessieIconName) -> some View {
    NessieListRow(title, leading: .icon(icon, tone: .accent), accessory: .chevron) {
      navigate("/knowledge-base/spaces/" + ClientsLink.segment(space["spaceId"].text))
    }
  }

  @MainActor private func refresh() async {
    api.noteMutation()
    await reload()
  }

  @MainActor private func reload() async {
    let path = "/api/v1/knowledge/root"
    if case .loaded = phase {
    } else if let cached = api.cachedGet(path) {
      phase = .loaded(cached)
    } else {
      phase = .loading
    }
    do {
      let root = try await api.get(path)
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(root)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase, !DocsAPI.withdrawn(error) { return }
      phase = .failed(projectsText("knowledge.couldNotLoadYourDocumentSpaces"))
    }
  }

  private func createSpace() async {
    let trimmed = newName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, !saving else { return }
    saving = true
    defer { saving = false }
    do {
      let created = try await api.get("/api/v1/knowledge/spaces", "POST", ["name": trimmed, "visibility": visibility])
      showCreate = false
      toast = NessieToast(projectsText("boardSettings.saved"))
      revision += 1
      if !created.id.isEmpty { navigate("/knowledge-base/spaces/" + ClientsLink.segment(created.id)) }
    } catch {
      toast = NessieToast(projectsText("common.forms.actionFailed"))
    }
  }
}

private struct KnowledgeVirtualListPage: View {
  let api: ChatAPI
  let title: String
  let endpoint: String
  let emptyKey: String
  let navigate: (String) -> Void

  @State private var phase: NessieLoadPhase<[ChatValue]> = .loading
  /// Rows of the pages a person asked for after the first.
  @State private var further: [ChatValue] = []
  @State private var next: String?
  @State private var paging: NessiePagingState = .finished
  @State private var revision = 0

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: refresh) {
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: listed)
    }
    .navigationTitle(title)
    .task(id: revision) { await reload() }
    .modifier(ClientsInboxLive(api: api, key: endpoint, interval: 60, events: ["directory.updated"]) {
      await reload()
    })
  }

  @ViewBuilder private func listed(_ first: [ChatValue]) -> some View {
    let shown = Set(first.map(\.id))
    let rows = first + further.filter { !shown.contains($0.id) }
    NessieSection(title) {
      if rows.isEmpty {
        NessieEmptyState(projectsText(emptyKey), icon: .document)
      } else {
        ForEach(rows, id: \.id) { row in
          let pageID = row["pageId"].text.isEmpty ? row.id : row["pageId"].text
          NessieListRow(
            row["title"].text.isEmpty ? projectsText("common.activity.untitled") : row["title"].text,
            subtitle: docsDetails(
              row["home"]["spaceName"].text, DevTime.relative(row["updatedAt"].text), DocsBadges.details(row)),
            leading: .icon(.fileText, tone: .info),
            accessory: DocsBadges.accessory(row) ?? .chevron
          ) { navigate(address(row, pageID: pageID)) }
        }
      }
    }
    NessieLoadMore(paging, title: docsText("list.more")) { Task { await loadMore() } }
  }

  /// Where the row's page lives, so that leaving a folder lands where the page is kept.
  private func address(_ row: ChatValue, pageID: String) -> String {
    let home = row["home"]
    let spaceID = home["spaceId"].text
    guard !spaceID.isEmpty else { return DocsLinks.address(pageID) }
    let chain = home["parentPath"].items.map(\.id) + [pageID]
    return DocsOwner.space(spaceID).address(spaceID: spaceID, chain: chain)
  }

  /// A pull starts the list again from its first page.
  @MainActor private func refresh() async {
    api.noteMutation()
    further = []
    next = nil
    await reload()
  }

  @MainActor private func reload() async {
    if case .loaded = phase {
    } else if let cached = api.cachedGet(endpoint) {
      phase = .loaded(cached.items)
    } else {
      phase = .loading
    }
    do {
      let page = try await api.page(endpoint)
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(page["data"].items)
      if further.isEmpty { adopt(page["meta"]) }
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase, !DocsAPI.withdrawn(error) { return }
      further = []
      phase = .failed(projectsText("knowledge.couldNotLoadYourDocuments"))
    }
  }

  @MainActor private func loadMore() async {
    guard let cursor = next, paging != .loading else { return }
    paging = .loading
    do {
      let page = try await api.page(docsQuery(endpoint, ["cursor": cursor]))
      guard api.isActive, next == cursor else { return }
      further += page["data"].items
      adopt(page["meta"])
    } catch {
      guard api.isActive else { return }
      paging = .failed(projectsText("knowledge.couldNotLoadYourDocuments"))
    }
  }

  private func adopt(_ meta: ChatValue) {
    next = meta["hasMore"].yes && !meta["nextCursor"].text.isEmpty ? meta["nextCursor"].text : nil
    paging = next == nil ? .finished : .more
  }
}

private struct KnowledgeAgentsListPage: View {
  let api: ChatAPI
  let navigate: (String) -> Void
  @State private var phase: NessieLoadPhase<[ChatValue]> = .loading
  @State private var revision = 0

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { agents in
        NessieSection(projectsText("knowledge.agents")) {
          if agents.isEmpty {
            NessieEmptyState(projectsText("knowledge.empty"), icon: .bot)
          } else {
            ForEach(agents, id: \.homeSpaceID) { agent in
              NessieListRow(
                agent["name"].text,
                leading: .icon(.bot, tone: .accent),
                accessory: .chevron
              ) { navigate("/knowledge-base/agents/" + ClientsLink.segment(agent["ownerAgentId"].text)) }
            }
          }
        }
      })
    }
    .navigationTitle(projectsText("knowledge.agents"))
    .task(id: revision) { await reload() }
  }

  @MainActor private func reload() async {
    if case .loaded = phase {} else { phase = .loading }
    do {
      let agents = try await api.get("/api/v1/knowledge/root")["agentHomes"].items
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(agents)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      phase = .failed(projectsText("knowledge.agentsLoadError"))
    }
  }
}

private extension ChatValue {
  /// An agent home is named by its space; it carries no `id` of its own.
  var homeSpaceID: String { self["spaceId"].text }
  var projectKey: String { self["projectId"].text }
}
