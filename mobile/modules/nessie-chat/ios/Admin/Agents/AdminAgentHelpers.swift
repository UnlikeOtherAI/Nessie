import NessieUI
import SwiftUI

/// The agents this one hands work to, and one of its jobs when somebody picks it.
struct AdminAgentHelpers: View {
  private struct Editing {
    /// Nothing for a sub-agent that is being added.
    let edge: ChatValue?
    let name: String
  }

  let session: AdminSession
  let agent: AdminAgentRecord
  @StateObject private var actions = AdminAgentActions()
  @State private var job: String
  @State private var editing: Editing?
  @State private var removing: ChatValue?

  init(session: AdminSession, agent: AdminAgentRecord) {
    self.session = session
    self.agent = agent
    _job = State(initialValue: session.query["job"] ?? "")
  }

  /// The delivery manager has no team of its own to change, only the teams of the jobs it led.
  private var jobOnly: Bool { agent.slug == "delivery-manager" }
  private var base: String { AdminAgentPath.agent(agent.id, "/specialists") }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminAgentLine(adminText("specialistTeams.description"))
      if job.isEmpty {
        if jobOnly {
          AdminAgentNote(adminText("specialistTeams.outcome.jobOnlyHint"))
        } else {
          team(path: base, outcome: "")
        }
      } else {
        AdminAgentLoad(
          session: session, path: AdminAgentPath.query("/api/v1/agents/outcome-jobs", [("rootRunId", job)]),
          version: actions.version, failure: adminText("specialistTeams.unavailable")
        ) { answer in
          let outcome = answer["data"].items.first?.id ?? ""
          if !outcome.isEmpty {
            team(
              path: "/api/v1/agents/outcome-jobs/" + AdminAgentPath.part(outcome) + "/graph", outcome: outcome)
          } else if jobOnly {
            AdminAgentNote(adminText("specialistTeams.unavailable"))
          } else {
            team(path: AdminAgentPath.query(base, [("rootRunId", job)]), outcome: "")
          }
        }
      }
    }
    .nessieSheet(sheetTitle, isPresented: $editing.adminAgentShown(), size: .large) {
      if let editing {
        AdminAgentHelperEditor(
          session: session, coordinator: editing.edge?["coordinatorAgentId"].text ?? agent.id, edge: editing.edge,
          name: editing.name, changed: { actions.refresh() }, close: { self.editing = nil })
      }
    }
    .nessieConfirm(
      adminText("specialistTeams.removeTitle"), isPresented: $removing.adminAgentShown(),
      message: adminText("specialistTeams.removeDescription"), confirmTitle: adminText("specialistTeams.remove"),
      cancelTitle: adminText("specialistTeams.cancel")
    ) {
      if let removing { remove(removing) }
    }
  }

  private var sheetTitle: String {
    editing?.edge == nil
      ? adminText("specialistTeams.addSpecialist") : adminText("specialistTeams.editRelationship")
  }

  private func team(path: String, outcome: String) -> some View {
    AdminAgentLoad(
      session: session, path: path, version: actions.version,
      failure: adminText("specialistTeams.unavailable")
    ) { answer in
      let graph = answer["data"]
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        jobs(graph)
        AdminAgentProblem(actions: actions)
        // The card of a job draws its own team.
        if outcome.isEmpty, !graph["edges"].items.isEmpty || !graph["rootRunId"].text.isEmpty {
          NativeCardDiagram.team(graph, navigate: { session.open($0) }).nessiePageMargin()
          AdminAgentLine(
            NativeCardDiagram.legend(temporary: graph["edges"].items.contains { $0["temporary"].yes }), role: .caption)
        }
        if graph["truncated"].yes { AdminAgentLine(adminText("specialistTeams.truncated")) }
        relationships(graph)
        if !graph["rootRunId"].text.isEmpty {
          AdminAgentHelperJob(
            session: session, graph: graph, outcome: outcome, reload: { actions.refresh() })
        }
      }
    }
  }

  @ViewBuilder private func jobs(_ graph: ChatValue) -> some View {
    let jobs = graph["jobs"].items
    if !jobs.isEmpty {
      AdminAgentField(adminText("specialistTeams.show")) {
        NessieSelect(
          adminText("specialistTeams.show"), selection: $job.adminAgentChoice(),
          options: [NessieOption("", adminText("specialistTeams.savedStructure"))]
            + jobs.map { job in
              NessieOption(
                job["rootRunId"].text, AdminAgentWords.date(job["createdAt"].text),
                detail: AdminAgentHelperWords.run(job["status"].text))
            })
      }
    }
  }

  @ViewBuilder private func relationships(_ graph: ChatValue) -> some View {
    let saved = graph["edges"].items.filter { !$0["temporary"].yes }
    let editable = graph["canEdit"].yes
    let inJob = !graph["rootRunId"].text.isEmpty
    if saved.isEmpty {
      AdminAgentNote(adminText("specialistTeams.empty"))
      if editable, !inJob {
        AdminAgentHelperTemplates(session: session, coordinator: agent.id) { actions.refresh() }
        AdminAgentButton(adminText("specialistTeams.useExisting"), icon: .plus) { add() }
      }
    } else {
      if editable {
        AdminAgentButton(adminText("specialistTeams.addSpecialist"), icon: .plus) { add() }
      }
      NessieSection {
        ForEach(saved, id: \.id) { edge in relationship(edge, graph) }
      }
    }
    if !graph["jobs"].items.isEmpty {
      NessieSection {
        NessieListRow(
          adminText("specialistTeams.temporaryHistory"), leading: .icon(.history), accessory: .chevron
        ) { session.open("/admin/agents/" + AdminAgentPath.part(agent.id) + "?tab=activity") }
      }
    }
  }

  private func add() { editing = Editing(edge: nil, name: "") }

  @ViewBuilder private func relationship(_ edge: ChatValue, _ graph: ChatValue) -> some View {
    let nodes = graph["nodes"].items
    if let source = nodes.first(where: { $0.agentNodeID == edge["coordinatorAgentId"].text }),
      let target = nodes.first(where: { $0.agentNodeID == edge["specialistAgentId"].text })
    {
      let items = menu(edge, source, target)
      HStack(spacing: NessieSpace.s0) {
        NessieListRow(
          source["name"].text + " → " + target["name"].text, subtitle: edge["purpose"].text,
          meta: AdminAgentWords.joined([model(target), state(edge, target, graph)]), leading: .icon(.bot),
          accessory: .chevron, subtitleLines: 6
        ) { visit(target.agentNodeID) }
        if !items.isEmpty { NessieMoreButton(items: items) }
      }
    }
  }

  private func model(_ node: ChatValue) -> String {
    let tier = node["modelTier"].text
    if !tier.isEmpty {
      return adminText("specialistTeams.level", ["level": adminText("modelTiers.tiers." + tier + ".name")])
    }
    let model = node["model"].text
    return model.isEmpty ? adminText("specialistTeams.deploymentModel") : model
  }

  private func state(_ edge: ChatValue, _ node: ChatValue, _ graph: ChatValue) -> String? {
    if !edge["enabled"].yes { return adminText("specialistTeams.disabled") }
    if graph["assignments"].items.contains(where: { $0.agentNodeID == node.agentNodeID }) {
      return adminText("specialistTeams.inSelectedJob")
    }
    return node["status"].text == "idle" ? nil : AdminAgentRecord(node).status
  }

  private func menu(_ edge: ChatValue, _ source: ChatValue, _ target: ChatValue) -> [NessieMenuItem] {
    var items: [NessieMenuItem] = []
    if source.agentNodeID != agent.id {
      items.append(NessieMenuItem(source["name"].text, icon: .bot) { visit(source.agentNodeID) })
    }
    if edge["canEdit"].yes {
      items.append(NessieMenuItem(adminText("specialistTeams.edit"), icon: .pencil) {
        editing = Editing(edge: edge, name: target["name"].text)
      })
    }
    if edge["canRemove"].yes {
      items.append(NessieMenuItem(adminText("specialistTeams.remove"), icon: .trash, destructive: true) {
        removing = edge
      })
    }
    return items
  }

  private func visit(_ id: String) {
    session.open("/admin/agents/" + AdminAgentPath.part(id) + "?tab=sub-agents")
  }

  private func remove(_ edge: ChatValue) {
    let path = AdminAgentPath.agent(edge["coordinatorAgentId"].text, "/specialists/")
      + AdminAgentPath.part(edge["specialistAgentId"].text)
    actions.run("remove", session, fallback: adminText("specialistTeams.removeFailed")) {
      try await session.delete(path)
      actions.refresh()
    }
  }
}

