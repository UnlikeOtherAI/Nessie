import NessieUI
import SwiftUI

/// The words of a to-do or a template while somebody writes them.
/// A saved template keeps itself as it changes; anything new waits for its button.
@MainActor final class AdminAgentTodoDraft: ObservableObject {
  enum Mode {
    case new, make(ChatValue), edit(ChatValue), copy(ChatValue)

    var source: ChatValue? {
      switch self {
      case .new: return nil
      case .make(let source), .edit(let source), .copy(let source): return source
      }
    }
  }

  enum Saving { case idle, saving, saved, failed }

  struct Step: Identifiable, Equatable {
    let id: Int
    var key = ""
    var title = ""
    var words = ""

    var body: [String: Any] {
      key.isEmpty ? ["title": title, "instructions": words] : ["key": key, "title": title, "instructions": words]
    }
  }

  let mode: Mode
  @Published var name = "" { didSet { if name != oldValue { changed(typed: true) } } }
  @Published var about = "" { didSet { if about != oldValue { changed(typed: true) } } }
  @Published var steps: [Step] = [] {
    didSet { if steps != oldValue { changed(typed: steps.map(\.id) == oldValue.map(\.id)) } }
  }
  @Published private(set) var saving = Saving.idle
  @Published private(set) var conflict = false
  private let session: AdminSession
  private let path: String
  private var version = 0
  private var next = 0
  private var filling = false
  private var waiting: Task<Void, Never>?
  private var unsaved = false
  private var sending = false

  init(session: AdminSession, agentID: String, mode: Mode) {
    self.session = session
    self.mode = mode
    let base = AdminAgentPath.agent(agentID, "/todo-templates")
    if case .edit(let template) = mode {
      path = base + "/" + AdminAgentPath.part(template.id)
    } else {
      path = base
    }
    if let source = mode.source { fill(source) } else { add() }
  }

  var editing: Bool {
    if case .edit = mode { return true }
    return false
  }

  var isValid: Bool {
    !Self.blank(name) && !steps.isEmpty && steps.allSatisfy { !Self.blank($0.title) && !Self.blank($0.words) }
  }

  static func blank(_ words: String) -> Bool { words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

  /// What a template is written as.
  var template: [String: Any] {
    [
      "name": name.trimmingCharacters(in: .whitespacesAndNewlines),
      "description": Self.blank(about)
        ? NSNull() as Any : about.trimmingCharacters(in: .whitespacesAndNewlines) as Any,
      "steps": steps.map(\.body),
    ]
  }

  /// What a to-do is written as. One that changes nothing in its template says only which template it is.
  func todo(_ visibility: String) -> [String: Any] {
    let title = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if case .copy(let source) = mode {
      let original = source["steps"].items
      let same = title == source["name"].text && steps.count == original.count
        && zip(steps, original).allSatisfy {
          $0.title == $1["title"].text && $0.words == $1["instructions"].text
        }
      let shown = source["visibility"].text == "private" ? "private" : visibility
      if same { return ["templateId": source.id, "visibility": shown] }
      return ["title": title, "steps": steps.map(\.body), "visibility": shown]
    }
    return ["title": title, "steps": steps.map(\.body), "visibility": visibility]
  }

  func add() {
    steps.append(Step(id: next))
    next += 1
  }

  func remove(_ step: Step) { steps.removeAll { $0.id == step.id } }

  func move(_ step: Step, by offset: Int) {
    guard let place = steps.firstIndex(where: { $0.id == step.id }) else { return }
    let target = place + offset
    guard steps.indices.contains(target) else { return }
    steps.swapAt(place, target)
  }

  private func fill(_ source: ChatValue) {
    filling = true
    let named = source["name"].text
    name = named.isEmpty ? source["title"].text : named
    about = editing ? source["description"].text : ""
    steps = source["steps"].items.enumerated().map { index, step in
      Step(id: next + index, key: step["key"].text, title: step["title"].text, words: step["instructions"].text)
    }
    next += steps.count
    version = source["version"].count
    filling = false
  }

  private func changed(typed: Bool) {
    guard !filling, editing else { return }
    conflict = false
    unsaved = true
    waiting?.cancel()
    waiting = Task { [weak self] in
      if typed { try? await Task.sleep(for: .milliseconds(800)) }
      if !Task.isCancelled { await self?.save() }
    }
  }

  /// Sends what is still waiting, for leaving the editor and for trying again.
  func flush() {
    guard editing, unsaved else { return }
    waiting?.cancel()
    Task { await save() }
  }

  private func save() async {
    guard !sending else { return }
    sending = true
    defer { sending = false }
    while unsaved, isValid {
      unsaved = false
      saving = .saving
      var body = template
      body["version"] = version
      do {
        version = try await session.put(path, body)["version"].count
        saving = .saved
      } catch {
        // Somebody else's newer words replace these. Anything else can be tried again.
        if let current = try? await session.get(path), current["version"].count > version {
          fill(current)
          conflict = true
          unsaved = false
          saving = .idle
        } else {
          unsaved = true
          saving = .failed
        }
        return
      }
    }
  }
}

/// Writes a to-do or a template, one step after another.
struct AdminAgentTodoEditor: View {
  let session: AdminSession
  let agent: AdminAgentRecord
  let hasHome: Bool
  /// Closes the editor, with the to-do that was made when there is one to open.
  let done: (String?) -> Void
  @StateObject private var draft: AdminAgentTodoDraft
  @StateObject private var actions = AdminAgentActions()
  @State private var asTemplate: Bool
  @State private var chosen: String
  @State private var attempted = false

