import NessieUI
import SwiftUI

/// `/knowledge-base*` — Native Knowledge home, Latest, Shared with me, Agents, Spaces, and Team Tables.
struct KnowledgeBaseNativePage: View {
  let api: ChatAPI
  let route: ProjectsRoute
  let navigate: (String) -> Void

  var body: some View {
    let sub = route.parts.count >= 2 ? route.value(1) : ""
    switch sub {
    case "latest":
      KnowledgeVirtualListPage(
        api: api, title: projectsText("knowledge.latest"),
        endpoint: "/api/v1/knowledge/latest", emptyKey: "knowledge.emptyLatest")
    case "shared-with-me":
      KnowledgeVirtualListPage(
        api: api, title: projectsText("knowledge.sharedWithMe"),
        endpoint: "/api/v1/knowledge/shared-with-me", emptyKey: "knowledge.emptyShared")
    case "agents":
      if route.parts.count >= 3 {
        KnowledgeSpaceDetailPage(api: api, spaceID: route.value(2), isAgent: true, navigate: navigate)
      } else {
        KnowledgeAgentsListPage(api: api, navigate: navigate)
      }
    case "spaces":
      KnowledgeSpaceDetailPage(api: api, spaceID: route.value(2), isAgent: false, navigate: navigate)
    case "tables":
      let tid = route.parts.count >= 3 && route.value(2) != "deleted" && route.value(2) != "import"
        ? route.value(2) : nil
      let rid = route.parts.count >= 5 ? route.value(4) : nil
      ProjectTablesPage(api: api, projectID: "", tableID: tid, rowID: rid, navigate: navigate)
    case "views":
      ProjectTablesPage(api: api, projectID: "", tableID: nil, rowID: nil, navigate: navigate)
    default:
      KnowledgeHomePage(api: api, navigate: navigate)
    }
  }
}

struct KnowledgeHomePage: View {
  /// Nil until the app has its session: the links and the rows it kept need none.
  let api: ChatAPI?
  let keep: (ChatValue) -> Void
  let navigate: (String) -> Void

  @State private var spaces: ChatValue?
  @State private var failed = false
  @State private var showCreate = false
  @State private var newName = ""
  @State private var saving = false
  @State private var toast: NessieToast?
  @State private var revision = 0

  init(
    api: ChatAPI?, kept: ChatValue? = nil, keep: @escaping (ChatValue) -> Void = { _ in },
    navigate: @escaping (String) -> Void
  ) {
    self.api = api
    self.keep = keep
    self.navigate = navigate
    _spaces = State(initialValue: kept)
  }

  /// A read that fails leaves the rows that are up.
  private var phase: NessieLoadPhase<[ChatValue]> {
    if let spaces { return .loaded(spaces.items) }
    return failed ? .failed(projectsText("knowledge.couldNotLoadYourDocumentSpaces")) : .loading
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      NessieSection {
        NessieListRow(
          projectsText("knowledge.latest"), leading: .icon(.clock, tone: .accent), accessory: .chevron
        ) { navigate("/knowledge-base/latest") }
        NessieListRow(
          projectsText("knowledge.sharedWithMe"), leading: .icon(.contacts, tone: .info), accessory: .chevron
        ) { navigate("/knowledge-base/shared-with-me") }
        NessieListRow(
          projectsText("knowledge.agents"), leading: .icon(.bot, tone: .accent), accessory: .chevron
        ) { navigate("/knowledge-base/agents") }
        NessieListRow(
          projectsText("tables.list.label"), leading: .icon(.database, tone: .accent), accessory: .chevron
        ) { navigate("/knowledge-base/tables") }
      }
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { spaces in
        NessieSection(projectsText("navigation.tileLabels.docs")) {
          if spaces.isEmpty {
            NessieEmptyState(projectsText("knowledge.empty"), icon: .folder)
          } else {
            ForEach(spaces, id: \.id) { space in
              NessieListRow(
                space["name"].text,
                subtitle: space["description"].text.isEmpty ? nil : space["description"].text,
                leading: .icon(.folder, tone: .accent),
                accessory: .chevron
              ) { navigate("/knowledge-base/spaces/" + ClientsLink.segment(space.id)) }
            }
          }
        }
      })
    }
    .overlay(alignment: .bottomTrailing) {
      NessieFAB(.plus, label: projectsText("shell.create.title")) {
        newName = ""
        showCreate = true
      }
      .padding(NessieSpace.s16)
    }
    .sectionTitle(projectsText("navigation.tileLabels.docs"))
    .nessieSheet(
      projectsText("shell.create.title"),
      isPresented: $showCreate,
      size: .medium,
      confirm: NessieSheetAction(
        projectsText("shell.create.title"),
        disabled: api == nil || newName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || saving,
        isLoading: saving
      ) { Task { await createSpace() } }
    ) {
      NessieFormField(projectsText("createDialog.name"), isRequired: true) {
        NessieTextField(projectsText("createDialog.namePlaceholder"), text: $newName)
      }
      .nessiePageMargin()
    }
    .nessieToast($toast)
    .task(id: SectionReadKey(api, revision)) { await reload() }
  }

  @MainActor private func reload() async {
    guard let api else { return }
    failed = false
    do {
      let found = try await api.get("/api/v1/knowledge/spaces?includePersonal=true").items
      guard !Task.isCancelled, api.isActive else { return }
      let shown = ChatValue.array(found.map { $0.only(["id", "name", "description"]) })
      spaces = shown
      keep(shown)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      failed = true
    }
  }

  private func createSpace() async {
    let trimmed = newName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let api, !trimmed.isEmpty, !saving else { return }
    saving = true
    defer { saving = false }
    do {
      let created = try await api.get("/api/v1/knowledge/spaces", "POST", ["name": trimmed])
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

  @State private var phase: NessieLoadPhase<[ChatValue]> = .loading
  @State private var openPage: DocSheetItem?
  @State private var revision = 0

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { rows in
        NessieSection(title) {
          if rows.isEmpty {
            NessieEmptyState(projectsText(emptyKey), icon: .document)
          } else {
            ForEach(rows, id: \.id) { row in
              let pageID = row["pageId"].text.isEmpty ? row.id : row["pageId"].text
              NessieListRow(
                row["title"].text.isEmpty ? projectsText("common.activity.untitled") : row["title"].text,
                subtitle: projectsDetails(row["spaceName"].text, DevTime.relative(row["updatedAt"].text)),
                leading: .icon(.fileText, tone: .info),
                accessory: .chevron
              ) { Task { await openDocument(pageID) } }
            }
          }
        }
      })
    }
    .navigationTitle(title)
    .sheet(item: $openPage) { item in
      DocumentReaderSheet(api: api, page: item.page) {
        openPage = nil
        revision += 1
      }
    }
    .task(id: revision) { await reload() }
  }

  @MainActor private func reload() async {
    if case .loaded = phase {} else { phase = .loading }
    do {
      let rows = try await api.get(endpoint).items
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(rows)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      phase = .failed(projectsText("knowledge.couldNotLoadYourDocuments"))
    }
  }

  private func openDocument(_ pageID: String) async {
    if let full = try? await api.get("/api/v1/knowledge/pages/" + ClientsLink.segment(pageID)) {
      openPage = DocSheetItem(id: full.id, page: full)
    }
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
            ForEach(agents, id: \.id) { agent in
              let sid = agent["spaceId"].text.isEmpty ? agent.id : agent["spaceId"].text
              NessieListRow(
                agent["name"].text,
                leading: .icon(.bot, tone: .accent),
                accessory: .chevron
              ) { navigate("/knowledge-base/spaces/" + ClientsLink.segment(sid)) }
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
      let root = try await api.get("/api/v1/knowledge/root")
      let agents = root["agents"].items.isEmpty ? root["agentSpaces"].items : root["agents"].items
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(agents)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      phase = .failed(projectsText("knowledge.agentsLoadError"))
    }
  }
}