private extension ChatValue {
  var agentNodeID: String { self["agentId"].text }
}

enum AdminAgentHelperWords {
  /// How a run stands, as a sentence.
  static func run(_ status: String) -> String {
    switch status {
    case "cancelled": return adminText("statusSentences.run.cancelled.sentence")
    case "completed": return adminText("statusSentences.run.completed.sentence")
    case "failed": return adminText("statusSentences.run.failed.sentence")
    case "pending": return adminText("statusSentences.run.pending.sentence")
    case "running": return adminText("statusSentences.run.running.sentence")
    case "waiting_approval": return adminText("statusSentences.run.waiting_approval.sentence")
    case "waiting_input": return adminText("statusSentences.run.waiting_input.sentence")
    default: return adminText("statusSentences.unknown.label")
    }
  }
}

/// Ready-made sub-agents, added with one press.
private struct AdminAgentHelperTemplates: View {
  let session: AdminSession
  let coordinator: String
  let added: () -> Void
  @StateObject private var actions = AdminAgentActions()

  private var base: String { AdminAgentPath.agent(coordinator, "/specialists/templates") }

  var body: some View {
    AdminAgentLoad(
      session: session, path: base, version: actions.version,
      failure: adminText("specialistTeams.templatesUnavailable")
    ) { answer in
      let rows = answer["data"]["canAdd"].yes ? answer["data"]["templates"].items : []
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        LoadStandIn()
        if !rows.isEmpty {
          NessieSection(adminText("specialistTeams.readyMade")) {
            ForEach(rows, id: \.agentTemplateKey) { row($0) }
          }
        }
        AdminAgentProblem(actions: actions)
      }
    }
  }

  private func row(_ template: ChatValue) -> some View {
    let key = template.agentTemplateKey
    let researcher = template["appCopy"].yes && key == "researcher"
    let name = researcher ? adminText("specialistTeams.templates.researcher.name") : template["name"].text
    let about = researcher
      ? adminText("specialistTeams.templates.researcher.description") : template["summary"].text
    let more = template["agentCount"].count - 1
    let existing = template["addedAgentId"].text
    let adding = actions.busy == key
    return NessieListRow(
      name,
      subtitle: AdminAgentWords.joined(
        [about, more > 0 ? AdminAgentWords.adminCount("specialistTeams.readyMadeComesWith", more) : nil], "\n"),
      meta: adding ? adminText("specialistTeams.adding")
        : existing.isEmpty ? adminText("specialistTeams.addTemplate", ["name": name])
        : adminText("specialistTeams.openAdded"),
      leading: .icon(existing.isEmpty ? .plus : .bot), accessory: existing.isEmpty ? .none : .chevron,
      subtitleLines: 6, action: actions.busy == nil ? { choose(key, existing) } : nil)
  }

  private func choose(_ key: String, _ existing: String) {
    guard existing.isEmpty else {
      session.open("/admin/agents/" + AdminAgentPath.part(existing))
      return
    }
    actions.run(key, session, fallback: adminText("specialistTeams.templateAddFailed")) {
      try await session.post(base + "/" + AdminAgentPath.part(key))
      actions.refresh()
      added()
    }
  }
}

