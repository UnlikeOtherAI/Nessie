import SwiftUI

struct TeamPickerSnapshot: Decodable {
  let owner: String
  let revision: Int
  let model: TeamPicker
}

final class TeamPickerState: ObservableObject {
  @Published var snapshot: TeamPickerSnapshot? {
    didSet { if let snapshot { shown = snapshot } }
  }
  /// What the sheet says, also while it closes and there is nothing left to choose.
  private(set) var shown: TeamPickerSnapshot?

  func closed() {
    if snapshot == nil { shown = nil }
  }
}

/// A system sheet belongs to the shell, so opening it preserves the navigation stack beneath it.
struct TeamPickerHost: View {
  @ObservedObject var state: TeamPickerState
  let send: (TeamPickerSnapshot, String) -> Void

  /// One sheet for as long as there is anything to show. It is up from the press, with the teams it
  /// had last or a loading mark, and the page's own rows take their place in it.
  private var presented: Binding<Bool> {
    Binding(get: { state.snapshot != nil }, set: { next in
      if !next, let current = state.snapshot { send(current, "close") }
    })
  }

  var body: some View {
    Color.clear.sheet(isPresented: presented, onDismiss: {
      state.closed()
      NativeChatStatusInk.refresh?()
    }, content: {
      TeamPickerSheet(state: state, send: send)
        .background(NativeChatStatusInkObserver())
        .presentationDragIndicator(.visible)
        .presentationDetents([.medium, .large])
    })
  }
}

private struct TeamPickerSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var state: TeamPickerState
  let send: (TeamPickerSnapshot, String) -> Void

  var body: some View {
    if let current = state.shown {
      let model = current.model
      NavigationStack {
        List {
          ForEach(model.teams, id: \.id) { row in
            Button { send(current, row.id) } label: {
              HStack(spacing: 12) {
                ChatAvatar(
                  name: row.title, photo: row.image ?? "", teamMark: true, size: 34,
                  background: palette.controlSurface, foreground: palette.text)
                TeamPickerLabel(row: row)
                Spacer()
                if row.busy { ProgressView().tint(palette.link) }
                else if row.selected { Image(systemName: "checkmark").foregroundStyle(palette.text) }
              }.contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .listRowBackground(palette.surface.overlay(row.selected ? palette.contentSelection : Color.clear))
            .listRowSeparatorTint(palette.divider)
            .accessibilityAddTraits(row.selected ? .isSelected : [])
          }
          if !model.invitations.isEmpty {
            Section(model.invitationsTitle) {
              ForEach(model.invitations, id: \.id) { row in
                VStack(alignment: .leading, spacing: 8) {
                  TeamPickerLabel(row: row)
                  HStack {
                    Button { send(current, row.id) } label: {
                      Text(model.acceptLabel).foregroundStyle(palette.contentOnAccent)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(palette.contentAccent)
                    .accessibilityLabel([model.acceptLabel, row.title].joined(separator: ", "))
                    if let decline = model.declineLabel {
                      Button(decline) { send(current, "decline/" + row.id) }
                        .buttonStyle(.bordered)
                        .foregroundStyle(palette.text)
                        .accessibilityLabel([decline, row.title].joined(separator: ", "))
                    }
                    if row.busy { ProgressView().tint(palette.textMuted) }
                  }
                }
                .listRowBackground(palette.surface)
                .listRowSeparatorTint(palette.divider)
              }
            }
          }
          if let add = model.addLabel {
            Button { send(current, "add") } label: {
              Label(add, systemImage: "plus").foregroundStyle(palette.text)
            }.listRowBackground(palette.surface)
          }
          if let error = model.error {
            Text(error).foregroundStyle(palette.danger).listRowBackground(palette.surface)
          }
          if model.teams.isEmpty && model.invitations.isEmpty && model.addLabel == nil {
            if model.loading {
              ProgressView().tint(palette.link).frame(maxWidth: .infinity).listRowBackground(palette.surface)
            } else {
              Text(model.emptyLabel).foregroundStyle(palette.textMuted).listRowBackground(palette.surface)
            }
          }
        }
        .disabled(model.busy)
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background { palette.groupedSurface }
        .foregroundStyle(palette.text)
        .navigationTitle(model.title.isEmpty ? L("Switch team") : model.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(palette.surface, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .toolbarColorScheme(palette.contentScheme, for: .navigationBar)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button { send(current, "close") } label: {
              Image(systemName: "xmark").foregroundStyle(palette.text)
            }
              .accessibilityLabel(model.closeLabel.isEmpty ? L("Close") : model.closeLabel)
              .accessibilityIdentifier("nessie.team-picker.close")
              .disabled(model.busy)
          }
        }
      }
      .environment(\.colorScheme, palette.contentScheme)
      .tint(palette.link)
      .presentationBackground { palette.groupedSurface }
      .interactiveDismissDisabled(model.busy)
      .allowsHitTesting(state.snapshot != nil)
    }
  }
}

private struct TeamPickerLabel: View {
  @EnvironmentObject private var palette: ChatPalette
  let row: TeamPickerRow
  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(row.title).font(.body.weight(row.selected ? .semibold : .medium)).foregroundStyle(palette.text)
      if let marker = row.organizationMarker { Text(marker).font(.caption).foregroundStyle(palette.textMuted) }
      if let detail = row.detail { Text(detail).font(.subheadline).foregroundStyle(palette.textMuted) }
    }
  }
}
