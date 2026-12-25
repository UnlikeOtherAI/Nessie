import NessieUI
import SwiftUI

extension TicketStore {
  /// The ticket's type, or none.
  var heldTypeID: String {
    let summary = held["type"]["id"].text
    return summary.isEmpty ? held["typeId"].text : summary
  }

  var heldType: ChatValue? { types.first { $0.id == heldTypeID } }

  /// Whether the ticket is an epic: it holds other tickets and is in no epic or sprint (H3).
  var heldIsEpic: Bool { heldType?["role"].text == "epic" }

  var heldEpicID: String { held["parentTaskId"].text }
  var heldSprintID: String { held["iterationId"].text }

  /// The epic the ticket is in, as the reader may see it.
  var heldEpic: ChatValue? { held["parent"].id.isEmpty ? nil : held["parent"] }

  /// The day of the ticket's deadline, "2026-12-24"; empty for none.
  var heldDeadline: String { TicketDay.key(held["dueDate"].text) }
}

/// Type, epic, sprint, who holds the ticket and its deadline. Each is a row that opens its choices,
/// and a choice is saved as it is made (docs/standards/ticket-types-and-epics.md for the first three).
struct TicketChoiceFields: View {
  @ObservedObject var store: TicketStore
  @State private var choosingType = false
  @State private var choosingSprint = false
  @State private var choosingAssignee = false
  @State private var choosingEpic = false
  @State private var leavesEpic: String?
  @State private var chosenType: String?

  var body: some View {
    NessieSection {
      NessieListRow(ticketsText("taskDialog.type"), subtitle: store.heldType.map(projectsTypeName)
                    ?? ticketsText("taskDialog.typeNone"), accessory: .chevron) { choosingType = true }
      if let manage = store.manageBoard("types") {
        NessieListRow(ticketsText("taskDialog.typeManage"), leading: .icon(.settings), accessory: .chevron) {
          manage()
        }
      }
      if !store.heldIsEpic {
        NessieListRow(ticketsText("taskDialog.epic"), subtitle: epicName
                      ?? ticketsText("taskDialog.epicNone"), accessory: .chevron) { choosingEpic = true }
        if let epic = store.heldEpic, store.heldEpicID == epic.id {
          NessieListRow(ticketsText("taskDialog.epicOpen"), leading: .icon(.columns), accessory: .chevron) {
            store.openTicket?(epic.id, store.projectID)
          }
        }
        sprintRow
      }
      assigneeRow
      deadlineRow
      if store.vocabularyFailed {
        NessieErrorState(projectsText("boardView.refreshFailed"), layout: .inline) {
          Task { await store.readVocabulary() }
        }
      }
    }
    .disabled(!store.editable || store.writing)
    .nessieSelectSheet(ticketsText("taskDialog.type"), isPresented: $choosingType, options: typeOptions,
                       selection: typeBinding, emptyTitle: ticketsText("taskDialog.typeNone"))
    .nessieSelectSheet(ticketsText("ticket.sprint"), isPresented: $choosingSprint, options: sprintOptions,
                       selection: sprintBinding, emptyTitle: projectsText("backlog.noSprints"))
    .nessieSelectSheet(ticketsText("taskDialog.assignee"), isPresented: $choosingAssignee, options: assigneeOptions,
                       selection: assigneeBinding, emptyTitle: ticketsText("board.assigneeFilter.unassigned"))
    .nessieSheet(ticketsText("taskDialog.epic"), isPresented: $choosingEpic, size: .large) {
      TicketSearchSheet(
        api: store.api, filter: "isEpic=true&boardId=" + ClientsLink.segment(store.boardID),
        exclude: Set([store.taskID ?? ""]),
        leading: {
          if !store.heldEpicID.isEmpty {
            NessieListRow(ticketsText("taskDialog.epicNone"), leading: .icon(.close)) {
              choosingEpic = false
              Task { await store.setEpic(nil) }
            }
          }
        },
        pick: { epic in
          choosingEpic = false
          Task { await store.setEpic(epic.id, epic: epic) }
        })
    }
    .nessieConfirm(
      ticketsText("taskDialog.type"),
      isPresented: Binding(get: { leavesEpic != nil }, set: { if !$0 { leavesEpic = nil } }),
      message: leavesEpic, confirmTitle: projectsText("common.yes"), cancelTitle: projectsText("common.cancel"),
      destructive: false
    ) {
      if let chosenType { Task { await store.setType(chosenType) } }
    }
  }