  @MainActor init(
    session: AdminSession, agent: AdminAgentRecord, mode: AdminAgentTodoDraft.Mode, hasHome: Bool,
    done: @escaping (String?) -> Void
  ) {
    self.session = session
    self.agent = agent
    self.hasHome = hasHome
    self.done = done
    _draft = StateObject(
      wrappedValue: AdminAgentTodoDraft(session: session, agentID: agent.id, mode: mode))
    let shown = mode.source?["visibility"].text ?? "team"
    switch mode {
    case .new, .copy:
      _asTemplate = State(initialValue: false)
      _chosen = State(initialValue: hasHome ? "private" : shown)
    case .make, .edit:
      _asTemplate = State(initialValue: true)
      _chosen = State(initialValue: shown)
    }
  }

  private var admin: Bool { session.viewer.isOwnerOrAdmin }
  private var personal: Bool { AdminAgentTodoRules(agent: agent, channels: []).personal }
  private var isPrivate: Bool { draft.mode.source?["visibility"].text == "private" }
  private var allowsTeam: Bool { !isPrivate && !personal && (!asTemplate || admin) }
  private var visibility: String { allowsTeam ? chosen : "private" }
  private var busy: Bool { actions.busy != nil }
  private var checks: Bool { attempted || draft.editing }

  /// Whether this may be kept as a template at all.
  private var keepsTemplates: Bool {
    switch draft.mode {
    case .new: return admin || personal
    case .copy: return admin || isPrivate
    case .make, .edit: return true
    }
  }

  private var choosesTemplate: Bool {
    switch draft.mode {
    case .new, .copy: return true
    case .make, .edit: return false
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if choosesTemplate { kind }
      if !draft.editing { audience }
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        fields
        steps
      }
      .disabled(busy)
      if draft.editing { progress } else { finish }
    }
    .onDisappear { draft.flush() }
  }

  @ViewBuilder private var kind: some View {
    if keepsTemplates {
      NessieSection {
        NessieSwitchRow(adminText("agents.todos.editor.saveAsTemplate"), isOn: $asTemplate, isBusy: busy)
      }
    } else if case .new = draft.mode {
      AdminAgentLine(adminText("agents.todos.ownerOnly"))
    }
  }

  @ViewBuilder private var audience: some View {
    if hasHome, allowsTeam {
      AdminAgentField(adminText("agents.todos.visibility.label")) {
        NessieSegmentedControl(
          adminText("agents.todos.visibility.label"), selection: $chosen,
          options: ["private", "team"].map { NessieOption($0, AdminAgentTodoRules.visibility($0)) })
      }
      .disabled(busy)
    } else {
      NessieSection {
        NessieValueRow(
          adminText("agents.todos.visibility.label"), value: AdminAgentTodoRules.visibility(visibility))
      }
    }
  }

  @ViewBuilder private var fields: some View {
    field(
      asTemplate ? adminText("agents.todos.editor.name") : adminText("agents.todos.editor.todoTitle"),
      $draft.name, AdminAgentTodoRules.name)
    if asTemplate {
      area(
        adminText("agents.todos.editor.description"), $draft.about, AdminAgentTodoRules.description,
        required: false)
    }
  }

  @ViewBuilder private var steps: some View {
    let count = [
      "count": AdminAgentWords.number(draft.steps.count),
      "max": AdminAgentWords.number(AdminAgentTodoRules.steps),
    ]
    NessieSectionHeader(adminText("agents.todos.editor.orderedSteps"))
    AdminAgentLine(adminText("agents.todos.editor.stepCount", count))
    ForEach(draft.steps) { step in
      let index = draft.steps.firstIndex(of: step) ?? 0
      let number = ["number": String(index + 1)]
      HStack(spacing: NessieSpace.s0) {
        NessieSectionHeader(adminText("agents.todos.editor.step", number))
        if draft.steps.count > 1 { NessieMoreButton(items: menu(step, index, number)) }
      }
      field(adminText("agents.todos.editor.title"), words(step.id, \.title), AdminAgentTodoRules.stepTitle)
      area(
        adminText("agents.todos.editor.instructions"), words(step.id, \.words), AdminAgentTodoRules.stepWords,
        required: true)
    }
    AdminAgentButton(
      adminText("agents.todos.editor.addStep"), icon: .plus,
      enabled: draft.steps.count < AdminAgentTodoRules.steps
    ) { draft.add() }
  }

