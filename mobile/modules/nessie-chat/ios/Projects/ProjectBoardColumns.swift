import NessieUI
import OSLog
import SwiftUI

/// The stages a column can stand for, in the order the web lists them.
private let boardStages = ["todo", "in_progress", "review", "done"]

/// The board's columns: add one, or open one to rename, mark, move or delete it. A board with a
/// connected source also says which stage and which of its states each column shows.
struct BoardColumnsTab: View {
  @ObservedObject var store: BoardSettingsStore
  let loaded: BoardSettingsStore.Loaded

  @State private var sources: [ChatValue] = []
  @State private var sourcesFailed = false
  @State private var name = ""
  @State private var icon = ""
  @State private var stage = "todo"
  @State private var editing: String?

  private var columns: [ChatValue] {
    loaded.board["columns"].items.sorted { $0["position"].count < $1["position"].count }
  }
  private var editable: Bool { loaded.canModify && !loaded.managed }

  var body: some View {
    if sourcesFailed {
      NessieNotice(projectsText("boardSettings.sourcesError"), tone: .danger).nessiePageMargin()
    }
    NessieSection(
      projectsText("boardSettings.columns"), footer: projectsText(description)
    ) {
      ForEach(columns, id: \.id) { column in
        NessieListRow(
          title(column),
          subtitle: sources.isEmpty ? nil : projectsText("boardSettings.stage." + column["category"].text),
          leading: .icon(.columns), accessory: editable ? .chevron : .none,
          action: editable ? { editing = column.id } : nil)
      }
    }
    .task(id: store.revision) { await readSources() }
    .nessieSheet(
      projectsText("boardSettings.columnName"),
      isPresented: Binding(get: { editing != nil }, set: { if !$0 { editing = nil } }), size: .large
    ) {
      if let column = columns.first(where: { $0.id == editing }) {
        BoardColumnEditor(
          store: store, column: column, order: columns.map(\.id), sources: sources,
          title: title(column)
        ) { editing = nil }
      }
    }
    if editable { adder }
  }

  private var description: String {
    if loaded.managed { return "linearBoards.automaticStates" }
    if !loaded.canModify { return "boardSettings.columnsMemberDescription" }
    return sources.isEmpty ? "boardSettings.columnsDescription" : "boardSettings.columnsMappingDescription"
  }

  private func title(_ column: ChatValue) -> String {
    let emoji = column["iconEmoji"].text
    return (emoji.isEmpty ? "" : emoji + " ") + projectsColumnName(column)
  }

  private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

  @ViewBuilder private var adder: some View {
    let error = BoardNameRule.column.error(trimmed, required: false)
    NessieFormField(projectsText("boardSettings.newColumnName"), error: error) {
      NessieTextField(projectsText("boardSettings.newColumnNamePlaceholder"), text: $name, hasError: error != nil)
    }
    .nessiePageMargin()
    NessieFormField(projectsText("columnIcon.choose")) {
      NessieTextField(projectsText("columnIcon.choose"), text: $icon)
    }
    .nessiePageMargin()
    if !sources.isEmpty {
      NessieFormField(projectsText("boardSettings.newColumnCategory")) { BoardStageSelect(stage: $stage) }
        .nessiePageMargin()
    }
    NessieButton(
      projectsText("boardSettings.addColumn"), variant: .primary, fullWidth: true, isLoading: store.busy
    ) { Task { await add() } }
      .disabled(trimmed.isEmpty || error != nil)
      .nessiePageMargin()
  }

  private func add() async {
    guard BoardNameRule.column.error(trimmed) == nil else { return }
    let emoji = icon.trimmingCharacters(in: .whitespacesAndNewlines)
    let body: [String: Any] = [
      "name": trimmed, "category": sources.isEmpty ? "todo" : stage,
      "iconEmoji": emoji.isEmpty ? NSNull() : emoji
    ]
    let done = await store.change(projectsText("boardSettings.addColumnError")) {
      _ = try await store.api.get(store.boardPath + "/columns", "POST", body)
    }
    if done {
      name = ""
      icon = ""
    }
  }

  /// The states of the sources connected to this board; without them columns have no mapping to show.
  private func readSources() async {
    guard editable else { return }
    do {
      let read = try await store.api.get(
        store.projectPath + "/sources?boardId=" + ClientsLink.segment(store.boardID), forceNetwork: true).items
      guard !Task.isCancelled, store.api.isActive else { return }
      sources = read.filter { $0["boardId"].text == store.boardID }
      sourcesFailed = false
    } catch {
      guard !Task.isCancelled, store.api.isActive else { return }
      BoardSettingsStore.log.notice("Board sources were not read: \(error.localizedDescription, privacy: .public)")
      sourcesFailed = true
    }
  }
}

private struct BoardStageSelect: View {
  @Binding var stage: String

  var body: some View {
    NessieSelect(
      projectsText("boardSettings.columnCategory"), selection: $stage,
      options: boardStages.map { NessieOption($0, projectsText("boardSettings.stage." + $0)) })
  }
}