private extension ChatValue {
  var agentTemplateKey: String { self["key"].text }
}

/// Adds a sub-agent, or changes what an existing one is for. An existing one saves as it changes.
private struct AdminAgentHelperEditor: View {
  let session: AdminSession
  let coordinator: String
  let edge: ChatValue?
  let name: String
  let changed: () -> Void
  let close: () -> Void
  @StateObject private var actions = AdminAgentActions()
  @State private var chosen = ""
  @State private var purpose: String
  @State private var kept: String
  @State private var enabled: Bool
  @State private var attempted = false

  init(
    session: AdminSession, coordinator: String, edge: ChatValue?, name: String, changed: @escaping () -> Void,
    close: @escaping () -> Void
  ) {
    self.session = session
    self.coordinator = coordinator
    self.edge = edge
    self.name = name
    self.changed = changed
    self.close = close
    _purpose = State(initialValue: edge?["purpose"].text ?? "")
    _kept = State(initialValue: edge?["purpose"].text ?? "")
    _enabled = State(initialValue: edge?["enabled"].yes ?? true)
  }

  private var base: String { AdminAgentPath.agent(coordinator, "/specialists/") }
  private var words: String { purpose.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    if edge == nil {
      AdminAgentHelperTemplates(session: session, coordinator: coordinator) {
        changed()
        close()
      }
      NessieSectionHeader(adminText("specialistTeams.existingAgent"))
      candidates
    } else {
      NessieSection { NessieListRow(name, leading: .icon(.bot)) }
    }
    let empty = words.isEmpty && (edge != nil || attempted)
    AdminAgentField(
      adminText("specialistTeams.purpose"), required: true, help: adminText("specialistTeams.purposeHint"),
      error: !empty ? nil : edge == nil
        ? adminText("specialistTeams.purposeMissing") : adminText("specialistTeams.purposeRequired")
    ) {
      NessieTextArea("", text: $purpose, minLines: 3, maxLines: 10, hasError: empty)
    }
    .onChange(of: purpose) { if purpose.count > 1000 { purpose = String(purpose.prefix(1000)) } }
    if let edge { saved(edge) } else { finish }
  }

