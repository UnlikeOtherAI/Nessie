import NessieUI
import OSLog
import SwiftUI

/// `/projects/:projectId/settings` — Project General, People, Boards, Fields, Verification, and Archive/Delete.
struct ProjectSettingsNativePage: View {
  let api: ChatAPI
  let projectID: String
  let initialSection: String
  let navigate: (String) -> Void

  @StateObject private var writer: ProjectWriter
  @State private var section: String
  @State private var phase: NessieLoadPhase<SettingsData> = .loading
  @State private var name = ""
  @State private var desc = ""
  @State private var abbreviation = ""
  @State private var abbreviationError: String?
  @State private var visibility = "public"
  @State private var confirmArchive = false

  struct SettingsData {
    let project: ChatValue
    let boards: [ChatValue]
    let fields: [ChatValue]
    let canModify: Bool
  }

  /// Set when the board's menu asked for a new board: Boards opens with its form.
  var createsBoard = false

  init(
    api: ChatAPI, projectID: String, initialSection: String, createsBoard: Bool = false,
    navigate: @escaping (String) -> Void
  ) {
    self.createsBoard = createsBoard
    self.api = api
    self.projectID = projectID
    self.initialSection = initialSection
    self.navigate = navigate
    _section = State(initialValue: initialSection)
    _writer = StateObject(wrappedValue: ProjectWriter(api: api, projectID: projectID))
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      ProjectSectionTabs(projectID: projectID, active: .settings, navigate: navigate)
      NessieTabStrip(selection: $section, tabs: [
        NessieTab("general", projectsText("projectSettings.sectionLabels.general")),
        NessieTab("people", projectsText("projectSettings.sectionLabels.people")),
        NessieTab("boards", projectsText("projectSettings.sectionLabels.boards")),
        NessieTab("fields", projectsText("projectSettings.sectionLabels.fields")),
        NessieTab("computers", projectsText("projectSettings.sectionLabels.computers")),
        NessieTab("verification", projectsText("projectSettings.sectionLabels.verification"))
      ])
      NessieLoadState(phase, skeleton: .detail, retry: { writer.revision += 1 }, content: { data in
        if !data.canModify {
          NessieNotice(projectsText("projectSettings.permission"), tone: .info).nessiePageMargin()
        }
        switch section {
        case "people":
          ProjectSettingsPeople(
            writer: writer, canModify: data.canModify, ssoManaged: data.project["membershipManagedBySso"].yes)
        case "boards":
          ProjectBoardsSettings(
            api: api, projectID: projectID, boards: data.boards, canModify: data.canModify,
            startsCreating: createsBoard, navigate: navigate)
        case "fields": ProjectSettingsFields(writer: writer, fields: data.fields, canModify: data.canModify)
        case "computers": ProjectSettingsComputers(writer: writer, navigate: navigate)
        case "verification": ProjectSettingsVerification(writer: writer, canModify: data.canModify)
        default: generalSection(data)
        }
      })
    }
    .navigationTitle(projectsText("navigation.tileLabels.settings"))
    .nessieConfirm(
      projectsText("shell.projects.archive"),
      isPresented: $confirmArchive,
      message: projectsText("shell.projects.archiveBody"),
      confirmTitle: projectsText("shell.projects.archive"),
      cancelTitle: projectsText("common.cancel")
    ) { Task { await toggleArchive(archived: true) } }
    .nessieToast($writer.toast)
    .task(id: writer.revision) { await reload() }
  }

  @ViewBuilder private func generalSection(_ data: SettingsData) -> some View {
    ProjectPictureSetting(writer: writer, project: data.project, canModify: data.canModify)
    let archived = !data.project["archivedAt"].text.isEmpty
    NessieFormField(
      projectsText("createDialog.name"), isRequired: true,
      error: data.canModify && name.trimmingCharacters(in: .whitespaces).isEmpty
        ? projectsText("projectSettings.nameRequired") : nil
    ) {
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
    NessieFormField(projectsText("editDialog.description"), help: projectsText("editDialog.descriptionHint")) {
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
      NessieButton(projectsText("common.save"), variant: .primary, fullWidth: true, isLoading: writer.busy) {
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
      }
    }
    ProjectShortcutSetting(writer: writer)
    ProjectQualitySetting(writer: writer, canModify: data.canModify)
    if data.canModify {
      ProjectDeleteSection(
        api: api, projectID: projectID, name: data.project["name"].text, navigate: navigate)
    }
  }

  @MainActor private func reload() async {
    let seg = ClientsLink.segment(projectID)
    let path = "/api/v1/tasks/projects/" + seg
    if case .loaded = phase {} else if let entry = api.cachedGet(path),
      let boards = api.cachedGet(path + "/boards")?.items, let fields = api.cachedGet(path + "/fields")?.items {
      show(entry: entry, boards: boards, fields: fields)
    } else {
      phase = .loading
    }
    do {
      async let entryReq = api.get(path, forceNetwork: true)
      async let boardsReq = api.get(path + "/boards", forceNetwork: true)
      async let fieldsReq = api.get(path + "/fields", forceNetwork: true)
      let entry = try await entryReq
      let boards = try await boardsReq.items
      let fields = try await fieldsReq.items
      guard !Task.isCancelled, api.isActive else { return }
      show(entry: entry, boards: boards, fields: fields)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      ProjectWriter.log.notice("Project settings were not read: \(error.localizedDescription, privacy: .public)")
      if case .loaded = phase, !projectsAccessLost(error) { return }
      phase = .failed(projectsText("projectSettings.loadError"))
    }
  }

  private func show(entry: ChatValue, boards: [ChatValue], fields: [ChatValue]) {
    let project = entry["project"] != .null ? entry["project"] : entry
    name = project["name"].text
    desc = project["description"].text
    abbreviation = project["abbreviation"].text
    abbreviationError = nil
    visibility = project["visibility"].text.isEmpty ? "public" : project["visibility"].text
    let canModify = project["viewerCanWrite"].yes || entry["access"].text == "full"
    phase = .loaded(SettingsData(project: project, boards: boards, fields: fields, canModify: canModify))
  }

  private var typedAbbreviation: String {
    abbreviation.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
  }

  private var abbreviationExample: String { (typedAbbreviation.isEmpty ? "ERP" : typedAbbreviation) + "-42" }

  private func saveGeneral() async {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return }
    guard !typedAbbreviation.isEmpty else {
      abbreviationError = projectsText("projectSettings.abbreviationRule")
      return
    }
    abbreviationError = nil
    await writer.change(projectsText("projectSettings.changeRefusal.generic"), refusal: { failure in
      switch failure.code {
      case "PROJECT_ABBREVIATION_TAKEN":
        abbreviationError = projectsText("projectSettings.changeRefusal.abbreviationTaken")
        return abbreviationError
      case "PROJECT_ABBREVIATION_INVALID":
        abbreviationError = projectsText("projectSettings.changeRefusal.abbreviationInvalid")
        return abbreviationError
      default: return projectChangeRefusal(failure)
      }
    }, {
      _ = try await api.get(writer.path, "PATCH", [
        "name": trimmed,
        "abbreviation": typedAbbreviation,
        "description": desc.trimmingCharacters(in: .whitespacesAndNewlines),
        "visibility": visibility
      ])
    })
  }

  private func toggleArchive(archived: Bool) async {
    let suffix = archived ? "/archive" : "/restore"
    await writer.change(projectsText("projectSettings.changeRefusal.generic"), refusal: projectChangeRefusal) {
      _ = try await api.get(writer.path + suffix, "POST", [:])
    }
  }
}
