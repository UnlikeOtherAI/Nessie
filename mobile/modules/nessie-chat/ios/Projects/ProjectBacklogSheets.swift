import NessieUI
import SwiftUI

/// A sprint as its form holds it. An empty id is a sprint that does not exist yet.
struct SprintForm: Equatable {
  var id = ""
  var name = ""
  var goal = ""
  var start: Date?
  var end: Date?

  init() {}

  init(_ sprint: ChatValue) {
    id = sprint.id
    name = sprint["name"].text
    goal = sprint["goal"].text
    start = Self.day(sprint["startDate"].text)
    end = Self.day(sprint["endDate"].text)
  }

  private static var wire: DateFormatter {
    let format = DateFormatter()
    format.locale = Locale(identifier: "en_US_POSIX")
    format.dateFormat = "yyyy-MM-dd"
    return format
  }

  static func day(_ value: String) -> Date? { wire.date(from: String(value.prefix(10))) }

  static func written(_ date: Date?) -> String? { date.map { wire.string(from: $0) } }

  /// "1 Dec – 14 Dec", or the one end that is set.
  static func period(_ sprint: ChatValue) -> String {
    [sprint["startDate"].text, sprint["endDate"].text]
      .compactMap { day($0)?.formatted(date: .abbreviated, time: .omitted) }
      .joined(separator: " – ")
  }
}

/// Creates a sprint, or renames one and sets its goal and dates.
struct ProjectSprintForm: View {
  @ObservedObject var writer: ProjectWriter
  @State var form: SprintForm
  let close: () -> Void

  private var typed: String { form.name.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieFormField(projectsText("backlog.sprintName"), isRequired: true) {
        NessieTextField(projectsText("backlog.newSprintPlaceholder"), text: $form.name)
      }
      .nessiePageMargin()
      NessieFormField(projectsText("backlog.goal")) {
        NessieTextArea(projectsText("backlog.goal"), text: $form.goal)
      }
      .nessiePageMargin()
      date(projectsText("backlog.startDate"), value: $form.start)
      date(projectsText("backlog.endDate"), value: $form.end)
      NessieButton(
        projectsText(form.id.isEmpty ? "backlog.addSprint" : "common.save"), variant: .primary,
        fullWidth: true, isLoading: writer.busy
      ) { Task { await save() } }
        .disabled(typed.isEmpty)
        .nessiePageMargin()
    }
  }

  @ViewBuilder private func date(_ label: String, value: Binding<Date?>) -> some View {
    NessieSection {
      NessieSwitchRow(
        label,
        isOn: Binding(get: { value.wrappedValue != nil }, set: { value.wrappedValue = $0 ? Date() : nil }))
      if value.wrappedValue != nil {
        NessieDateField(
          label, selection: Binding(get: { value.wrappedValue ?? Date() }, set: { value.wrappedValue = $0 }))
      }
    }
  }

  private func save() async {
    var body: [String: Any] = ["name": typed]
    let goal = form.goal.trimmingCharacters(in: .whitespacesAndNewlines)
    let start = SprintForm.written(form.start)
    let end = SprintForm.written(form.end)
    let creating = form.id.isEmpty
    // A new sprint leaves out what is empty; a held one is told to clear it.
    if !goal.isEmpty || !creating { body["goal"] = goal.isEmpty ? NSNull() as Any : goal }
    if start != nil || !creating { body["startDate"] = start.map { $0 as Any } ?? NSNull() }
    if end != nil || !creating { body["endDate"] = end.map { $0 as Any } ?? NSNull() }
    let path = creating
      ? writer.path + "/iterations" : "/api/v1/tasks/iterations/" + ClientsLink.segment(form.id)
    let saved = await writer.change(projectsText("common.forms.actionFailed")) {
      _ = try await writer.api.get(path, creating ? "POST" : "PATCH", body)
    }
    if saved { close() }
  }
}

