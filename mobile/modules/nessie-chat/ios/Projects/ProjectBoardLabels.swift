import NessieUI
import OSLog
import SwiftUI

private let labelProviders = ["github": "GitHub", "linear": "Linear", "jira": "Jira", "trello": "Trello"]

/// The board's labels: add one, or open one to rename, recolour or delete it. A label a connected
/// source owns keeps the source's name.
struct BoardLabelsTab: View {
  @ObservedObject var store: BoardSettingsStore
  let loaded: BoardSettingsStore.Loaded

  @State private var phase: NessieLoadPhase<[ChatValue]> = .loading
  @State private var editing: String?
  @State private var name = ""
  @State private var colour = ""
  @State private var choosingColour = false

  private var path: String { store.boardPath + "/labels" }

  var body: some View {
    NessieLoadState(phase, skeleton: .list, retry: { Task { await read() } }, content: { labels in
      NessieSection(
        projectsText("boardSettings.labels"),
        footer: projectsText(loaded.canModify ? "labelSettings.description" : "labelSettings.permission")
      ) {
        if labels.isEmpty { NessieEmptyState(projectsText("labelSettings.empty"), icon: .bookmark) }
        ForEach(labels, id: \.id) { label in
          BoardVocabularyRow(
            title: label["name"].text, detail: detail(label), colour: label["color"].text,
            action: loaded.canModify ? { editing = label.id } : nil)
        }
      }
      .nessieSheet(
        projectsText("labelSettings.nameOf", ["name": held(labels)?["name"].text ?? ""]),
        isPresented: Binding(get: { editing != nil }, set: { if !$0 { editing = nil } }), size: .large
      ) {
        if let label = held(labels) {
          BoardLabelEditor(store: store, label: label) { editing = nil }
        }
      }
      if loaded.canModify { adder(count: labels.count) }
    })
    .task(id: store.revision) { await read() }
  }

  private func held(_ labels: [ChatValue]) -> ChatValue? { labels.first { $0.id == editing } }

  private func detail(_ label: ChatValue) -> String {
    let count = label["taskCount"].count
    return projectsDetails(
      labelProviders[label["source"]["provider"].text],
      count > 0 ? projectsCount("labelSettings.ticketCount", count) : nil)
  }

  private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

  private func adder(count: Int) -> some View {
    let chosen = colour.isEmpty ? TicketColour.palette[count % TicketColour.palette.count].hex : colour
    return Group {
      NessieFormField(projectsText("labelSettings.newLabelName")) {
        NessieTextField(projectsText("labelSettings.labelNamePlaceholder"), text: $name)
      }
      .nessiePageMargin()
      BoardVocabularyRow(
        title: projectsText("labelSettings.newLabelColour"), detail: TicketColour.name(chosen), colour: chosen
      ) { choosingColour = true }
        .nessieSheet(projectsText("labelSettings.newLabelColour"), isPresented: $choosingColour, size: .large) {
          TicketColourSheet(title: projectsText("labelSettings.newLabelColour"), current: chosen) { colour = $0 }
        }
      NessieButton(
        projectsText("common.add"), variant: .primary, fullWidth: true, isLoading: store.busy
      ) { Task { await add(chosen) } }
        .disabled(trimmed.isEmpty)
        .nessiePageMargin()
    }
  }

  private func add(_ chosen: String) async {
    let done = await store.change(projectsText("labelSettings.addError"), refusal: boardLabelRefusal) {
      _ = try await store.api.get(path, "POST", ["name": trimmed, "color": chosen])
    }
    if done {
      name = ""
      colour = ""
    }
  }

  private func read() async {
    do {
      let labels = try await store.api.get(path, forceNetwork: true)["labels"].items
      guard !Task.isCancelled, store.api.isActive else { return }
      phase = .loaded(labels.sorted { $0["name"].text.localizedCompare($1["name"].text) == .orderedAscending })
    } catch {
      guard !Task.isCancelled, store.api.isActive else { return }
      BoardSettingsStore.log.notice("Board labels were not read: \(error.localizedDescription, privacy: .public)")
      phase = .failed(projectsText("labelSettings.loadError"))
    }
  }
}

