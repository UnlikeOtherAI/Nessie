import NessieUI
import SwiftUI

func requiredAppsText(_ key: String, _ values: [String: String] = [:]) -> String {
  values.reduce(localizedText(key, table: "RequiredApps")) {
    $0.replacingOccurrences(of: "{{" + $1.key + "}}", with: $1.value)
  }
}

/// One app the person's team requires (`GET /api/v1/integrations/mandatory-actions`).
struct RequiredAppAction: Identifiable, Hashable {
  let id: String
  let title: String
  let sortOrder: Int
}

enum RequiredApps {
  /// What the team still asks for. An empty answer, a guest, or a failed read shows nothing.
  static func pending(api: ChatAPI) async -> [RequiredAppAction] {
    guard !api.teamID.isEmpty else { return [] }
    guard let me = try? await api.get("/api/auth/me") else { return [] }
    guard me["context"]["standing"].text != "guest" else { return [] }
    guard let value = try? await api.get("/api/v1/integrations/mandatory-actions") else { return [] }
    return value.items.compactMap { row in
      guard row["kind"].text == "connect_app", UUID(uuidString: row["targetId"].text) != nil,
        !row["title"].text.isEmpty else { return nil }
      return RequiredAppAction(id: row["targetId"].text, title: row["title"].text,
        sortOrder: row["sortOrder"].count)
    }
  }
}

/// The popup at `/required-apps` that asks a person to connect the apps their team requires.
/// The app core decides when it opens (mobile/src/core/services/required-apps.ts).
struct RequiredAppsPage: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  let action: ChatAction
  @State private var rows: [RequiredAppAction] = []
  @State private var shown = false
  @State private var next: String?

  var body: some View {
    Color.clear
      .task {
        rows = await RequiredApps.pending(api: api)
        guard !Task.isCancelled else { return }
        if rows.isEmpty { action("close", "") } else { shown = true }
      }
      // Finish UIKit's dismissal before the app's page replaces the sheet.
      .sheet(isPresented: $shown, onDismiss: {
        NativeChatStatusInk.refresh?()
        if let next { action("navigate", next) } else { action("close", "") }
      }) {
        RequiredAppsSheet(rows: rows) { next = $0 }
          .tint(palette.link)
          .environment(\.colorScheme, palette.contentScheme)
          .background(NativeChatStatusInkObserver())
      }
  }
}

/// The required actions, priority first like the web dialog. Connect opens the person's own connection to
/// the app, which a team without Admin has too, in the sheet's place.
/// Built from NessieUI parts like every other sheet.
struct RequiredAppsSheet: View {
  let rows: [RequiredAppAction]
  let navigate: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var byName: Bool? = false

  private var sorted: [RequiredAppAction] {
    byName == true
      ? rows.sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
      : rows
  }

  var body: some View {
    NessieScreen {
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        Text(requiredAppsText("mandatory.intro")).nessieText(.label, .inkMuted)
        if rows.count > 1 {
          NessieFormField(requiredAppsText("mandatory.sort")) {
            NessieSelect(requiredAppsText("mandatory.sort"), selection: $byName, options: [
              NessieOption(false, requiredAppsText("mandatory.order")),
              NessieOption(true, requiredAppsText("mandatory.name")),
            ])
          }
        }
        ForEach(sorted) { row in
          NessieListRow(
            row.title, accessory: .chevron,
            action: {
              navigate("/settings/apps/" + ClientsLink.segment(row.id))
              dismiss()
            })
        }
      }
      .nessiePageMargin()
    }
    .nessieTopBar(requiredAppsText("mandatory.title"), leading: .close { dismiss() })
  }
}
