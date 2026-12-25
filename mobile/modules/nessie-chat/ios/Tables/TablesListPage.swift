import NessieUI
import SwiftUI

/// `/knowledge-base/tables` and `/projects/:projectId/docs/tables`: the team's tables, or one
/// project's. The first table also makes the team's database, which this page waits for in words,
/// and says plainly when it could not.
struct TablesListPage: View {
  let client: TablesClient
  let projectID: String?
  let navigate: (String) -> Void
  /// The address is `…/tables/import`: the import opens over the list, where the address says.
  var importLink: TableImportLink?
  /// `?create=1`: Documents' "New table" arrives here.
  var opensCreate = false

  @StateObject private var importer = TableImportModel()
  @State private var showImport = false
  /// The address's import opens once, not again on the way back from a table.
  @State private var importAsked = false
  @State private var createAsked = false
  @StateObject private var model = TablesListModel()
  @State private var query = ""
  @State private var showCreate = false
  @State private var newName = ""
  @State private var newDescription = ""
  @State private var newAudience: TableAudience = .team
  @State private var choices = TableAudienceChoices()
  @State private var revision = 0

  /// Above this many tables the list gets a field that finds one by name.
  private static let searchFrom = 8

  private var trimmedName: String { newName.trimmingCharacters(in: .whitespacesAndNewlines) }

