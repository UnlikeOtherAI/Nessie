import NessieUI
import OSLog
import SwiftUI

/// Native Projects tab root (`/projects`): loads projects directly via the signed-in grant with
/// pull-to-refresh, inline Retry at the top on error, Starred / Active / Security / Archived groups,
/// `Browse all projects`, and a native New Project sheet.
struct ProjectsMenuPage: View {
  let api: ChatAPI
  let navigate: (String) -> Void

  @State private var projectsPhase: NessieLoadPhase<[ChatValue]>
  @State private var securityProjects: [ChatValue]
  @State private var securityLocked: Bool
  @State private var starredIDs: Set<String>
  /// The person's record last read or saved, which holds every star the next change writes back.
  @State private var me: ChatValue
  /// How many stars this page has saved. A record read before the newest of them is not adopted.
  @State private var starSaves = 0
  @State private var savingStar = false
  @State private var archivedExpanded = false
  @State private var showCreate = false
  @State private var newName = ""
  @State private var newVisibility = "public"
  @State private var creating = false
  @State private var createError: String?
  @State private var toast: NessieToast?
  @State private var revision = 0
  @State private var archiving: ChatValue?
  @State private var guest = true
  @State private var pictures: [String: Image] = [:]
  @State private var attention: [String: Int]

  init(api: ChatAPI, navigate: @escaping (String) -> Void) {
    self.api = api
    self.navigate = navigate
    if let cachedProjects = api.cachedGet("/api/v1/tasks/projects") {
      _projectsPhase = State(initialValue: .loaded(cachedProjects.items))
    } else {
      _projectsPhase = State(initialValue: .loading)
    }
    // A project's star is a preference of the person's, as on the web (`ProjectStars`).
    let cachedMe = api.cachedGet("/api/auth/me") ?? .null
    _me = State(initialValue: cachedMe)
    _starredIDs = State(initialValue: ProjectStars.ids(in: cachedMe))
    let cachedSummary = api.cachedGet("/api/v1/messaging/alerts/summary") ?? .null
    _attention = State(initialValue: projectsAttention(cachedSummary))
    if let cachedSec = api.cachedGet("/api/v1/integrations/deeptest/projects") {
      let locked = cachedSec["locked"].yes
      _securityLocked = State(initialValue: locked)
      _securityProjects = State(initialValue: locked ? cachedSec["waiting"].items : cachedSec["projects"].items)
    } else {
      _securityLocked = State(initialValue: false)
      _securityProjects = State(initialValue: [])
    }
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      NessieLoadState(projectsPhase, skeleton: .list, retry: { revision += 1 }, content: { allProjects in
        let active = allProjects.filter { $0["archivedAt"].text.isEmpty }
        let archived = allProjects.filter { !$0["archivedAt"].text.isEmpty }
        let starred = active.filter { starredIDs.contains($0.id) }
        let unstarred = active.filter { !starredIDs.contains($0.id) }

        if !starred.isEmpty {
          NessieSection(projectsText("shell.sidebar.starred")) {
            ForEach(starred, id: \.id) { projectRow($0) }
          }
        }

        NessieSection {
          if unstarred.isEmpty && starred.isEmpty && securityProjects.isEmpty {
            NessieEmptyState(
              projectsText("shell.projects.empty"),
              icon: .folder
            )
          } else {
            ForEach(unstarred, id: \.id) { projectRow($0) }
          }
          ForEach(securityProjects, id: \.id) { item in
            NessieListRow(
              item["name"].text,
              leading: .icon(.shieldAlert, tone: .warning),
              accessory: securityLocked ? .pill(projectsText("directory.protected"), tone: .warning) : .chevron,
              isEmphasized: true
            ) { navigate(ProjectsRoute.security(item.id)) }
          }
          NessieListRow(
            projectsText("shell.projects.browseAll"),
            leading: .icon(.folder),
            accessory: .chevron
          ) { navigate("/projects/directory") }
          if !guest {
            NessieListRow(
              projectsText("shell.projects.newProject"),
              leading: .icon(.plus, tone: .accent)
            ) {
              createError = nil
              newName = ""
              newVisibility = "public"
              showCreate = true
            }
          }
        }

        if !archived.isEmpty {
          NessieSectionHeader(
            projectsText("shell.projects.archived"),
            count: archived.count,
            isExpanded: $archivedExpanded
          )
          if archivedExpanded {
            NessieSection {
              ForEach(archived, id: \.id) { projectRow($0, archived: true) }
            }
          }
        }
      })
    }
    .navigationTitle(projectsText("shell.navigation.projects"))
    .nessieSheet(
      projectsText("createDialog.title"),
      isPresented: $showCreate,
      size: .medium,
      confirm: NessieSheetAction(
        projectsText("createDialog.create"),
        disabled: newName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || creating,
        isLoading: creating
      ) { Task { await createProject() } }
    ) {
      NessieFormField(projectsText("createDialog.name"), isRequired: true, error: createError) {
        NessieTextField(projectsText("createDialog.namePlaceholder"), text: $newName)
      }
      .nessiePageMargin()
      NessieFormField(projectsText("createDialog.visibility")) {
        NessieSegmentedControl(
          projectsText("createDialog.visibility"),
          selection: $newVisibility,
          options: [
            NessieOption("public", projectsText("createDialog.public")),
            NessieOption("protected", projectsText("createDialog.protected"))
          ]
        )
      }
      .nessiePageMargin()
    }
    .nessieConfirm(
      projectsText("shell.projects.archiveTitle", ["name": archiving?["name"].text ?? ""]),
      isPresented: Binding(get: { archiving != nil }, set: { if !$0 { archiving = nil } }),
      message: projectsText("shell.projects.archiveBody"),
      confirmTitle: projectsText("shell.projects.archive"), cancelTitle: projectsText("common.cancel")
    ) {
      if let project = archiving { Task { await archive(project.id, "archive") } }
    }
    .nessieToast($toast)
    .task(id: revision) { await reload() }
    .task(id: loadedProjects) { pictures = await projectsPictures(api: api, projects: loadedProjects) }
  }

  private var loadedProjects: [ChatValue] {
    if case .loaded(let projects) = projectsPhase { return projects }
    return []
  }

  private func projectRow(_ project: ChatValue, archived: Bool = false) -> some View {
    let emoji = project["avatarEmoji"].text
    let title = emoji.isEmpty ? project["name"].text : emoji + " " + project["name"].text
    let members = project["memberCount"].count
    let subtitle = archived ? projectsText("shell.projects.archived")
      : (members > 0 ? projectsDetails(project["description"].text, String(members)) : project["description"].text)
    let waiting = attention[project.id] ?? 0
    let mark: NessieRowAccessory = waiting > 0 ? .badge(waiting)
      : project["visibility"].text == "protected" ? .pill(projectsText("directory.protected")) : .chevron
    let row = ProjectSharedRow(
      title: title,
      subtitle: subtitle.isEmpty ? nil : subtitle,
      leading: .avatar(NessieAvatar(
        name: project["name"].text, image: pictures[project.id],
        icon: emoji.isEmpty ? .folder : nil, shape: .tile)),
      accessory: mark,
      isEmphasized: !archived,
      teams: project["sharedTeams"].items
    ) {
      let target = UIDevice.current.userInterfaceIdiom == .phone
        ? ProjectsRoute.project(project.id, tab: "board")
        : ProjectsRoute.project(project.id)
      navigate(target)
    }
    let menu = actions(project, archived: archived)
    return HStack(spacing: NessieSpace.s0) {
      row
      if !menu.isEmpty {
        NessieMoreButton(items: menu)
          .accessibilityLabel(projectsText("shell.projects.actionsFor", ["name": project["name"].text]))
      }
    }
  }

  /// What the web's row holds: its star and its menu. An archived project can only be restored.
  private func actions(_ project: ChatValue, archived: Bool) -> [NessieMenuItem] {
    let id = project.id
    let named = ["name": project["name"].text]
    let canManageArchive = project["viewerCanManageArchive"].yes
    if archived {
      guard canManageArchive else { return [] }
      return [NessieMenuItem(id: "restore", projectsText("shell.projects.restore"), icon: .archive) {
        Task { await archive(id, "restore") }
      }]
    }
    let starred = starredIDs.contains(id)
    var items = [
      NessieMenuItem(
        id: "star", projectsText(starred ? "shell.sidebar.unstar" : "shell.sidebar.star", named), icon: .star
      ) { Task { await setStar(id, !starred) } },
      NessieMenuItem(id: "settings", projectsText("shell.overhaul.projectSettings"), icon: .settings) {
        navigate(ProjectsRoute.project(id, tab: "settings"))
      }
    ]
    if canManageArchive {
      items.append(NessieMenuItem(id: "archive", projectsText("shell.projects.archive"), icon: .archive) {
        archiving = project
      })
    }
    return items
  }

  @MainActor private func archive(_ id: String, _ action: String) async {
    do {
      _ = try await api.get("/api/v1/tasks/projects/" + ClientsLink.segment(id) + "/" + action, "POST", [:])
      revision += 1
    } catch {
      ProjectWriter.log.notice("A project was not archived: \(error.localizedDescription, privacy: .public)")
      toast = NessieToast(projectsText("shell.projects.archiveError"))
    }
  }

  @MainActor private func reload() async {
    if case .loaded = projectsPhase {} else { projectsPhase = .loading }
    let savesBefore = starSaves
    do {
      async let meRead = try? api.get("/api/auth/me")
      async let projectsReq = api.get("/api/v1/tasks/projects", forceNetwork: true)
      async let secReq = try? api.get("/api/v1/integrations/deeptest/projects", forceNetwork: true)
      async let summaryReq = try? api.get("/api/v1/messaging/alerts/summary", forceNetwork: true)
      let list = try await projectsReq.items
      let summary = await summaryReq
      let sec = await secReq
      let current = await meRead
      guard !Task.isCancelled, api.isActive else { return }
      // The web offers a guest no new project. A session that was not read leaves the stars as they were.
      if let current, starSaves == savesBefore {
        me = current
        guest = current["context"]["standing"].text == "guest"
        starredIDs = ProjectStars.ids(in: current)
      }
      if let sec {
        securityLocked = sec["locked"].yes
        // The web's menu shows a guest no security project.
        securityProjects = me["context"]["standing"].text == "guest" ? []
          : securityLocked ? sec["waiting"].items : sec["projects"].items
      }
      if let summary { attention = projectsAttention(summary) }
      projectsPhase = .loaded(list)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = projectsPhase, !projectsAccessLost(error) { return }
      projectsPhase = .failed(projectsText("directory.error"))
    }
  }

  /// The star lights at once and the write follows; a refused one puts the star back and says why.
  /// The whole list goes back with every write, so there is one at a time, and none before the list was read.
  private func setStar(_ id: String, _ on: Bool) async {
    guard me != .null, !savingStar else { return }
    savingStar = true
    defer { savingStar = false }
    let before = starredIDs
    if on { starredIDs.insert(id) } else { starredIDs.remove(id) }
    do {
      let saved = try await ProjectStars.set(id, on: on, me: me, api: api)
      guard !Task.isCancelled, api.isActive else { return }
      starSaves += 1
      me = saved
      starredIDs = ProjectStars.ids(in: saved)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      ProjectWriter.log.notice("A star was not saved: \(error.localizedDescription, privacy: .public)")
      starredIDs = before
      toast = NessieToast(chatFormError(error, projectsText("common.forms.actionFailed")))
    }
  }

  private func createProject() async {
    let trimmed = newName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, !creating else { return }
    creating = true
    createError = nil
    defer { creating = false }
    do {
      let created = try await api.get("/api/v1/tasks/projects", "POST", [
        "name": trimmed,
        "teamId": api.teamID,
        "visibility": newVisibility
      ])
      showCreate = false
      toast = NessieToast(projectsText("boardSettings.saved"))
      revision += 1
      if !created.id.isEmpty {
        navigate(ProjectsRoute.project(created.id))
      }
    } catch {
      createError = (error as? ChatFailure)?.message ?? projectsText("common.forms.actionFailed")
    }
  }
}