  private var candidates: some View {
    AdminAgentLoad(
      session: session, path: base + "candidates", failure: adminText("specialistTeams.candidatesUnavailable")
    ) { answer in
      let agents = answer["data"]["agents"].items
      if agents.isEmpty {
        AdminAgentNote(adminText("specialistTeams.noCandidates"))
      } else {
        AdminAgentField(
          adminText("specialistTeams.specialist"), required: true,
          error: attempted && chosen.isEmpty ? adminText("specialistTeams.specialistRequired") : nil
        ) {
          NessieSelect(
            adminText("specialistTeams.chooseSpecialist"),
            selection: Binding(get: { chosen.isEmpty ? nil : chosen }, set: { chosen = $0 ?? "" }),
            options: agents.map { NessieOption($0.agentNodeID, $0["name"].text, detail: $0["model"].text) })
        }
      }
    }
  }

  @ViewBuilder private func saved(_ edge: ChatValue) -> some View {
    NessieSection {
      NessieSwitchRow(
        adminText("specialistTeams.enabled"),
        isOn: Binding(get: { enabled }, set: { save(edge, enabled: $0) }), isBusy: actions.busy != nil)
    }
    .task(id: purpose) {
      guard words != kept, !words.isEmpty else { return }
      try? await Task.sleep(for: .milliseconds(800))
      if !Task.isCancelled { save(edge, enabled: enabled) }
    }
    .onDisappear { if words != kept, !words.isEmpty { save(edge, enabled: enabled) } }
    if let problem = actions.problem {
      AdminAgentNote(problem, tone: .danger) {
        NessieButton(adminText("common.retry"), size: .compact) { save(edge, enabled: enabled) }
      }
    } else if actions.busy != nil {
      AdminAgentLine(adminText("common.autosave.saving"))
    } else if actions.version > 0 {
      AdminAgentLine(adminText("common.autosave.saved"))
    }
  }

  private func save(_ edge: ChatValue, enabled next: Bool) {
    // Words left empty keep the earlier ones, so a switch cannot be saved with them.
    guard !words.isEmpty, actions.busy == nil else { return }
    let sent = words
    let before = enabled
    enabled = next
    actions.run("save", session, fallback: adminText("specialistTeams.saveFailed")) {
      do {
        try await session.put(
          base + AdminAgentPath.part(edge["specialistAgentId"].text), ["purpose": sent, "enabled": next])
        kept = sent
        actions.refresh()
        changed()
      } catch {
        enabled = before
        throw error
      }
    }
  }

  @ViewBuilder private var finish: some View {
    AdminAgentProblem(actions: actions)
    AdminAgentButton(
      actions.busy == nil ? adminText("specialistTeams.addExisting") : adminText("specialistTeams.adding"),
      variant: .primary, busy: actions.busy != nil
    ) {
      attempted = true
      guard !chosen.isEmpty, !words.isEmpty else { return }
      actions.run("add", session, fallback: adminText("specialistTeams.saveFailed")) {
        try await session.put(base + AdminAgentPath.part(chosen), ["purpose": words, "enabled": true])
        changed()
        close()
      }
    }
  }
}