  /// The New table sheet closes by itself once the database it asked for is being made.
  private var presentingCreate: Binding<Bool> {
    Binding(get: { showCreate && !model.preparing }, set: { showCreate = $0 })
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: refresh) {
      if let projectID {
        ProjectSectionTabs(projectID: projectID, active: .docs, navigate: navigate)
      }
      content
    }
    .nessieFloating {
      // Before the first table the empty screen's own buttons are the only way in.
      if case .loaded(let state) = model.phase, !scoped(state).isEmpty, !state.isGettingReady, !state.createFailed {
        NessieFAB(.plus, label: tablesText("actions.newTable")) { openCreate() }
      }
    }
    .navigationTitle(tablesText("title"))
    .nessieSheet(
      tablesText("newTable.title"), isPresented: presentingCreate, size: .medium,
      confirm: NessieSheetAction(
        tablesText("newTable.create"),
        disabled: trimmedName.isEmpty || newAudience == .project("") || model.creating, isLoading: model.creating
      ) { Task { await create() } }
    ) {
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        if let problem = model.createProblem {
          NessieNotice(problem, tone: .danger)
        }
        TableIdentityFields(
          name: $newName, description: $newDescription, audience: $newAudience, choices: choices)
      }
      .nessiePageMargin()
    }
    .task(id: revision) { await model.follow(client, projectID: projectID) }
    .modifier(TableImportSheet(model: importer, client: client, isPresented: $showImport) { tableID in
      showImport = false
      navigate(TablesAddress.table(tableID, projectID: projectID))
    })
    .task {
      if opensCreate, !createAsked {
        createAsked = true
        openCreate()
      }
      guard let importLink, !importAsked else { return }
      importAsked = true
      openImport()
      await importer.resume(client, link: importLink)
    }
  }

  @ViewBuilder private var content: some View {
    switch model.phase {
    case .loading:
      NessieSkeleton(.list)
    case .failed(let sentence):
      NessieErrorState(sentence, retry: { revision += 1 })
    case .loaded(let state):
      if let problem = model.problem {
        NessieErrorState(problem, layout: .inline, retry: { revision += 1 })
      }
      if state.isGettingReady || model.preparing {
        NessieEmptyState(tablesText("preparing.title"), message: tablesText("preparing.body"), icon: .database)
      } else if state.createFailed {
        createFailed(state)
      } else if scoped(state).isEmpty {
        empty(state)
      } else {
        list(state)
      }
    }
  }

  /// A project's list is the explicit filter its Docs asks for; the team's is every table the
  /// reader may use.
  private func scoped(_ state: TablesListState) -> [TableListItem] {
    guard let projectID else { return state.tables }
    return state.tables.filter { $0.projectId == projectID }
  }

  @ViewBuilder private func list(_ state: TablesListState) -> some View {
    let tables = scoped(state)
    if tables.count > Self.searchFrom {
      NessieSearchField(text: $query, placeholder: tablesText("list.search")).nessiePageMargin()
    }
    let needle = query.trimmingCharacters(in: .whitespacesAndNewlines)
    let matching = needle.isEmpty ? tables : tables.filter { $0.name.localizedCaseInsensitiveContains(needle) }
    NessieButton(tablesText("actions.import"), icon: .upload) { openImport() }.nessiePageMargin()
    if matching.isEmpty {
      NessieEmptyState(tablesText("list.noMatch"), icon: .database)
    } else {
      NessieSection {
        ForEach(matching) { table in row(table) }
      }
    }
    if state.hasDeleted {
      NessieSection {
        NessieListRow(
          tablesText("list.recentlyDeleted"), leading: .icon(.trash, tone: .neutral), accessory: .chevron
        ) { navigate(TablesAddress.deleted) }
      }
    }
  }

  /// What a person sees with no table to open.
  @ViewBuilder private func empty(_ state: TablesListState) -> some View {
    if projectID != nil {
      // A project's Tables with none in it: one line, and the way to make the first.
      NessieEmptyState(tablesText("projectEmpty.body"), icon: .database) {
        NessieButton(tablesText("projectEmpty.create"), variant: .primary, isLoading: model.creating) { openCreate() }
        NessieButton(tablesText("actions.import"), icon: .upload) { openImport() }
      }
    } else {
      // The team has no tables: what one is, and the way to start.
      NessieEmptyState(tablesText("firstTime.title"), message: tablesText("firstTime.body"), icon: .database) {
        NessieButton(tablesText("firstTime.import"), icon: .upload, variant: .primary) { openImport() }
        NessieButton(tablesText("firstTime.empty"), isLoading: model.creating) { openCreate() }
        if state.hasDeleted {
          NessieLink(tablesText("list.recentlyDeleted")) { navigate(TablesAddress.deleted) }
        }
      }
      NessieSection(tablesText("firstTime.canDoTitle")) {
        ForEach(["filter", "agents", "export"], id: \.self) { item in
          NessieListRow(tablesText("firstTime.canDo." + item), leading: .icon(.check, tone: .success), titleLines: 3)
        }
      }
    }
  }

  /// The database could not be made. Nothing was lost; the code is for whoever runs this Nessie.
  @ViewBuilder private func createFailed(_ state: TablesListState) -> some View {
    NessieEmptyState(tablesText("failed.title"), message: tablesText("failed.body"), icon: .database) {
      NessieButton(tablesText("failed.retry"), variant: .primary, isLoading: model.creating) {
        if trimmedName.isEmpty { openCreate() } else { Task { await create() } }
      }
      if let code = state.failureCode {
        Text(tablesText("failed.operator", ["code": code.rawValue])).nessieText(.footnote, .inkSubtle)
      }
    }
  }

  private func row(_ table: TableListItem) -> some View {
    NessieListRow(
      table.name,
      subtitle: subtitle(table),
      leading: .icon(.database, tone: .info),
      accessory: .chevron,
      subtitleLines: 3
    ) { navigate(TablesAddress.table(table.id, projectID: projectID)) }
  }

  /// The description when there is one, then how many rows, who can use it outside a project, and
  /// who changed it last.
  private func subtitle(_ table: TableListItem) -> String {
    let audience: String?
    if projectID != nil {
      audience = nil
    } else if table.projectId == nil {
      audience = tablesText("list.wholeTeam")
    } else {
      audience = table.project?.name ?? tablesText("list.aProject")
    }
    return projectsDetails(
      table.description.isEmpty ? nil : table.description,
      tablesCount("list.rowCount", table.rowCount, ["formatted": tableCount(table.rowCount)]),
      audience,
      tablesText("list.changedBy", [
        "name": tablesActorName(table.updatedByDisplay), "when": DevTime.relative(table.updatedAt)
      ]))
  }

  private func openImport() {
    var limit = TableLimits.shipped.maxRows
    if case .loaded(let state) = model.phase { limit = state.limits.maxRows }
    importer.start(into: nil, projectID: projectID, maxRows: limit)
    showImport = true
  }

  private func openCreate() {
    model.createProblem = nil
    newName = ""
    newDescription = ""
    newAudience = choices.initialAudience(projectID: projectID)
    showCreate = true
    Task {
      choices = await client.audienceChoices()
      if newAudience == .team && choices.isGuest { newAudience = choices.initialAudience(projectID: projectID) }
    }
  }

  /// A pull: asks the server even within moments of the last read.
  @MainActor private func refresh() async {
    client.api.noteMutation()
    await reload()
  }

  @MainActor private func reload() async {
    await model.follow(client, projectID: projectID)
  }

  @MainActor private func create() async {
    let target = newAudience.projectID
    let description = newDescription.trimmingCharacters(in: .whitespacesAndNewlines)
    let made = await model.create(client, name: trimmedName, description: description, projectID: target)
    guard let made else { return }
    showCreate = false
    navigate(TablesAddress.table(made.table.id, projectID: projectID))
  }
}
