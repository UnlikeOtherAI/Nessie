import NessieUI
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
  @State private var archivedExpanded = false
  @State private var showCreate = false
  @State private var newName = ""
  @State private var newVisibility = "public"
  @State private var creating = false
  @State private var createError: String?
  @State private var toast: NessieToast?
  @State private var revision = 0

  init(api: ChatAPI, navigate: @escaping (String) -> Void) {
    self.api = api
    self.navigate = navigate
    if let cachedProjects = api.cachedGet("/api/v1/tasks/projects") {
      _projectsPhase = State(initialValue: .loaded(cachedProjects.items))
    } else {
      _projectsPhase = State(initialValue: .loading)
    }
    if let cachedFavs = api.cachedGet("/api/v1/messaging/favorites") {
      let ids = Set(cachedFavs.items.filter { $0["targetType"].text == "project" }.map { $0["targetId"].text })
      _starredIDs = State(initialValue: ids)
    } else {
      _starredIDs = State(initialValue: [])
    }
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
    .nessieToast($toast)
    .task(id: revision) { await reload() }
  }

  private func projectRow(_ project: ChatValue, archived: Bool = false) -> some View {
    let emoji = project["avatarEmoji"].text
    let title = emoji.isEmpty ? project["name"].text : emoji + " " + project["name"].text
    let members = project["memberCount"].count
    let subtitle = archived ? projectsText("shell.projects.archived")
      : (members > 0 ? projectsDetails(project["description"].text, String(members)) : project["description"].text)
    return ProjectSharedRow(
      title: title,
      subtitle: subtitle.isEmpty ? nil : subtitle,
      leading: .avatar(NessieAvatar(name: project["name"].text, icon: emoji.isEmpty ? .folder : nil, shape: .tile)),
      accessory: project["visibility"].text == "protected" ? .pill(projectsText("directory.protected")) : .chevron,
      isEmphasized: !archived,
      teams: project["sharedTeams"].items
    ) {
      let target = UIDevice.current.userInterfaceIdiom == .phone
        ? ProjectsRoute.project(project.id, tab: "board")
        : ProjectsRoute.project(project.id)
      navigate(target)
    }
  }

  @MainActor private func reload() async {
    if case .loaded = projectsPhase {} else { projectsPhase = .loading }
    do {
      async let projectsReq = api.get("/api/v1/tasks/projects")
      async let favReq = try? api.get("/api/v1/messaging/favorites")
      async let secReq = try? api.get("/api/v1/integrations/deeptest/projects")
      let list = try await projectsReq.items
      let favs = await favReq?.items ?? []
      let sec = await secReq
      guard !Task.isCancelled, api.isActive else { return }
      starredIDs = Set(favs.filter { $0["targetType"].text == "project" }.map { $0["targetId"].text })
      if let sec {
        securityLocked = sec["locked"].yes
        securityProjects = securityLocked ? sec["waiting"].items : sec["projects"].items
      }
      projectsPhase = .loaded(list)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      projectsPhase = .failed(projectsText("directory.error"))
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
        navigate(ProjectsRoute.project(created.id, tab: "board"))
      }
    } catch {
      createError = (error as? ChatFailure)?.message ?? projectsText("common.forms.actionFailed")
    }
  }
}