/// Picks backlog tickets into a sprint.
struct ProjectSprintTickets: View {
  @ObservedObject var writer: ProjectWriter
  let sprintID: String
  let candidates: [ChatValue]
  let close: () -> Void

  @State private var chosen: Set<String> = []

  var body: some View {
    NessieSection {
      ForEach(candidates, id: \.id) { task in
        NessieSwitchRow(
          projectsTicketTitle(task), detail: task["key"].text,
          isOn: Binding(
            get: { chosen.contains(task.id) },
            set: { on in if on { chosen.insert(task.id) } else { chosen.remove(task.id) } }))
      }
      if candidates.isEmpty {
        NessieEmptyState(projectsText("backlog.noBacklogTickets"), icon: .checklist)
      }
    }
    NessieButton(projectsText("common.add"), variant: .primary, fullWidth: true, isLoading: writer.busy) {
      Task { await add() }
    }
    .disabled(chosen.isEmpty)
    .nessiePageMargin()
  }

  private func add() async {
    let added = await writer.change(projectsText("common.forms.actionFailed")) {
      for id in chosen.sorted() {
        _ = try await writer.api.get(
          "/api/v1/tasks/" + ClientsLink.segment(id) + "/iteration", "POST", ["iterationId": sprintID])
      }
    }
    // Some may have moved before one was refused, so the page is read again either way.
    if added { close() } else { writer.revision += 1 }
  }
}

/// What can be done with a ticket from the backlog: open it, estimate it, and move it between sprints.
struct ProjectBacklogTicket: View {
  @ObservedObject var writer: ProjectWriter
  let task: ChatValue
  let sprints: [ChatValue]
  let open: () -> Void

  @State private var typed = ""

  static func points(_ task: ChatValue) -> String? {
    if case .number(let value) = task["storyPoints"] { return String(Int(value)) }
    return nil
  }

  private var path: String { "/api/v1/tasks/" + ClientsLink.segment(task.id) }
  private var held: String { Self.points(task) ?? "" }
  private var valid: Bool { typed.isEmpty || (Int(typed) ?? -1) >= 0 }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection {
        NessieListRow(projectsText("backlog.openTicket"), accessory: .chevron, action: open)
      }
      NessieFormField(projectsText("backlog.storyPoints")) {
        NessieTextField(projectsText("backlog.storyPoints"), text: $typed, hasError: !valid)
          .keyboardType(.numberPad)
      }
      .nessiePageMargin()
      NessieButton(projectsText("common.save"), variant: .secondary, fullWidth: true, isLoading: writer.busy) {
        Task { await estimate() }
      }
      .disabled(!valid || typed == held)
      .nessiePageMargin()
      // An epic is in no sprint: its own points would count its tickets' work twice.
      if task["type"]["role"].text == "epic" {
        NessieNotice(projectsText("backlog.epicNoSprint"), tone: .info).nessiePageMargin()
      } else {
        NessieSection(projectsText("backlog.moveToSprint")) {
          sprintRow(projectsText("backlog.backlog"), id: "")
          ForEach(sprints, id: \.id) { sprint in sprintRow(sprint["name"].text, id: sprint.id) }
        }
      }
    }
    .task(id: held) { typed = held }
  }

  private func sprintRow(_ name: String, id: String) -> some View {
    NessieListRow(name, accessory: task["iterationId"].text == id ? .check : .none) {
      Task { await move(id) }
    }
  }

  private func estimate() async {
    let value: Any = Int(typed).map { $0 as Any } ?? NSNull()
    await writer.change(projectsText("common.forms.actionFailed")) {
      _ = try await writer.api.get(path, "PATCH", ["storyPoints": value])
    }
  }

  private func move(_ sprintID: String) async {
    let value: Any = sprintID.isEmpty ? NSNull() as Any : sprintID
    await writer.change(projectsText("common.forms.actionFailed")) {
      _ = try await writer.api.get(path + "/iteration", "POST", ["iterationId": value])
    }
  }
}
