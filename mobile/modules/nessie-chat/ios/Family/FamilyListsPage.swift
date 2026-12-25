import NessieUI
import SwiftUI

/// `/family/lists` — the family's lists, Shopping and To do first, each with how much is left.
/// A list is a board of the family's own project (`GET /api/v1/tasks/projects/:id/boards`).
struct FamilyListsPage: View {
  let api: ChatAPI
  let navigate: (String) -> Void

  private struct Model {
    let projectID: String?
    let lists: [FamilyList]
    /// Open items per list; a list whose items did not load shows no count.
    let left: [String: Int]
  }

  @State private var phase: NessieLoadPhase<Model> = .loading
  @State private var revision = 0
  @State private var showCreate = false
  @State private var newName = ""
  @State private var creating = false
  @State private var createError: String?

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await load() }, content: {
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { model in
        if model.projectID == nil {
          NessieEmptyState(familyText("lists.noFamilyProject"), icon: .checklist)
        } else {
          NessieSection(familyText("lists.allLists")) {
            ForEach(model.lists) { list in
              NessieListRow(
                list.name, subtitle: leftLine(model.left[list.id]),
                leading: .icon(list.kind == .toDo ? .checklist : .list, tone: .accent),
                accessory: .chevron, isEmphasized: true
              ) { navigate(FamilyRoute.list(list.id)) }
            }
            NessieListRow(familyText("lists.newList"), leading: .icon(.plus, tone: .accent)) {
              createError = nil
              newName = ""
              showCreate = true
            }
          }
        }
      })
    })
    .navigationTitle(familyText("lists.title"))
    .nessieSheet(
      familyText("lists.name.newTitle"), isPresented: $showCreate, size: .medium,
      confirm: NessieSheetAction(
        familyText("lists.name.create"),
        disabled: newName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || creating,
        isLoading: creating
      ) { Task { await create() } }
    ) {
      NessieFormField(familyText("lists.name.label"), isRequired: true, error: createError) {
        NessieTextField(familyText("lists.name.placeholder"), text: $newName)
      }
      .nessiePageMargin()
    }
    .task(id: revision) { await load() }
  }

  private func leftLine(_ left: Int?) -> String? {
    guard let left else { return nil }
    return left == 0 ? familyText("lists.count.none") : familyCount("lists.count.left", left)
  }

  @MainActor private func load() async {
    if case .loaded = phase {} else { phase = .loading }
    do {
      guard let projectID = try await FamilyHousehold.projectID(api) else {
        guard !Task.isCancelled, api.isActive else { return }
        phase = .loaded(Model(projectID: nil, lists: [], left: [:]))
        return
      }
      let project = ClientsLink.segment(projectID)
      let lists = FamilyLists.ordered(try await api.get("/api/v1/tasks/projects/" + project + "/boards").items)
      var left: [String: Int] = [:]
      await withTaskGroup(of: (String, Int?).self) { group in
        for list in lists {
          group.addTask {
            let path = "/api/v1/tasks/projects/" + project + "/boards/" + ClientsLink.segment(list.id) + "/tasks"
            guard let tasks = try? await api.get(path)["tasks"].items else { return (list.id, nil) }
            return (list.id, FamilyLists.items(tasks, board: list.board).filter { !$0.ticked }.count)
          }
        }
        for await (id, count) in group { left[id] = count }
      }
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(Model(projectID: projectID, lists: lists, left: left))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("lists.error"))
    }
  }

  @MainActor private func create() async {
    guard case .loaded(let model) = phase, let projectID = model.projectID else { return }
    let name = newName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !name.isEmpty else {
      createError = familyText("lists.name.required")
      return
    }
    creating = true
    defer { creating = false }
    var body: [String: Any] = ["name": name]
    // A new list ticks like To do: the same two columns.
    if let toDo = model.lists.first(where: { $0.kind == .toDo }) { body["copyColumnsFromBoardId"] = toDo.id }
    do {
      let board = try await api.get(
        "/api/v1/tasks/projects/" + ClientsLink.segment(projectID) + "/boards", "POST", body)
      guard api.isActive else { return }
      showCreate = false
      revision += 1
      if !board.id.isEmpty { navigate(FamilyRoute.list(board.id)) }
    } catch {
      guard api.isActive else { return }
      createError = familyText("lists.name.createFailed")
    }
  }
}
