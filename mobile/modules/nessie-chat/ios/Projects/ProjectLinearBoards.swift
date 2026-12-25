import NessieUI
import SwiftUI

/// Where Linear work lands: the web's "Linear boards" section, for the person who connected the account.
struct ProjectLinearBoards: View {
  @StateObject private var model: LinearBoardsModel

  init(store: BoardSettingsStore, sourceID: String, projectID: String) {
    _model = StateObject(
      wrappedValue: LinearBoardsModel(store: store, sourceID: sourceID, projectID: projectID))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      Text(projectsText("linearBoards.title")).nessieText(.heading, .ink).nessiePageMargin()
      note("linearBoards.description")
      NessieLoadState(model.phase, skeleton: .list, retry: { Task { await model.load() } }, content: { _ in
        form
      })
    }
    .task { await model.load() }
  }

  private func note(_ key: String) -> some View {
    Text(projectsText(key)).nessieText(.footnote, .inkMuted).nessiePageMargin()
  }

  private var locked: Bool { !model.configured && model.saving }

  @ViewBuilder private var form: some View {
    note(model.configured ? "linearBoards.changeHelp" : "linearBoards.createHelp")
    NessieFormField(projectsText("linearBoards.importScope")) {
      NessieSegmentedControl(
        projectsText("linearBoards.importScope"),
        selection: Binding(
          get: { model.draft.wholeTeam ? "team" : "projects" },
          set: { scope in
            var next = model.draft
            next.wholeTeam = scope == "team"
            model.apply(next)
          }),
        options: [
          NessieOption("team", projectsText("linearBoards.wholeTeam")),
          NessieOption("projects", projectsText("linearBoards.selectedProjects"))
        ])
      .disabled(locked)
    }
    .nessiePageMargin()
    note("linearBoards.automaticStates")
    if model.draft.routes.isEmpty { note("linearBoards.noActiveProjects") }
    ForEach(model.draft.routes) { route in routeRows(route) }
    group("linearBoards.general", help: "linearBoards.generalHelp", value: model.draft.fallback) { next, typed in
      var draft = model.draft
      draft.fallback = next
      model.apply(draft, typed: typed)
    }
    group("linearBoards.all", help: "linearBoards.allHelp", value: model.draft.aggregate) { next, typed in
      var draft = model.draft
      draft.aggregate = next
      model.apply(draft, typed: typed)
    }
    if model.configured && !model.draft.isReady {
      NessieNotice(projectsText("linearBoards.held"), tone: .danger).nessiePageMargin()
    }
    if let error = model.error { NessieNotice(error, tone: .danger).nessiePageMargin() }
    if !model.configured {
      NessieButton(
        projectsText(model.saving ? "linearBoards.creating" : "linearBoards.create"), variant: .primary,
        fullWidth: true, isLoading: model.saving
      ) {
        model.error = nil
        Task { await model.flush() }
      }
      .disabled(model.saving || !model.draft.isReady)
      .nessiePageMargin()
    }
  }

  private func update(_ id: String, _ change: (inout LinearRoute) -> Void, typed: Bool = false) {
    var next = model.draft
    guard let index = next.routes.firstIndex(where: { $0.id == id }) else { return }
    change(&next.routes[index])
    model.apply(next, typed: typed)
  }

  @ViewBuilder private func routeRows(_ route: LinearRoute) -> some View {
    if !model.draft.wholeTeam && !route.inactive {
      NessieSwitchRow(
        route.title,
        isOn: Binding(
          get: { route.selected }, set: { on in update(route.id, { $0.selected = on }) }),
        lockedReason: locked ? "" : nil)
    } else {
      Text(route.title).nessieText(.bodyStrong, .ink).nessiePageMargin()
    }
    if route.inactive { note("linearBoards.retained") }
    if model.draft.shows(route) {
      LinearDestinationFields(
        model: model, label: route.title, value: route.destination, disabled: locked || route.inactive
      ) { next, typed in update(route.id, { $0.destination = next }, typed: typed) }
    }
  }

  @ViewBuilder private func group(
    _ title: String, help: String, value: LinearDestination,
    change: @escaping (LinearDestination, Bool) -> Void
  ) -> some View {
    Text(projectsText(title)).nessieText(.bodyStrong, .ink).nessiePageMargin()
    note(help)
    LinearDestinationFields(
      model: model, label: projectsText(title), value: value, disabled: locked, change: change)
  }
}

/// The project, board and board name of one destination, the same for every kind of Linear work.
private struct LinearDestinationFields: View {
  @ObservedObject var model: LinearBoardsModel
  let label: String
  let value: LinearDestination
  let disabled: Bool
  /// The second argument says the change was typed, so it is saved once typing rests.
  let change: (LinearDestination, Bool) -> Void

  private var held: LinearBoardsModel.Destinations? { model.destinations[value.projectID] }
  private var writable: Bool { held?.canModify == true }

  private var eligible: [ChatValue] {
    (held?.boards ?? []).filter { board in
      board.id == value.boardID
        || !board["isDefault"].yes
          && (board["managedSourceId"].text.isEmpty || board["managedSourceId"].text == model.sourceID)
    }
  }

  private var help: String? {
    if model.unread.contains(value.projectID) { return projectsText("linearBoards.boardsError") }
    return held != nil && !writable ? projectsText("linearBoards.projectPermission") : nil
  }

  var body: some View {
    let projectLabel = projectsText("linearBoards.destinationProject", ["name": label])
    let boardLabel = projectsText("linearBoards.destinationBoard", ["name": label])
    let nameLabel = projectsText("linearBoards.boardName", ["name": label])
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieFormField(projectLabel) {
        NessieSelect(
          projectLabel,
          selection: Binding(
            get: { value.projectID },
            set: { id in change(LinearDestination(projectID: id, boardID: "", name: value.name), false) }),
          options: model.projects.map { NessieOption($0.id, $0["name"].text) })
        .disabled(disabled)
      }
      NessieFormField(boardLabel, help: help) {
        NessieSelect(
          boardLabel,
          selection: Binding(
            get: { value.boardID },
            set: { id in
              let name = held?.boards.first { $0.id == id }?["name"].text ?? value.name
              change(LinearDestination(projectID: value.projectID, boardID: id, name: name), false)
            }),
          options: [NessieOption("", projectsText("linearBoards.newBoard"))]
            + eligible.map { NessieOption($0.id, projectsBoardName($0)) })
        .disabled(disabled || !writable)
      }
      NessieFormField(nameLabel) {
        NessieTextField(
          nameLabel,
          text: Binding(
            get: { value.name },
            set: { typed in
              guard typed != value.name else { return }
              change(
                LinearDestination(
                  projectID: value.projectID, boardID: value.boardID, name: String(typed.prefix(120))),
                true)
            }))
        .disabled(disabled || !writable)
      }
    }
    .nessiePageMargin()
    .task(id: value.projectID) { await model.readDestination(value.projectID) }
  }
}