private struct KnowledgeSpaceDetailPage: View {
  let api: ChatAPI
  let spaceID: String
  let isAgent: Bool
  let navigate: (String) -> Void

  @State private var phase: NessieLoadPhase<SpaceDetail> = .loading
  @State private var query = ""
  @State private var openPage: DocSheetItem?
  @State private var revision = 0

  struct SpaceDetail {
    let name: String
    let pages: [ChatValue]
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      NessieSearchField(text: $query, placeholder: projectsText("search.title"))
        .nessiePageMargin()
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { detail in
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let rows = needle.isEmpty
          ? detail.pages
          : detail.pages.filter { $0["title"].text.lowercased().contains(needle) }
        NessieSection(detail.name) {
          if rows.isEmpty {
            NessieEmptyState(projectsText("knowledge.emptyList"), icon: .document)
          } else {
            ForEach(rows, id: \.id) { page in
              let isFolder = page["kind"].text == "folder"
              NessieListRow(
                page["title"].text.isEmpty ? projectsText("common.activity.untitled") : page["title"].text,
                subtitle: DevTime.relative(page["updatedAt"].text),
                leading: .icon(isFolder ? .folder : .fileText, tone: isFolder ? .accent : .info),
                accessory: .chevron
              ) { Task { await openDocument(page.id) } }
            }
          }
        }
      })
    }
    .navigationTitle(navTitle)
    .sheet(item: $openPage) { item in
      DocumentReaderSheet(api: api, page: item.page) {
        openPage = nil
        revision += 1
      }
    }
    .task(id: revision) { await reload() }
  }

  private var navTitle: String {
    if case .loaded(let detail) = phase, !detail.name.isEmpty { return detail.name }
    return projectsText("navigation.tileLabels.docs")
  }

  @MainActor private func reload() async {
    if case .loaded = phase {} else { phase = .loading }
    do {
      let seg = ClientsLink.segment(spaceID)
      let space = try? await api.get("/api/v1/knowledge/spaces/" + seg)
      let pages = try await api.get("/api/v1/knowledge/spaces/" + seg + "/page-summaries").items
      guard !Task.isCancelled, api.isActive else { return }
      let fallback = isAgent ? projectsText("knowledge.agents") : projectsText("navigation.tileLabels.docs")
      let name = space?["name"].text ?? ""
      phase = .loaded(SpaceDetail(name: name.isEmpty ? fallback : name, pages: pages))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      phase = .failed(projectsText("knowledge.couldNotLoadTheseDocuments"))
    }
  }

  private func openDocument(_ pageID: String) async {
    if let full = try? await api.get("/api/v1/knowledge/pages/" + ClientsLink.segment(pageID)) {
      openPage = DocSheetItem(id: full.id, page: full)
    }
  }
}
