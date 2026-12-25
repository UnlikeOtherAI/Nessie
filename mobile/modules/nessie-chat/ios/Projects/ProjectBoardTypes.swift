import NessieUI
import OSLog
import SwiftUI

/// The closed set of marks a type may wear (`TASK_TYPE_ICONS`).
private let boardTypeMarks = [
  "bug", "feature", "epic", "task", "story", "chore", "improvement", "question", "risk", "research",
  "design", "release"
]

/// The board's ticket types: add one, or open one to rename, recolour, re-mark, move or delete it.
struct BoardTypesTab: View {
  @ObservedObject var store: BoardSettingsStore
  let loaded: BoardSettingsStore.Loaded

  @State private var phase: NessieLoadPhase<[ChatValue]> = .loading
  @State private var editing: String?
  @State private var name = ""
  @State private var colour = ""
  @State private var icon = "task"
  @State private var role = "standard"
  @State private var choosingColour = false

  private var path: String { store.boardPath + "/types" }

  var body: some View {
    NessieLoadState(phase, skeleton: .list, retry: { Task { await read() } }, content: { types in
      NessieSection(
        projectsText("taskTypes.title"),
        footer: projectsText(loaded.canModify ? "taskTypes.description" : "taskTypes.permission")
      ) {
        if types.isEmpty { NessieEmptyState(projectsText("taskTypes.empty"), icon: .shapes) }
        ForEach(types, id: \.id) { type in
          BoardVocabularyRow(
            title: projectsTypeName(type), detail: detail(type), colour: type["color"].text,
            action: loaded.canModify ? { editing = type.id } : nil)
        }
      }
      .nessieSheet(
        projectsText("taskTypes.edit", ["name": held(types).map(projectsTypeName) ?? ""]),
        isPresented: Binding(get: { editing != nil }, set: { if !$0 { editing = nil } }), size: .large
      ) {
        if let type = held(types) {
          BoardTypeEditor(store: store, type: type, types: types) { editing = nil }
        }
      }
      if loaded.canModify { adder(count: types.count) }
    })
    .task(id: store.revision) { await read() }
  }

  private func held(_ types: [ChatValue]) -> ChatValue? { types.first { $0.id == editing } }

  private func detail(_ type: ChatValue) -> String {
    let count = type["taskCount"].count
    return projectsDetails(
      projectsText("taskTypes.icons." + type["icon"].text),
      type["role"].text == "epic" ? projectsText("taskTypes.holdsTickets") : nil,
      count > 0 ? projectsCount("taskTypes.ticketCount", count) : projectsText("taskTypes.noTickets"))
  }

  private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

  private func adder(count: Int) -> some View {
    let chosen = colour.isEmpty ? TicketColour.palette[count % TicketColour.palette.count].hex : colour
    return Group {
      NessieFormField(projectsText("taskTypes.newTypeName")) {
        NessieTextField(projectsText("taskTypes.namePlaceholder"), text: $name)
      }
      .nessiePageMargin()
      BoardVocabularyRow(
        title: projectsText("taskTypes.newTypeColour"), detail: TicketColour.name(chosen), colour: chosen
      ) { choosingColour = true }
        .nessieSheet(projectsText("taskTypes.newTypeColour"), isPresented: $choosingColour, size: .large) {
          TicketColourSheet(title: projectsText("taskTypes.newTypeColour"), current: chosen) { colour = $0 }
        }
      NessieFormField(projectsText("taskTypes.newTypeIcon")) { BoardTypeMarkSelect(icon: $icon) }
        .nessiePageMargin()
      NessieFormField(projectsText("taskTypes.roleLegend"), help: projectsText("taskTypes.roleFixedHint")) {
        NessieSelect(
          projectsText("taskTypes.roleLegend"), selection: $role,
          options: [
            NessieOption("standard", projectsText("taskTypes.roleStandard")),
            NessieOption("epic", projectsText("taskTypes.roleEpic"))
          ])
      }
      .nessiePageMargin()
      NessieButton(
        projectsText("taskTypes.newType"), variant: .primary, fullWidth: true, isLoading: store.busy
      ) { Task { await add(chosen) } }
        .disabled(trimmed.isEmpty)
        .nessiePageMargin()
    }
  }

  private func add(_ chosen: String) async {
    let done = await store.change(projectsText("taskTypes.addError"), refusal: boardTypeRefusal) {
      _ = try await store.api.get(path, "POST", ["name": trimmed, "color": chosen, "icon": icon, "role": role])
    }
    if done {
      name = ""
      colour = ""
      icon = "task"
      role = "standard"
    }
  }

  private func read() async {
    do {
      let types = try await store.api.get(path, forceNetwork: true)["types"].items
      guard !Task.isCancelled, store.api.isActive else { return }
      phase = .loaded(types.sorted { $0["position"].count < $1["position"].count })
    } catch {
      guard !Task.isCancelled, store.api.isActive else { return }
      BoardSettingsStore.log.notice("Board types were not read: \(error.localizedDescription, privacy: .public)")
      phase = .failed(projectsText("taskTypes.loadError"))
    }
  }
}

/// A taken name, or a replacement the epic rules refuse, in the web's words.
private func boardTypeRefusal(_ failure: ChatFailure) -> String? {
  if failure.code == "TYPE_NAME_TAKEN" { return projectsText("taskTypes.duplicateName") }
  guard failure.code == "TYPE_REPLACEMENT_INVALID" else { return nil }
  let tickets = failure.details["ticketsWithParent"].count
  if tickets > 0 { return projectsCount("taskTypes.deleteTicketsInEpic", tickets) }
  let epics = failure.details["epicsWithChildren"].count
  return epics > 0 ? projectsCount("taskTypes.deleteEpicsHold", epics) : nil
}

