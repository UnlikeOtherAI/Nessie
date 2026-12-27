import NessieUI
import SwiftUI

/// A ticket's checklist: a title and ordered steps (docs/standards/ticket-activity.md). Creating it,
/// adding a step and removing an empty checklist are buttons; a tick, a move and a removal happen as
/// they are pressed; the title and a step's words are saved when their field is left.
struct TicketChecklistSection: View {
  @ObservedObject var store: TicketStore
  @State private var firstTitle = ""
  @State private var title = ""
  @State private var newStep = ""
  @State private var editing: String?
  @State private var stepTitle = ""
  @State private var stepInstructions = ""
  @State private var stepResult = ""
  @State private var stepHeld = false
  /// The title was left while another change was being sent; it goes as soon as that ends.
  @State private var waiting = false
  @FocusState private var naming: Bool

  private var steps: [ChatValue] { store.checklistSteps }
  private var editable: Bool { store.editable && !store.writing }
  private var savedTitle: String { (store.checklist ?? .null)["title"].text }

  var body: some View {
    NessieSection(ticketsText("taskDialog.checklistTab")) {
      if store.checklist == nil, store.readFailed("checklist") {
        NessieErrorState(ticketsText("checklist.loadError"), layout: .inline) {
          Task { await store.readChecklist() }
        }
      } else if store.checklist == nil {
        NessieSpinner()
      } else if store.checklist == .null {
        NessieListRow(projectsText("checklist.empty"), leading: .icon(.checklist))
        if store.editable { creation }
      } else {
        titleField
        ForEach(Array(steps.enumerated()), id: \.element.id) { index, step in
          stepRow(step, index: index)
          if editing == step["key"].text, editable { editor(step) }
        }
        if editable { additions }
      }
    }
  }

