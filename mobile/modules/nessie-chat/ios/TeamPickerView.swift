import SwiftUI

struct TeamPickerSnapshot: Decodable {
  let owner: String
  let revision: Int
  let model: TeamPicker
}

final class TeamPickerState: ObservableObject {
  @Published var snapshot: TeamPickerSnapshot?
}

/// A system sheet belongs to the shell, so opening it preserves the navigation stack beneath it.
struct TeamPickerHost: View {
  @ObservedObject var state: TeamPickerState
  let send: (TeamPickerSnapshot, String) -> Void

  private struct Presentation: Identifiable { let id: String }
  private var presentation: Binding<Presentation?> {
    Binding(get: { state.snapshot.map { Presentation(id: $0.owner) } }, set: { next in
      if next == nil, let current = state.snapshot { send(current, "close") }
    })
  }

  var body: some View {
    Color.clear.sheet(item: presentation) { item in
      TeamPickerSheet(state: state, owner: item.id, send: send)
        .presentationDragIndicator(.visible)
        .presentationDetents([.medium, .large])
    }
  }
}

private struct TeamPickerSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var state: TeamPickerState
  let owner: String
  let send: (TeamPickerSnapshot, String) -> Void

  var body: some View {
    if let current = state.snapshot, current.owner == owner {
      let model = current.model
      NavigationStack {
        List {
          ForEach(model.teams, id: \.id) { row in
            Button { send(current, row.id) } label: {
              HStack(spacing: 12) {
                ChatAvatar(name: row.title, photo: row.image ?? "", size: 32, background: palette.accent)
                TeamPickerLabel(row: row)
                Spacer()
                if row.busy { ProgressView() }
                else if row.selected { Image(systemName: "checkmark").foregroundStyle(palette.accent) }
              }.contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(row.selected ? .isSelected : [])
          }
          if !model.invitations.isEmpty {
            Section(model.invitationsTitle) {
              ForEach(model.invitations, id: \.id) { row in
                HStack {
                  TeamPickerLabel(row: row)
                  Spacer()
                  Button(row.busy ? model.acceptingLabel : model.acceptLabel) { send(current, row.id) }
                    .buttonStyle(.bordered)
                    .accessibilityLabel([model.acceptLabel, row.title].joined(separator: ", "))
                }
              }
            }
          }
          if let add = model.addLabel {
            Button { send(current, "add") } label: { Label(add, systemImage: "plus") }
          }
          if let error = model.error { Text(error).foregroundStyle(.red) }
          if model.teams.isEmpty && model.invitations.isEmpty && model.addLabel == nil {
            if model.loading { ProgressView().frame(maxWidth: .infinity) }
            else { Text(model.emptyLabel).foregroundStyle(.secondary) }
          }
        }
        .disabled(model.busy)
        .listStyle(.insetGrouped)
        .navigationTitle(model.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button { send(current, "close") } label: { Image(systemName: "xmark") }
              .accessibilityLabel(model.closeLabel).disabled(model.busy)
          }
        }
      }
      .interactiveDismissDisabled(model.busy)
    }
  }
}

private struct TeamPickerLabel: View {
  let row: TeamPickerRow
  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(row.title).font(.body)
      if let marker = row.organizationMarker { Text(marker).font(.caption).foregroundStyle(.secondary) }
      if let detail = row.detail { Text(detail).font(.subheadline).foregroundStyle(.secondary) }
    }
  }
}
