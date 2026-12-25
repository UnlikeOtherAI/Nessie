import NessieUI
import SwiftUI

/// Table settings: name, what one row is, and who can see the table.
@MainActor
final class TableSettingsModel: ObservableObject {
  @Published var name = ""
  @Published var description = ""
  @Published var audience: TableAudience = .team
  @Published var choices = TableAudienceChoices()
  @Published var problem: String?
  @Published var busy = false
  /// Opening a project's table to the whole team is asked about first.
  @Published var askingWiden = false

  func prepare(_ table: TableListItem) {
    name = table.name
    description = table.description
    audience = TableAudience(table: table)
    problem = nil
  }

  var canSave: Bool {
    !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && audience != .project("") && !busy
  }

  /// Saves what changed. True when there is nothing left to do; a widening asks first.
  func save(_ client: TablesClient, table: TableListItem, widenConfirmed: Bool) async -> Bool {
    guard canSave else { return false }
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    let audienceChanged = audience != TableAudience(table: table)
    if audienceChanged && audience == .team && !widenConfirmed {
      askingWiden = true
      return false
    }
    let nextName = trimmed == table.name ? nil : trimmed
    let nextDescription = description == table.description ? nil : description
    if nextName == nil && nextDescription == nil && !audienceChanged { return true }
    busy = true
    problem = nil
    defer { busy = false }
    do {
      _ = try await client.update(
        table.id, name: nextName, description: nextDescription, audience: audienceChanged ? audience : nil)
      return true
    } catch {
      problem = tablesRefusalMessage(tablesRefusalRead(of: error))
      return false
    }
  }
}

/// The settings sheet's content.
struct TableSettingsForm: View {
  @ObservedObject var settings: TableSettingsModel
  let detail: TableDetail
  let client: TablesClient
  let saved: () async -> Void

  private var teamRefusal: String? {
    guard detail.table.projectId != nil, !detail.access.canWidenToTeam else { return nil }
    return tablesText(
      "settings.widenNotAllowed", ["project": detail.table.project?.name ?? tablesText("list.aProject")])
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let problem = settings.problem {
        NessieNotice(problem, tone: .danger)
      }
      TableIdentityFields(
        name: $settings.name, description: $settings.description, audience: $settings.audience,
        choices: settings.choices, teamRefusal: teamRefusal)
      Text(tablesText("settings.agentsCall", ["key": detail.table.key])).nessieText(.footnote, .inkSubtle)
    }
    .nessiePageMargin()
    .task { settings.choices = await client.audienceChoices() }
    .nessieConfirm(
      tablesText("settings.widenTitle", ["team": tablesText("settings.yourTeam")]),
      isPresented: $settings.askingWiden, confirmTitle: tablesText("settings.widenConfirm"),
      cancelTitle: tablesText("query.saveView.cancel"), destructive: false,
      onConfirm: {
        Task {
          if await settings.save(client, table: detail.table, widenConfirmed: true) { await saved() }
        }
      })
  }
}