private struct BoardTypeMarkSelect: View {
  @Binding var icon: String

  var body: some View {
    NessieSelect(
      projectsText("taskTypes.newTypeIcon"), selection: $icon,
      options: boardTypeMarks.map {
        NessieOption($0, projectsText("taskTypes.icons." + $0), icon: projectsTypeIcon(.object(["icon": .string($0)])))
      })
  }
}

private struct BoardTypeEditor: View {
  @ObservedObject var store: BoardSettingsStore
  let type: ChatValue
  let types: [ChatValue]
  let close: () -> Void

  @State private var name = ""
  @State private var icon = ""
  @State private var choosingColour = false
  @State private var replacement = ""

  private var shownName: String { projectsTypeName(type) }
  private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var path: String { store.boardPath + "/types/" + ClientsLink.segment(type.id) }
  private var position: Int { types.firstIndex { $0.id == type.id } ?? 0 }
  private var count: Int { type["taskCount"].count }
  private var holding: Int { type["role"].text == "epic" ? type["epicsHoldingTickets"].count : 0 }
  private var offered: [ChatValue] {
    types.filter { $0.id != type.id && (holding == 0 || $0["role"].text == "epic") }
  }
  /// Delete waits for a choice: "No type" is a decision too, never a default.
  private var choiceMade: Bool { !(holding > 0 && offered.isEmpty) && (count == 0 || !replacement.isEmpty) }

  var body: some View {
    let colour = type["color"].text
    return VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieFormField(projectsText("taskTypes.nameOf", ["name": shownName]), isRequired: true) {
        NessieTextField(projectsText("taskTypes.namePlaceholder"), text: $name)
      }
      .nessiePageMargin()
      NessieButton(projectsText("common.save"), variant: .primary, fullWidth: true, isLoading: store.busy) {
        Task { await update(["name": trimmed], "taskTypes.renameError") }
      }
      .disabled(trimmed.isEmpty || trimmed == shownName)
      .nessiePageMargin()
      BoardVocabularyRow(
        title: projectsText("taskTypes.colourOf", ["name": shownName]), detail: TicketColour.name(colour),
        colour: colour
      ) { choosingColour = true }
        .nessieSheet(
          projectsText("taskTypes.colourOf", ["name": shownName]), isPresented: $choosingColour, size: .large
        ) {
          TicketColourSheet(title: projectsText("taskTypes.colourOf", ["name": shownName]), current: colour) { next in
            Task { await update(["color": next], "taskTypes.recolourError") }
          }
        }
      NessieFormField(projectsText("taskTypes.iconOf", ["name": shownName])) { BoardTypeMarkSelect(icon: $icon) }
        .nessiePageMargin()
        .onChange(of: icon) { _, next in
          guard !next.isEmpty, next != type["icon"].text else { return }
          Task { await update(["icon": next], "taskTypes.iconError") }
        }
      moves
      removal
    }
    .task(id: type.id) {
      name = shownName
      icon = type["icon"].text
      replacement = ""
    }
  }

  @ViewBuilder private var moves: some View {
    if types.count > 1 {
      NessieSection {
        if position > 0 {
          NessieListRow(projectsText("taskTypes.moveUp", ["name": shownName]), leading: .icon(.arrowUp)) {
            Task { await update(["position": position - 1], "taskTypes.reorderError") }
          }
        }
        if position < types.count - 1 {
          NessieListRow(projectsText("taskTypes.moveDown", ["name": shownName]), leading: .icon(.arrowDown)) {
            Task { await update(["position": position + 1], "taskTypes.reorderError") }
          }
        }
      }
    }
  }

  @ViewBuilder private var removal: some View {
    Text(count > 0
      ? projectsCount("taskTypes.deleteBody", count).replacingOccurrences(of: "{{name}}", with: shownName)
      : projectsText("taskTypes.deleteNoTickets"))
      .nessieText(.footnote, .inkMuted)
      .nessiePageMargin()
    if holding > 0 {
      NessieNotice(
        projectsCount(offered.isEmpty ? "taskTypes.deleteNoEpicLeft" : "taskTypes.deleteEpicsHold", holding),
        tone: .warning)
        .nessiePageMargin()
    }
    if count > 0 {
      NessieFormField(projectsText("taskTypes.replacementLabel")) {
        NessieSelect(projectsText("taskTypes.replacementChoose"), selection: $replacement, options: choices)
      }
      .nessiePageMargin()
    }
    NessieButton(
      projectsText("taskTypes.deleteType"), variant: .primary, destructive: true, fullWidth: true,
      isLoading: store.busy
    ) { Task { await delete() } }
      .disabled(!choiceMade)
      .nessiePageMargin()
  }

  private var choices: [NessieOption<String>] {
    var options = [NessieOption("", projectsText("taskTypes.replacementChoose"))]
    if holding == 0 { options.append(NessieOption("none", projectsText("taskTypes.noType"))) }
    return options + offered.map { NessieOption($0.id, projectsTypeName($0)) }
  }

  private func update(_ body: [String: Any], _ failure: String) async {
    await store.change(projectsText(failure), refusal: boardTypeRefusal) {
      _ = try await store.api.get(path, "PATCH", body)
    }
  }

  private func delete() async {
    let next: Any = replacement.isEmpty || replacement == "none" ? NSNull() : replacement
    let done = await store.change(projectsText("taskTypes.deleteError"), refusal: boardTypeRefusal) {
      _ = try await store.api.get(path + "/delete", "POST", ["replacementTypeId": next])
    }
    if done { close() }
  }
}
