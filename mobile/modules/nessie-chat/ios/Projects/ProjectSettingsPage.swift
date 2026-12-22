import NessieUI
import SwiftUI

/// `/projects/:projectId/settings` — Project General, People, Boards, Fields, Verification, and Archive/Delete.
struct ProjectSettingsNativePage: View {
  let api: ChatAPI
  let projectID: String
  let initialSection: String
  let navigate: (String) -> Void

  @State private var section: String
  @State private var phase: NessieLoadPhase<SettingsData> = .loading
  @State private var name = ""
  @State private var desc = ""
  @State private var abbreviation = ""
  @State private var abbreviationError: String?
  @State private var visibility = "public"
  @State private var saving = false
  @State private var showNewBoard = false
  @State private var newBoardName = ""
  @State private var confirmArchive = false
  @State private var confirmDelete = false
  @State private var toast: NessieToast?
  @State private var revision = 0

  struct SettingsData {
    let project: ChatValue
    let members: [ChatValue]
    let boards: [ChatValue]
    let fields: [ChatValue]
    let canModify: Bool
  }

  init(api: ChatAPI, projectID: String, initialSection: String, navigate: @escaping (String) -> Void) {
    self.api = api
    self.projectID = projectID
    self.initialSection = initialSection
    self.navigate = navigate
    _section = State(initialValue: initialSection)
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      ProjectSectionTabs(projectID: projectID, active: .settings, navigate: navigate)
      NessieTabStrip(selection: $section, tabs: [
        NessieTab("general", projectsText("projectSettings.sectionLabels.general")),
        NessieTab("people", projectsText("projectSettings.sectionLabels.people")),
        NessieTab("boards", projectsText("projectSettings.sectionLabels.boards")),
        NessieTab("fields", projectsText("projectSettings.sectionLabels.fields"))
      ])
      NessieLoadState(phase, skeleton: .detail, retry: { revision += 1 }, content: { data in
        if !data.canModify {
          NessieNotice(projectsText("projectSettings.permission"), tone: .info).nessiePageMargin()
        }
        switch section {
        case "people": peopleSection(data)
        case "boards": boardsSection(data)
        case "fields": fieldsSection(data)
        default: generalSection(data)
        }
      })
    }
    .navigationTitle(projectsText("navigation.tileLabels.settings"))
    .nessieSheet(
      projectsText("boards.create.title"),
      isPresented: $showNewBoard,
      size: .medium,
      confirm: NessieSheetAction(
        projectsText("shell.create.title"),
        disabled: newBoardName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || saving,
        isLoading: saving
      ) { Task { await createBoard() } }
    ) {
      NessieFormField(projectsText("boardSettings.boardName"), isRequired: true) {
        NessieTextField(projectsText("boardSettings.boardName"), text: $newBoardName)
      }
      .nessiePageMargin()
    }
    .nessieConfirm(
      projectsText("shell.projects.archive"),
      isPresented: $confirmArchive,
      message: projectsText("shell.projects.archiveBody"),
      confirmTitle: projectsText("shell.projects.archive"),
      cancelTitle: projectsText("common.cancel")
    ) { Task { await toggleArchive(archived: true) } }
    .nessieConfirm(
      projectsText("common.delete"),
      isPresented: $confirmDelete,
      confirmTitle: projectsText("common.delete"),
      cancelTitle: projectsText("common.cancel")
    ) { Task { await deleteProject() } }
    .nessieToast($toast)
    .task(id: revision) { await reload() }
  }

  @ViewBuilder private func generalSection(_ data: SettingsData) -> some View {
    let archived = !data.project["archivedAt"].text.isEmpty
    NessieFormField(projectsText("createDialog.name"), isRequired: true) {
      NessieTextField(projectsText("createDialog.namePlaceholder"), text: $name)
        .disabled(!data.canModify)
    }
    .nessiePageMargin()
    NessieFormField(
      projectsText("projectSettings.abbreviation"),
      isRequired: true,
      help: projectsText("projectSettings.abbreviationHelp", ["example": abbreviationExample]),
      error: abbreviationError
    ) {
      NessieTextField("ERP", text: $abbreviation, hasError: abbreviationError != nil)
        .textInputAutocapitalization(.characters)
        .autocorrectionDisabled()
        .disabled(!data.canModify)
        .accessibilityIdentifier("nessie.native.project.abbreviation")
    }
    .nessiePageMargin()
    NessieFormField(projectsText("editDialog.description")) {
      NessieTextArea(projectsText("editDialog.descriptionPlaceholder"), text: $desc)
        .disabled(!data.canModify)
    }
    .nessiePageMargin()
    NessieFormField(projectsText("createDialog.visibility")) {
      NessieSegmentedControl(
        projectsText("createDialog.visibility"),
        selection: $visibility,
        options: [
          NessieOption("public", projectsText("createDialog.public")),
          NessieOption("protected", projectsText("createDialog.protected"))
        ]
      )
      .disabled(!data.canModify)
    }
    .nessiePageMargin()
    if data.canModify {
      NessieButton(projectsText("common.save"), variant: .primary, fullWidth: true, isLoading: saving) {
        Task { await saveGeneral() }
      }
      .nessiePageMargin()
      NessieSection {
        if archived {
          NessieListRow(projectsText("shell.projects.restore"), leading: .icon(.archive, tone: .accent)) {
            Task { await toggleArchive(archived: false) }
          }
        } else {
          NessieListRow(projectsText("shell.projects.archive"), leading: .icon(.archive, tone: .warning)) {
            confirmArchive = true
          }
        }
        NessieListRow(projectsText("common.delete"), leading: .icon(.trash, tone: .danger), destructive: true) {
          confirmDelete = true
        }
      }
    }
  }

  @ViewBuilder private func peopleSection(_ data: SettingsData) -> some View {
    NessieSection(projectsText("projectSettings.sectionLabels.people")) {
      if data.members.isEmpty {
        NessieEmptyState(projectsText("directory.noMembers"), icon: .contacts)
      } else {
        ForEach(data.members, id: \.self) { member in
          let userID = member["userId"].text
          let title = member["displayName"].text.isEmpty ? member["email"].text : member["displayName"].text
          NessieListRow(
            title.isEmpty ? userID : title,
            subtitle: projectsDetails(member["email"].text, member["role"].text),
            leading: .avatar(NessieAvatar(name: title.isEmpty ? userID : title)),
            accessory: member["guest"].yes ? .pill(projectsText("projectSettings.inviteGuest"), tone: .warning) : .none
          )
        }
      }
    }
  }

  @ViewBuilder private func boardsSection(_ data: SettingsData) -> some View {
    NessieSection(projectsText("projectSettings.sectionLabels.boards")) {
      ForEach(data.boards, id: \.id) { board in
        NessieListRow(
          projectsBoardName(board),
          subtitle: board["isDefault"].yes ? projectsText("boardDirectory.default") : nil,
          leading: .icon(.columns, tone: .accent),
          accessory: .chevron
        ) { navigate(ProjectsRoute.boardSettings(projectID, board.id)) }
      }
      if data.canModify {
        NessieListRow(projectsText("boards.create.title"), leading: .icon(.plus, tone: .accent)) {
          newBoardName = ""
          showNewBoard = true
        }
      }
    }
  }

  @ViewBuilder private func fieldsSection(_ data: SettingsData) -> some View {
    NessieSection(projectsText("projectSettings.sectionLabels.fields")) {
      if data.fields.isEmpty {
        NessieEmptyState(projectsText("fieldSettings.emptyTitle"), icon: .list)
      } else {
        ForEach(data.fields, id: \.id) { field in
          NessieListRow(
            field["name"].text,
            subtitle: field["kind"].text,
            accessory: field["required"].yes ? .pill(projectsText("common.required"), tone: .warning) : .none
          )
        }
      }
    }
  }

  @MainActor private func reload() async {
    if case .loaded = phase {} else { phase = .loading }
    do {
      let seg = ClientsLink.segment(projectID)
      async let entryReq = api.get("/api/v1/tasks/projects/" + seg)
      async let membersReq = try? api.get("/api/v1/tasks/projects/" + seg + "/members")
      async let boardsReq = try? api.get("/api/v1/tasks/projects/" + seg + "/boards")
      async let fieldsReq = try? api.get("/api/v1/tasks/projects/" + seg + "/fields")
      let entry = try await entryReq
      let project = entry["project"] != .null ? entry["project"] : entry
      let members = await membersReq?.items ?? []
      let boards = await boardsReq?.items ?? []
      let fields = await fieldsReq?.items ?? []
      guard !Task.isCancelled, api.isActive else { return }
      name = project["name"].text
      desc = project["description"].text
      abbreviation = project["abbreviation"].text
      abbreviationError = nil
      visibility = project["visibility"].text.isEmpty ? "public" : project["visibility"].text
      let canModify = project["viewerCanWrite"].yes || entry["access"].text == "full"
      let data = SettingsData(
        project: project, members: members, boards: boards, fields: fields, canModify: canModify)
      phase = .loaded(data)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      phase = .failed(projectsText("projectSettings.loadError"))
    }
  }

  private var typedAbbreviation: String {
    abbreviation.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
  }

  private var abbreviationExample: String { (typedAbbreviation.isEmpty ? "ERP" : typedAbbreviation) + "-42" }

  private func saveGeneral() async {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, !saving else { return }
    guard !typedAbbreviation.isEmpty else {
      abbreviationError = projectsText("projectSettings.abbreviationRule")
      return
    }
    saving = true
    abbreviationError = nil
    defer { saving = false }
    do {
      _ = try await api.get("/api/v1/tasks/projects/" + ClientsLink.segment(projectID), "PATCH", [
        "name": trimmed,
        "abbreviation": typedAbbreviation,
        "description": desc.trimmingCharacters(in: .whitespacesAndNewlines),
        "visibility": visibility
      ])
      toast = NessieToast(projectsText("boardSettings.saved"))
      revision += 1
    } catch let failure as ChatFailure where failure.code == "PROJECT_ABBREVIATION_TAKEN" {
      abbreviationError = projectsText("projectSettings.changeRefusal.abbreviationTaken")
    } catch let failure as ChatFailure where failure.code == "PROJECT_ABBREVIATION_INVALID" {
      abbreviationError = projectsText("projectSettings.changeRefusal.abbreviationInvalid")
    } catch {
      toast = NessieToast(projectsText("common.forms.actionFailed"))
    }
  }

  private func createBoard() async {
    let trimmed = newBoardName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, !saving else { return }
    saving = true
    defer { saving = false }
    do {
      let created = try await api.get("/api/v1/tasks/projects/" + ClientsLink.segment(projectID) + "/boards", "POST", [
        "name": trimmed
      ])
      showNewBoard = false
      toast = NessieToast(projectsText("boardSettings.saved"))
      revision += 1
      if !created.id.isEmpty { navigate(ProjectsRoute.boardSettings(projectID, created.id)) }
    } catch {
      toast = NessieToast(projectsText("common.forms.actionFailed"))
    }
  }

  private func toggleArchive(archived: Bool) async {
    let suffix = archived ? "/archive" : "/restore"
    _ = try? await api.get("/api/v1/tasks/projects/" + ClientsLink.segment(projectID) + suffix, "POST", [:])
    toast = NessieToast(projectsText("boardSettings.saved"))
    revision += 1
  }

  private func deleteProject() async {
    do {
      _ = try await api.get("/api/v1/tasks/projects/" + ClientsLink.segment(projectID), "DELETE")
      navigate("/projects")
    } catch {
      toast = NessieToast(projectsText("common.forms.actionFailed"))
    }
  }
}
