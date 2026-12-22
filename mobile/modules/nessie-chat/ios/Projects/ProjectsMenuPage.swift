import NessieUI
import SwiftUI

/// Native Projects tab root (`/projects`): loads projects directly via the signed-in grant with
/// pull-to-refresh, inline Retry at the top on error, Starred / Active / Security / Archived groups,
/// `Browse all projects`, and a native New Project sheet.
struct ProjectsMenuPage: View {
  /// The fields of a project this list draws, which is all it keeps of one.
  private static let shown = ["id", "name", "avatarEmoji", "description", "memberCount", "visibility", "archivedAt"]

  /// Nil until the app has its session: the rows it kept need none.
  let api: ChatAPI?
  let keep: (ChatValue) -> Void
  let navigate: (String) -> Void

  /// The last answer: the projects, the starred ones' ids and the security projects.
  @State private var read: ChatValue?
  @State private var failed = false
  @State private var archivedExpanded = false
  @State private var showCreate = false
  @State private var newName = ""
  @State private var newVisibility = "public"
  @State private var creating = false
  @State private var createError: String?
  @State private var toast: NessieToast?
  @State private var revision = 0

  init(
    api: ChatAPI?, kept: ChatValue? = nil, keep: @escaping (ChatValue) -> Void = { _ in },
    navigate: @escaping (String) -> Void
  ) {
    self.api = api
    self.keep = keep
    self.navigate = navigate
    _read = State(initialValue: kept)
  }

  /// A read that fails leaves the rows that are up.
  private var phase: NessieLoadPhase<ChatValue> {
    if let read { return .loaded(read) }
    return failed ? .failed(projectsText("directory.error")) : .loading
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { read in
        let allProjects = read["projects"].items
        let starredIDs = Set(read["starred"].items.map(\.text))
        let securityProjects = read["security"].items
        let securityLocked = read["securityLocked"].yes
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
    .sectionTitle(projectsText("shell.navigation.projects"))
    .nessieSheet(
      projectsText("createDialog.title"),
      isPresented: $showCreate,
      size: .medium,
      confirm: NessieSheetAction(
        projectsText("createDialog.create"),
        disabled: api == nil || newName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || creating,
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
    .task(id: SectionReadKey(api, revision)) { await reload() }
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
    guard let api else { return }
    failed = false
    do {
      async let projectsReq = api.get("/api/v1/tasks/projects")
      async let favReq = try? api.get("/api/v1/messaging/favorites")
      async let secReq = try? api.get("/api/v1/integrations/deeptest/projects")
      let projects = try await projectsReq.items
      let favorites = await favReq
      let security = await secReq
      guard !Task.isCancelled, api.isActive else { return }
      // What cannot be read beside the projects stays as it was.
      var next: [String: ChatValue] = [:]
      if case .object(let earlier) = read { next = earlier }
      next["projects"] = .array(projects.map { $0.only(Self.shown) })
      if let favorites {
        next["starred"] = .array(favorites.items.filter { $0["targetType"].text == "project" }.map { $0["targetId"] })
      }
      if let security {
        next["securityLocked"] = security["locked"]
        let rows = security[security["locked"].yes ? "waiting" : "projects"].items
        next["security"] = .array(rows.map { $0.only(Self.shown) })
      }
      let answer = ChatValue.object(next)
      read = answer
      keep(answer)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      failed = true
    }
  }

  private func createProject() async {
    let trimmed = newName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let api, !trimmed.isEmpty, !creating else { return }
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