  /// The checklist does not exist yet: its first title, and the button that makes it.
  private var creation: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieFormField(projectsText("checklist.title")) {
        NessieTextField(projectsText("checklist.title"), text: $firstTitle)
          .onSubmit(create)
          .accessibilityIdentifier("nessie.native.ticket.checklist.title")
      }
      NessieButton(ticketsText("checklist.create"), variant: .primary, size: .compact, isLoading: store.writing,
                   action: create)
        .disabled(firstTitle.trimmingCharacters(in: .whitespaces).isEmpty || store.writing)
    }
    .padding(NessieSpace.s16)
  }

  private func create() {
    let made = firstTitle.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !made.isEmpty else { return }
    Task { if await store.createChecklist(title: made) { firstTitle = "" } }
  }

  /// The checklist's own title, renamed when the field is left. An emptied title is held, not sent.
  private var titleField: some View {
    NessieFormField(projectsText("checklist.title")) {
      NessieTextField(projectsText("checklist.title"), text: $title,
                      hasError: title.trimmingCharacters(in: .whitespaces).isEmpty)
        .focused($naming)
        .disabled(!editable)
        .onSubmit(rename)
        .onChange(of: naming) { _, focused in if !focused { rename() } }
        .onChange(of: title) { _, typed in if naming { store.typedChecklistTitle = typed } }
        .onChange(of: editable) { _, isEditable in if isEditable, waiting { rename() } }
        .onChange(of: savedTitle) { _, saved in if !naming, !waiting { title = saved } }
        .onAppear { if title.isEmpty { title = savedTitle } }
    }
  }

  private func rename() {
    guard !naming else { return }
    waiting = !editable
    guard editable else { return }
    let next = title.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !next.isEmpty, next != savedTitle else {
      store.typedChecklistTitle = nil
      title = savedTitle
      return
    }
    Task { await store.renameChecklist() }
  }

  private func stepRow(_ step: ChatValue, index: Int) -> some View {
    let done = !step["completedAt"].text.isEmpty
    let words = step["result"].text.isEmpty ? step["instructions"].text : step["result"].text
    return HStack(spacing: NessieSpace.s0) {
      NessieChoiceRow(step["title"].text, detail: words.isEmpty ? nil : words, kind: .multiple, isSelected: done) {
        guard editable else { return }
        Task { await store.editChecklist(["action": "update", "stepKey": step["key"].text, "completed": !done]) }
      }
      .disabled(!editable)
      if editable {
        NessieMoreButton(items: stepMenu(step, index: index))
          .padding(.trailing, NessieSpace.s8)
          .disabled(store.writing)
      }
    }
  }

  private func stepMenu(_ step: ChatValue, index: Int) -> [NessieMenuItem] {
    let key = step["key"].text
    let name = step["title"].text
    var items = [NessieMenuItem(id: "checklist.edit", ticketsText("checklist.editStep")) { beginEditing(step) }]
    if index > 0 {
      let up = ticketsText("checklist.moveUp", ["title": name])
      items.append(NessieMenuItem(id: "checklist.up", up) { Task { await store.moveStep(key, by: -1) } })
    }
    if index < steps.count - 1 {
      let down = ticketsText("checklist.moveDown", ["title": name])
      items.append(NessieMenuItem(id: "checklist.down", down) { Task { await store.moveStep(key, by: 1) } })
    }
    let remove = ticketsText("checklist.removeStep", ["title": name])
    items.append(NessieMenuItem(id: "checklist.remove", remove, destructive: true) {
      Task { await store.editChecklist(["action": "remove", "stepKey": key]) }
    })
    return items
  }

  private func beginEditing(_ step: ChatValue) {
    stepTitle = step["title"].text
    stepInstructions = step["instructions"].text
    stepResult = step["result"].text
    stepHeld = false
    editing = step["key"].text
  }

  /// A step's words: its title, what to do and what was found. Each is saved with Done.
  private func editor(_ step: ChatValue) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieFormField(ticketsText("checklist.stepTitle"),
                      error: stepHeld ? ticketsText("checklist.stepTitleRequired") : nil) {
        NessieTextField(ticketsText("checklist.stepTitle"), text: $stepTitle, hasError: stepHeld)
      }
      NessieFormField(ticketsText("checklist.instructions")) {
        NessieTextArea(ticketsText("checklist.instructions"), text: $stepInstructions, minLines: 2, maxLines: 5)
      }
      NessieFormField(ticketsText("checklist.resultFor", ["title": step["title"].text])) {
        NessieTextArea(ticketsText("checklist.resultPlaceholder"), text: $stepResult, minLines: 2, maxLines: 5)
      }
      NessieButtonRow {
        NessieButton(ticketsText("comments.cancel"), size: .compact) { editing = nil }
        NessieButton(ticketsText("taskDescription.done"), variant: .primary, size: .compact,
                     isLoading: store.writing) { saveStep(step) }
          .disabled(store.writing)
      }
    }
    .padding(NessieSpace.s16)
  }

  private func saveStep(_ step: ChatValue) {
    let next = stepTitle.trimmingCharacters(in: .whitespacesAndNewlines)
    stepHeld = next.isEmpty
    guard !stepHeld else { return }
    Task {
      if await store.editChecklist(
        ["action": "update", "stepKey": step["key"].text, "title": next, "instructions": stepInstructions,
         "result": stepResult.isEmpty ? NSNull() : stepResult]
      ) { editing = nil }
    }
  }

  /// The next step, and the way to remove a checklist that holds none.
  private var additions: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieFormField(projectsText("checklist.newStep")) {
        NessieTextField(projectsText("checklist.newStep"), text: $newStep)
          .onSubmit(addStep)
          .accessibilityIdentifier("nessie.native.ticket.checklist.newStep")
      }
      NessieButtonRow {
        NessieButton(ticketsText("checklist.addStep"), size: .compact, isLoading: store.writing, action: addStep)
          .disabled(newStep.trimmingCharacters(in: .whitespaces).isEmpty || steps.count >= 200 || store.writing)
        if steps.isEmpty {
          NessieButton(ticketsText("checklist.removeChecklist"), variant: .plain, size: .compact, destructive: true,
                       action: { Task { await store.editChecklist(["action": "delete"]) } })
            .disabled(store.writing)
        }
      }
    }
    .padding(NessieSpace.s16)
  }

  private func addStep() {
    let next = newStep.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !next.isEmpty, steps.count < 200 else { return }
    Task {
      if await store.editChecklist(["action": "add", "title": next, "instructions": ""]) { newStep = "" }
    }
  }
}

extension TicketStore {
  /// The steps of the ticket's checklist, in their order; none while it is unread or absent.
  var checklistSteps: [ChatValue] { (checklist ?? .null)["steps"].items }

  /// Makes the ticket's checklist; there is one per ticket.
  func createChecklist(title: String) async -> Bool {
    await editChecklist(["title": title, "steps": []], creating: true)
  }

  /// Sends the title as typed. An emptied one is held. False when it was refused.
  @discardableResult
  func renameChecklist() async -> Bool {
    let next = (typedChecklistTitle ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    guard !next.isEmpty, next != (checklist ?? .null)["title"].text else { return true }
    // Said once: a title the server will not take is on the sheet's line, and the next press closes it.
    typedChecklistTitle = nil
    return await editChecklist(["action": "rename", "title": next])
  }

  /// One change to the checklist (`EditTaskChecklistBody`). The answer is the checklist as it stands,
  /// or nothing at all once it was deleted.
  @discardableResult
  func editChecklist(_ change: [String: Any], creating: Bool = false) async -> Bool {
    await write(projectsText("checklist.saveError")) {
      checklist = try await api.get(taskPath + "/checklist", creating ? "POST" : "PATCH", change)
    }
  }

  /// A step one place up (−1) or down (+1): the whole order goes, as it stands with the swap made.
  func moveStep(_ key: String, by offset: Int) async {
    var order = checklistSteps.map { $0["key"].text }
    guard let from = order.firstIndex(of: key), order.indices.contains(from + offset) else { return }
    order.swapAt(from, from + offset)
    await editChecklist(["action": "reorder", "stepKeys": order])
  }
}
