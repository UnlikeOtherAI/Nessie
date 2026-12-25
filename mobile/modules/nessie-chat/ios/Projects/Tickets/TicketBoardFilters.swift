import NessieUI
import SwiftUI

/// How the board is drawn and narrowed. Applied together, so the address is written once.
struct TicketBoardFilters: View {
  let model: TicketBoardModel
  let people: [ChatValue]
  let types: [ChatValue]
  @Binding var draft: TicketBoardAddress

  private var assignees: [NessieOption<String>] {
    var options = [
      NessieOption("all", ticketsText("board.assigneeFilter.allAssignees")),
      NessieOption("me", ticketsText("board.assigneeFilter.myIssues")),
      NessieOption("unassigned", ticketsText("board.assigneeFilter.unassigned")),
    ]
    options += people.map { NessieOption("user:" + $0.id, $0["displayName"].text) }
    var seen: Set<String> = []
    for person in model.tasks.compactMap(TicketRemotePerson.init(task:)) where seen.insert(person.value).inserted {
      options.append(NessieOption(
        person.value, person.name, detail: ticketsText("board.assigneeFilter.notMapped")))
    }
    return options
  }

  private var kinds: [NessieOption<String>] {
    [
      NessieOption("all", projectsText("boardTypeFilter.allTypes")),
      NessieOption("none", projectsText("boardTypeFilter.noType")),
    ] + types.map { NessieOption($0.id, projectsTypeName($0)) }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSegmentedControl(
        ticketsText("boardView.configure"), selection: $draft.view,
        options: [
          NessieOption("cards", ticketsText("boardView.cards")),
          NessieOption("lines", ticketsText("boardView.lines")),
          NessieOption("list", ticketsText("boardView.list")),
        ])
      NessieFormField(ticketsText("board.assigneeFilter.label")) {
        NessieSelect(ticketsText("board.assigneeFilter.label"), selection: $draft.assignee, options: assignees)
      }
      NessieFormField(projectsText("boardTypeFilter.label")) {
        NessieSelect(projectsText("boardTypeFilter.label"), selection: $draft.type, options: kinds)
      }
      NessieSwitchRow(
        ticketsText("boardView.showArchived"), detail: ticketsText("boardView.showArchivedHelp"),
        isOn: $draft.archived)
    }
    .nessiePageMargin()
  }
}