private struct BoardSourceState {
  let sourceID: String
  let externalID: String
  let title: String
  var key: String { sourceID + ":" + externalID }
}

/// One column in its sheet. Its words save together; the stage, a shown state and a move save at once.
private struct BoardColumnEditor: View {
  @ObservedObject var store: BoardSettingsStore
  let column: ChatValue
  let order: [String]
  let sources: [ChatValue]
  let title: String
  let close: () -> Void

  @State private var name = ""
  @State private var icon = ""
  @State private var stage = ""
  @State private var confirming = false

  private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var position: Int { order.firstIndex(of: column.id) ?? 0 }
  private var path: String { store.boardPath + "/columns/" + ClientsLink.segment(column.id) }

  var body: some View {
    let nameError = BoardNameRule.column.error(trimmed)
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieFormField(projectsText("boardSettings.columnName"), isRequired: true, error: nameError) {
        NessieTextField(projectsText("boardSettings.columnName"), text: $name, hasError: nameError != nil)
      }
      .nessiePageMargin()
      NessieFormField(projectsText("columnIcon.choose")) {
        NessieTextField(projectsText("columnIcon.choose"), text: $icon)
      }
      .nessiePageMargin()
      NessieButton(projectsText("common.save"), variant: .primary, fullWidth: true, isLoading: store.busy) {
        Task { await saveWords() }
      }
      .disabled(nameError != nil)
      .nessiePageMargin()
      if !sources.isEmpty { mapping }
      NessieSection {
        if position > 0 {
          NessieListRow(projectsText("boardMove.up"), leading: .icon(.arrowUp)) {
            Task { await update(["position": position - 1], "boardSettings.reorderError") }
          }
        }
        if position < order.count - 1 {
          NessieListRow(projectsText("boardMove.down"), leading: .icon(.arrowDown)) {
            Task { await update(["position": position + 1], "boardSettings.reorderError") }
          }
        }
        NessieListRow(projectsText("common.delete"), leading: .icon(.trash, tone: .danger), destructive: true) {
          confirming = true
        }
      }
    }
    .task(id: column.id) {
      name = column["name"].text
      icon = column["iconEmoji"].text
      stage = column["category"].text
    }
    .nessieConfirm(
      projectsText("boardSettings.deleteColumnTitle", ["name": title]), isPresented: $confirming,
      message: projectsText("boardSettings.deleteColumnBody"), confirmTitle: projectsText("common.delete"),
      cancelTitle: projectsText("common.cancel")
    ) { Task { await delete() } }
  }

  @ViewBuilder private var mapping: some View {
    NessieFormField(projectsText("boardSettings.columnCategory")) { BoardStageSelect(stage: $stage) }
      .nessiePageMargin()
      .onChange(of: stage) { _, next in
        guard !next.isEmpty, next != column["category"].text else { return }
        Task { await update(["category": next], "boardSettings.changeCategoryError") }
      }
    let matching = states
    if !matching.isEmpty {
      NessieSection(
        projectsText("boardSettings.shows"),
        footer: column["stateBindings"].items.isEmpty ? projectsText("boardSettings.everythingInStage") : nil
      ) {
        ForEach(matching, id: \.key) { state in
          NessieSwitchRow(
            state.title,
            isOn: Binding(
              get: { bound(state) },
              set: { _ in Task { await toggle(state) } }))
        }
      }
    }
  }

  private var states: [BoardSourceState] {
    sources.flatMap { source in
      source["stateMapping"].items
        .filter { $0["category"].text == column["category"].text }
        .map { entry in
          BoardSourceState(sourceID: source.id, externalID: entry["externalStateId"].text,
                 title: source["name"].text + " · " + entry["externalStateName"].text)
        }
    }
  }

  private func bound(_ state: BoardSourceState) -> Bool {
    column["stateBindings"].items.contains {
      $0["sourceId"].text == state.sourceID && $0["externalStateId"].text == state.externalID
    }
  }

  private func toggle(_ state: BoardSourceState) async {
    var next = column["stateBindings"].items.map {
      ["sourceId": $0["sourceId"].text, "externalStateId": $0["externalStateId"].text]
    }
    if bound(state) {
      next.removeAll { $0["sourceId"] == state.sourceID && $0["externalStateId"] == state.externalID }
    } else {
      next.append(["sourceId": state.sourceID, "externalStateId": state.externalID])
    }
    await update(["stateBindings": next], "boardSettings.bindingError")
  }

  private func saveWords() async {
    guard BoardNameRule.column.error(trimmed) == nil else { return }
    let emoji = icon.trimmingCharacters(in: .whitespacesAndNewlines)
    await update(
      ["name": trimmed, "iconEmoji": emoji.isEmpty ? NSNull() : emoji], "boardSettings.renameColumnError")
  }

  private func update(_ body: [String: Any], _ failure: String) async {
    await store.change(projectsText(failure)) { _ = try await store.api.get(path, "PATCH", body) }
  }

  private func delete() async {
    let done = await store.change(projectsText("boardSettings.saveError")) {
      _ = try await store.api.get(path, "DELETE")
    }
    if done { close() }
  }
}
