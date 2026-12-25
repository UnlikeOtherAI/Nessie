import NessieUI
import SwiftUI

/// A project a table can belong to.
struct TableProjectChoice: Hashable, Identifiable {
  let id: String
  let name: String
}

/// The projects a table may be limited to, and whether the reader is a guest, who has their
/// projects and not the team.
struct TableAudienceChoices: Hashable {
  var projects: [TableProjectChoice] = []
  var isGuest = false

  /// Where a new table starts: the project it was opened from, else the whole team.
  func initialAudience(projectID: String?) -> TableAudience {
    if let projectID { return .project(projectID) }
    return isGuest ? .project("") : .team
  }
}

/// Name, "What is one row?" and "Who can see and change it", shared by New table and Table settings.
struct TableIdentityFields: View {
  @Binding var name: String
  @Binding var description: String
  @Binding var audience: TableAudience
  let choices: TableAudienceChoices
  /// Why the whole team cannot be picked; nil when it can.
  var teamRefusal: String?

  var body: some View {
    NessieFormField(tablesText("newTable.name"), isRequired: true) {
      NessieTextField(tablesText("newTable.namePlaceholder"), text: $name)
        .accessibilityIdentifier("nessie.native.tables.newName")
    }
    NessieFormField(tablesText("newTable.description")) {
      NessieTextField(tablesText("newTable.descriptionPlaceholder"), text: $description)
    }
    NessieFormField(tablesText("audience.label")) {
      TableAudiencePicker(audience: $audience, choices: choices, teamRefusal: teamRefusal)
    }
  }
}

/// The whole team, or one project.
struct TableAudiencePicker: View {
  @Binding var audience: TableAudience
  let choices: TableAudienceChoices
  /// Why the whole team cannot be picked; nil when it can.
  var teamRefusal: String?

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      if !choices.isGuest { audienceRows }
      if case .project(let projectID) = audience {
        NessieSelect(
          tablesText("audience.chooseProject"),
          selection: Binding<String?>(
            get: { projectID.isEmpty ? nil : projectID },
            set: { audience = .project($0 ?? "") }),
          options: choices.projects.map { NessieOption($0.id, $0.name) })
      }
    }
  }

  @ViewBuilder private var audienceRows: some View {
    if let teamRefusal {
      Text(teamRefusal).nessieText(.footnote, .inkMuted)
    } else {
      NessieChoiceRow(
        tablesText("audience.team"), detail: tablesText("audience.teamHelp"), isSelected: audience == .team
      ) { audience = .team }
    }
    NessieChoiceRow(
      tablesText("audience.project"), detail: tablesText("audience.projectHelp"), isSelected: audience != .team
    ) {
      if audience == .team { audience = .project(choices.projects.first?.id ?? "") }
    }
  }
}