  private func menu(
    _ step: AdminAgentTodoDraft.Step, _ index: Int, _ number: [String: String]
  ) -> [NessieMenuItem] {
    var items: [NessieMenuItem] = []
    if index > 0 {
      items.append(NessieMenuItem(adminText("agents.todos.editor.moveStepUp", number), icon: .arrowUp) {
        draft.move(step, by: -1)
      })
    }
    if index + 1 < draft.steps.count {
      items.append(NessieMenuItem(adminText("agents.todos.editor.moveStepDown", number), icon: .arrowDown) {
        draft.move(step, by: 1)
      })
    }
    items.append(NessieMenuItem(adminText("agents.todos.editor.remove"), icon: .trash, destructive: true) {
      draft.remove(step)
    })
    return items
  }

  /// The words of one step, found by its own number so that a moved step keeps them.
  private func words(
    _ id: Int, _ part: WritableKeyPath<AdminAgentTodoDraft.Step, String>
  ) -> Binding<String> {
    Binding(
      get: { draft.steps.first { $0.id == id }?[keyPath: part] ?? "" },
      set: { next in
        guard let place = draft.steps.firstIndex(where: { $0.id == id }) else { return }
        draft.steps[place][keyPath: part] = next
      })
  }

  private func limited(_ text: Binding<String>, _ limit: Int) -> Binding<String> {
    Binding(get: { text.wrappedValue }, set: { text.wrappedValue = String($0.prefix(limit)) })
  }

  private func counter(_ text: String, _ limit: Int) -> String? {
    guard Double(text.count) >= Double(limit) * 0.8 else { return nil }
    return adminText("agents.todos.editor.counter", ["length": String(text.count), "max": String(limit)])
  }

  private func missing(_ text: String) -> String? {
    checks && AdminAgentTodoDraft.blank(text) ? adminText("common.required") : nil
  }

  private func field(_ label: String, _ text: Binding<String>, _ limit: Int) -> some View {
    let problem = missing(text.wrappedValue)
    return AdminAgentField(label, required: true, help: counter(text.wrappedValue, limit), error: problem) {
      NessieTextField("", text: limited(text, limit), hasError: problem != nil)
    }
  }

  private func area(_ label: String, _ text: Binding<String>, _ limit: Int, required: Bool) -> some View {
    let problem = required ? missing(text.wrappedValue) : nil
    return AdminAgentField(
      label, required: required, help: counter(text.wrappedValue, limit), error: problem
    ) {
      NessieTextArea("", text: limited(text, limit), minLines: 3, maxLines: 12, hasError: problem != nil)
    }
  }

  @ViewBuilder private var progress: some View {
    if !draft.isValid {
      AdminAgentNote(adminText("agents.todos.editor.held"), tone: .warning)
    } else if draft.conflict {
      AdminAgentNote(adminText("common.autosave.conflict"), tone: .warning)
    } else {
      switch draft.saving {
      case .idle: AdminAgentLine(adminText("common.autosave.automatic"))
      case .saving: AdminAgentLine(adminText("common.autosave.saving"))
      case .saved: AdminAgentLine(adminText("common.autosave.saved"))
      case .failed:
        AdminAgentNote(adminText("common.autosave.failed"), tone: .warning) {
          NessieButton(adminText("common.autosave.retry"), size: .compact) { draft.flush() }
        }
      }
    }
  }

  @ViewBuilder private var finish: some View {
    AdminAgentProblem(actions: actions)
    AdminAgentButton(
      busy ? adminText("agents.todos.editor.saving")
        : asTemplate ? adminText("agents.todos.editor.saveTemplate") : adminText("agents.todos.editor.createTodo"),
      variant: .primary, busy: busy
    ) { create() }
  }

  private func create() {
    attempted = true
    guard draft.isValid else { return }
    let shown = visibility
    actions.run("create", session, fallback: adminText("agents.todos.editor.saveFailed")) {
      if asTemplate {
        var body = draft.template
        body["status"] = "active"
        body["visibility"] = shown
        try await session.post(AdminAgentPath.agent(agent.id, "/todo-templates"), body)
        done(nil)
      } else {
        let made = try await session.post(AdminAgentPath.agent(agent.id, "/todos"), draft.todo(shown))
        if case .copy = draft.mode { done(made.id) } else { done(nil) }
      }
    }
  }
}