private func boardLabelRefusal(_ failure: ChatFailure) -> String? {
  failure.code == "LABEL_NAME_TAKEN" ? projectsText("labelSettings.duplicateName") : nil
}

/// A row of the board's own vocabulary: its colour, its name and how much it is used.
struct BoardVocabularyRow: View {
  let title: String
  let detail: String
  let colour: String
  var action: (() -> Void)?

  var body: some View {
    Button {
      action?()
    } label: {
      NessieRowLayout {
        TicketColourDot(hex: colour)
      } content: {
        VStack(alignment: .leading, spacing: NessieSpace.s2) {
          Text(title).nessieText(.body, .ink)
          if !detail.isEmpty { Text(detail).nessieText(.footnote, .inkMuted) }
        }
      } trailing: {
        if action != nil { NessieIcon(.chevronRight, size: .sm, role: .inkMuted) }
      }
    }
    .buttonStyle(.nessiePressable)
    .disabled(action == nil)
  }
}

private struct BoardLabelEditor: View {
  @ObservedObject var store: BoardSettingsStore
  let label: ChatValue
  let close: () -> Void

  @State private var name = ""
  @State private var choosingColour = false
  @State private var confirming = false

  private var provider: String? { labelProviders[label["source"]["provider"].text] }
  private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var path: String { store.boardPath + "/labels/" + ClientsLink.segment(label.id) }

  var body: some View {
    let current = label["color"].text
    let count = label["taskCount"].count
    return VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let provider {
        NessieNotice(projectsText("labelSettings.providerOwnsName", ["provider": provider]), tone: .info)
          .nessiePageMargin()
      } else {
        NessieFormField(projectsText("labelSettings.nameOf", ["name": label["name"].text]), isRequired: true) {
          NessieTextField(projectsText("labelSettings.labelNamePlaceholder"), text: $name)
        }
        .nessiePageMargin()
        NessieButton(projectsText("common.save"), variant: .primary, fullWidth: true, isLoading: store.busy) {
          Task { await update(["name": trimmed], "labelSettings.renameError") }
        }
        .disabled(trimmed.isEmpty || trimmed == label["name"].text)
        .nessiePageMargin()
      }
      BoardVocabularyRow(
        title: projectsText("labelSettings.colourOf", ["name": label["name"].text]),
        detail: TicketColour.name(current), colour: current
      ) { choosingColour = true }
        .nessieSheet(
          projectsText("labelSettings.colourOf", ["name": label["name"].text]), isPresented: $choosingColour,
          size: .large
        ) {
          TicketColourSheet(title: projectsText("labelSettings.colourOf", ["name": label["name"].text]),
                            current: current) { next in
            Task { await update(["color": next], "labelSettings.recolourError") }
          }
        }
      NessieSection {
        NessieListRow(
          projectsText("labelSettings.deleteLabel"), leading: .icon(.trash, tone: .danger), destructive: true
        ) { confirming = true }
      }
    }
    .task(id: label.id) { name = label["name"].text }
    .nessieConfirm(
      projectsText("labelSettings.deleteTitle", ["name": label["name"].text]), isPresented: $confirming,
      message: count > 0 ? projectsText("labelSettings.deleteBody", ["count": String(count)])
        : projectsText("labelSettings.noTicketCarries"),
      confirmTitle: projectsText("labelSettings.deleteLabel"), cancelTitle: projectsText("common.cancel")
    ) { Task { await delete() } }
  }

  private func update(_ body: [String: Any], _ failure: String) async {
    await store.change(projectsText(failure), refusal: boardLabelRefusal) {
      _ = try await store.api.get(path, "PATCH", body)
    }
  }

  private func delete() async {
    let done = await store.change(projectsText("labelSettings.deleteError")) {
      _ = try await store.api.get(path, "DELETE")
    }
    if done { close() }
  }
}