  private var epicName: String? {
    guard let epic = store.heldEpic, store.heldEpicID == epic.id else { return nil }
    return projectsTicketTitle(epic)
  }

  @ViewBuilder private var sprintRow: some View {
    if !store.iterations.isEmpty || !store.heldSprintID.isEmpty {
      let sprint = store.iterations.first { $0.id == store.heldSprintID }
      NessieListRow(ticketsText("ticket.sprint"), subtitle: sprint?["name"].text
                    ?? projectsText("backlog.backlog"), accessory: .chevron) { choosingSprint = true }
    }
  }

  private var assigneeRow: some View {
    let remote = store.held["externalLink"]["remoteAssigneeDisplay"].text
    return NessieListRow(
      ticketsText("taskDialog.assignee"),
      subtitle: TicketAssignee(store.held) == .nobody && !remote.isEmpty ? remote : store.assigneeName,
      leading: .avatar(NessieAvatar(name: store.assigneeName)),
      accessory: .chevron
    ) { choosingAssignee = true }
  }

  private var deadlineRow: some View {
    NessieRowLayout {
      EmptyView()
    } content: {
      NessieDateField(ticketsText("taskDialog.deadline"), selection: Binding(
        get: { chatDate(store.held["dueDate"].text) ?? Date() },
        set: { store.deadlineChanged(TicketDay.localKey($0)) }))
    } trailing: {
      if store.editable, !store.heldDeadline.isEmpty {
        NessieIconButton(.close, label: projectsText("common.delete") + ", " + ticketsText("taskDialog.deadline"),
                         size: .compact) { store.deadlineChanged(nil) }
      }
    }
    .disabled(!store.editable || store.writing)
  }

  private var typeOptions: [NessieOption<String>] {
    [NessieOption("", ticketsText("taskDialog.typeNone"))]
      + store.types.map { NessieOption($0.id, projectsTypeName($0), icon: projectsTypeIcon($0)) }
  }

  /// The current sprint stays among the choices once it is completed.
  private var sprintOptions: [NessieOption<String>] {
    [NessieOption("", projectsText("backlog.backlog"))]
      + store.iterations
        .filter { $0["status"].text != "completed" || $0.id == store.heldSprintID }
        .map { NessieOption($0.id, $0["name"].text) }
  }

  private var assigneeOptions: [NessieOption<TicketAssignee>] {
    [NessieOption(.nobody, ticketsText("board.assigneeFilter.unassigned"))]
      + store.people.map {
        NessieOption(TicketAssignee.user($0.id), $0.label.isEmpty ? $0.id : $0.label, icon: .person)
      }
      + store.agents.map { NessieOption(TicketAssignee.agent($0.id), $0["name"].text, icon: .bot) }
  }

  /// A ticket that becomes an epic leaves its own epic and its sprint: said before it does.
  private var typeBinding: Binding<String?> {
    Binding(
      get: { store.heldTypeID.isEmpty ? nil : store.heldTypeID },
      set: { next in
        guard let next, next != store.heldTypeID else { return }
        chosenType = next
        let becomesEpic = store.types.first { $0.id == next }?["role"].text == "epic"
        guard becomesEpic, !store.heldIsEpic else {
          Task { await store.setType(next) }
          return
        }
        let epic = store.heldEpicID.isEmpty
          ? nil : (store.heldEpic.map(projectsTicketTitle) ?? projectsText("task.untitled"))
        let sprint = !store.heldSprintID.isEmpty
        switch (epic, sprint) {
        case (.some(let epic), true): leavesEpic = ticketsText("taskDialog.typeLeavesEpicAndSprint", ["title": epic])
        case (.some(let epic), false): leavesEpic = ticketsText("taskDialog.typeLeavesEpic", ["title": epic])
        case (nil, true): leavesEpic = ticketsText("taskDialog.typeLeavesSprint")
        case (nil, false): Task { await store.setType(next) }
        }
      })
  }

  private var sprintBinding: Binding<String?> {
    Binding(
      get: { store.heldSprintID.isEmpty ? nil : store.heldSprintID },
      set: { next in Task { await store.setSprint(next) } })
  }

  private var assigneeBinding: Binding<TicketAssignee?> {
    Binding(
      get: { TicketAssignee(store.held) },
      set: { next in guard let next else { return }; Task { await store.assign(next) } })
  }
}
