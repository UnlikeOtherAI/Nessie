import NessieUI
import SwiftUI

/// What an agent may use, saved a switch at a time.
@MainActor final class AdminAgentToolAccess: ObservableObject {
  private struct Change {
    let tool: AdminAgentTool
    let on: Bool
    var wire: [String: Any] { ["enabled": on, "toolRegistryEntryId": entry] }
    var entry: String { tool.entry.isEmpty ? tool.key : tool.entry }
  }

  @Published private(set) var catalog: AdminAgentToolCatalog?
  @Published private(set) var problem: String?
  @Published private(set) var saving = false
  @Published private(set) var refusal: String?
  @Published private(set) var notice: String?
  /// What the switches say, and what the server last confirmed.
  @Published private var want: [String: Bool] = [:]
  private var have: [String: Bool] = [:]
  private var agentID = ""

  var state: [String: Bool] { want }

  func load(_ session: AdminSession, agent: AdminAgentRecord, editable: Bool) async {
    problem = nil
    agentID = agent.id
    let admin = session.viewer.isOwnerOrAdmin && editable
    let advertising = agent.value["recruitKey"].text == "advertising-agent"
    do {
      async let builtIns = session.get("/api/v1/integrations/tools")
      async let registry = admin ? session.get("/api/v1/integrations/mcp/tools") : ChatValue.null
      let crmPath = "/api/v1/integrations/products/deep-crm/agent-tools"
      let skipsCrm = advertising || agent.builtIn && !agent.isAssistant
      async let crm = skipsCrm
        ? ChatValue.null : session.get(AdminAgentPath.query(crmPath, [("agentId", agent.id)]))
      var next: AdminAgentToolCatalog
      if agent.isAssistant {
        next = .personal(builtIns: try await builtIns, todos: agent.todosEnabled)
      } else {
        next = .shared(builtIns: try await builtIns, registry: try await registry, admin: admin)
      }
      if advertising { next.becomeAdvertising() }
      next.add(crm: try await crm)
      if Task.isCancelled { return }
      if !saving {
        want = next.openingPolicy(agent.isAssistant ? [:] : AdminAgentToolPolicy.of(agent.value["toolPolicy"]))
        have = want
      }
      catalog = next
    } catch {
      if Task.isCancelled { return }
      problem = session.errorMessage(error, fallback: adminText("agents.designer.tools.loadFailed"))
    }
  }

  func set(_ changes: [String: Bool], session: AdminSession) {
    want.merge(changes) { $1 }
    guard !saving else { return }
    saving = true
    Task { @MainActor in
      while await flush(session) {}
      saving = false
    }
  }

  /// Sends what differs. True when there may be more, because a switch moved while this was on its way.
  private func flush(_ session: AdminSession) async -> Bool {
    guard let catalog else { return false }
    let sent = want
    func moved(_ tool: AdminAgentTool) -> Bool {
      (have[tool.key] ?? tool.defaultEnabled) != (sent[tool.key] ?? tool.defaultEnabled)
    }
    func change(_ tool: AdminAgentTool) -> Change {
      Change(tool: tool, on: sent[tool.key] ?? tool.defaultEnabled)
    }
    let granted = catalog.tools.filter { $0.protected && moved($0) }.map { [change($0)] }
    let crm = catalog.crmTools.filter { $0.crm?.explicit == true && !$0.locked && moved($0) }.map(change)
    let batches = Dictionary(grouping: crm) { $0.tool.crm?.instance ?? "" }.values.flatMap { all in
      stride(from: 0, to: all.count, by: 100).map { Array(all[$0..<min($0 + 100, all.count)]) }
    }
    let body = policy(catalog, before: have, after: sent)
    guard !granted.isEmpty || !batches.isEmpty || !body.isEmpty else { return false }
    notice = nil
    var removed: [String] = []
    var names: [String] = []
    do {
      for batch in granted + batches {
        names = batch.map(\.tool.label)
        removed += try await send(batch, session)
      }
      names = []
      if !body.isEmpty {
        try await session.put(AdminAgentPath.agent(agentID), body)
        for tool in catalog.ordinary where sent[tool.key] != nil { have[tool.key] = sent[tool.key] }
      }
      refusal = nil
    } catch {
      let reason = session.errorMessage(error, fallback: adminText("agents.tools.saveFailed"))
      let values = ["reason": reason, "tools": AdminAgentWords.list(names)]
      refusal = names.isEmpty
        ? reason : AdminAgentWords.adminCount("agents.deepCrm.saveFailed", names.count, values)
      want = have
    }
    if !removed.isEmpty, refusal == nil {
      notice = adminText("agents.deepCrm.removedTools", ["tools": AdminAgentWords.list(removed)])
    }
    return want != sent && refusal == nil
  }

  private func policy(
    _ catalog: AdminAgentToolCatalog, before: [String: Bool], after: [String: Bool]
  ) -> [String: Any] {
    let own = catalog.ordinary.filter { !catalog.isAdvertising || !AdminAgentAdvertising.names.contains($0.key) }
    let next = AdminAgentToolPolicy.build(own, after)
    var body: [String: Any] = [:]
    if next != AdminAgentToolPolicy.build(own, before) { body["toolPolicy"] = next }
    if catalog.isAdvertising {
      let names = AdminAgentAdvertising.names.filter { (before[$0] ?? true) != (after[$0] ?? true) }
      let changes = Dictionary(uniqueKeysWithValues: names.map { ($0, after[$0] ?? true) })
      if !changes.isEmpty { body["advertisingToolChanges"] = changes }
    }
    return body
  }

  /// Grants a batch, leaving out tools their app has since taken away. Returns the names of those.
  private func send(_ batch: [Change], _ session: AdminSession) async throws -> [String] {
    var rest = batch
    var removed: [String] = []
    let base = "/api/v1/integrations/mcp/tools/"
    let target = "policy-targets/" + AdminAgentPath.part(agentID)
    while !rest.isEmpty {
      do {
        if rest.count == 1 {
          try await session.patch(base + AdminAgentPath.part(rest[0].entry) + "/" + target, ["enabled": rest[0].on])
        } else {
          try await session.patch(base + target, ["entries": rest.map(\.wire)])
        }
        for change in rest { have[change.tool.key] = change.on }
        break
      } catch let error as ChatFailure where error.status == 404 && error.code == "TOOL_REGISTRY_ENTRY_NOT_FOUND" {
        let named = error.details["toolRegistryEntryId"].text
        let place = rest.firstIndex { $0.entry == named } ?? (rest.count == 1 && named.isEmpty ? 0 : nil)
        guard let place, rest[place].tool.crm != nil else { throw error }
        let gone = rest.remove(at: place).tool
        catalog?.retireCrmTool(gone.key)
        removed.append(gone.label)
      }
    }
    return removed
  }
}

/// The tools of an agent by what they are for. A group opens as a sheet of switches; a search shows them in place.
struct AdminAgentToolPicker: View {
  let groups: [AdminAgentToolGroup]
  let state: [String: Bool]
  var readOnly = false
  var onToggle: (String, Bool) -> Void = { _, _ in }
  @State private var search = ""
  @State private var opened: String?

  private var wanted: String { search.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var found: [AdminAgentToolGroup] { groups.compactMap { $0.narrowed(to: wanted) } }
  private var chosen: AdminAgentToolGroup? { groups.first { $0.id == opened } }

  var body: some View {
    if groups.isEmpty {
      NessieEmptyState(adminText("agents.designer.tools.noneRegistered"), icon: .tools)
    } else {
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        NessieSearchField(text: $search, placeholder: adminText("agents.designer.tools.search")).nessiePageMargin()
        if wanted.isEmpty {
          NessieSection {
            ForEach(groups, id: \.id) { group in
              NessieListRow(
                group.title, subtitle: AdminAgentWords.joined([group.detail, count(group)], "\n"),
                accessory: .chevron, subtitleLines: 4
              ) { opened = group.id }
            }
          }
        } else if found.isEmpty {
          NessieEmptyState(adminText("agents.designer.tools.noMatches", ["query": wanted]), icon: .search)
        } else {
          ForEach(found, id: \.id) { sections($0) }
        }
      }
      .nessieSheet(chosen?.title ?? "", isPresented: $opened.adminAgentShown(), size: .large) {
        if let chosen { sections(chosen) }
      }
    }
  }

  private func count(_ group: AdminAgentToolGroup) -> String {
    let enabled = group.tools.filter { AdminAgentToolPolicy.isOn($0, state) }.count
    let values = ["enabled": String(enabled), "total": String(group.tools.count)]
    return adminText("agents.designer.tools.enabledCount", values)
  }

  private func sections(_ group: AdminAgentToolGroup) -> some View {
    ForEach(group.parts ?? [group], id: \.id) { section($0) }
  }

  @ViewBuilder private func section(_ group: AdminAgentToolGroup) -> some View {
    // A search narrows what is drawn, never what the switch of a whole group moves.
    let whole = groups.flatMap { [$0] + ($0.parts ?? []) }.first { $0.id == group.id } ?? group
    let movable = whole.tools.filter { AdminAgentToolPolicy.canMove($0, state) }
    let locked = whole.tools.filter { $0.locked && $0.crm != nil }.count
    let ownerOnly = readOnly || locked == 0
      ? nil : AdminAgentWords.adminCount("agents.deepCrm.groupOwnerOnly", locked)
    NessieSection(group.title, footer: ownerOnly) {
      if !readOnly, movable.count > 1 {
        let all = movable.allSatisfy { AdminAgentToolPolicy.isOn($0, state) }
        let partial = movable.count < whole.tools.count
        let key = if partial {
          all ? "agents.designer.tools.disableEditable" : "agents.designer.tools.enableEditable"
        } else {
          all ? "agents.designer.tools.disableSection" : "agents.designer.tools.enableSection"
        }
        let title = adminText(key, ["section": whole.title])
        NessieListRow(title, leading: .icon(.sliders)) {
          for tool in movable where AdminAgentToolPolicy.isOn(tool, state) == all { onToggle(tool.key, !all) }
        }
      }
      ForEach(group.tools, id: \.key) { row($0) }
    }
  }

  private func row(_ tool: AdminAgentTool) -> some View {
    let on = AdminAgentToolPolicy.isOn(tool, state)
    let movable = !readOnly && AdminAgentToolPolicy.canMove(tool, state)
    let project = tool.projectOnly ? adminText("agents.overhaul.projectDelegatedOnly") : nil
    let stale = movable && tool.crm?.stale == true && !on && state[tool.key] == nil
    let renewal = stale ? adminText("agents.deepCrm.staleGrant") : nil
    let words = AdminAgentWords.joined([tool.detail, project, renewal], " ")
    return NessieSwitchRow(
      tool.label, detail: AdminAgentWords.joined([words, tool.code], "\n"),
      isOn: Binding(get: { on }, set: { onToggle(tool.key, $0) }), lockedReason: movable ? nil : reason(tool, on))
  }

  /// Why a switch cannot be moved here, or the plain state for somebody who only reads.
  private func reason(_ tool: AdminAgentTool, _ on: Bool) -> String {
    if AdminAgentToolPolicy.isIncluded(tool, state) { return adminText("agents.overhaul.checklistIncluded") }
    if AdminAgentTool.channelGranted.contains(tool.key) { return adminText("agents.overhaul.channelServiceGranted") }
    if let crm = tool.crm, crm.explicit, !on {
      return crm.stale ? adminText("agents.deepCrm.staleGrant") : adminText("agents.deepCrm.explicitCaption")
    }
    return on
      ? adminText("agents.designer.tools.enabled", ["name": tool.label])
      : adminText("agents.designer.tools.disabled", ["name": tool.label])
  }
}

/// An agent's tools on its own page: switches for who may change them, the same list to read for everybody else.
struct AdminAgentTools: View {
  let session: AdminSession
  let agent: AdminAgentRecord
  let editable: Bool
  @ObservedObject var form: AdminAgentForm
  @StateObject private var access = AdminAgentToolAccess()
  @State private var attempt = 0

  private var proposed: [String: Bool] {
    guard editable, let catalog = access.catalog else { return [:] }
    return catalog.review(
      selection: form.pendingToolSelection, toggles: form.proposedTools, current: access.state)
  }

  private func settleSelection() {
    guard form.pendingToolSelection != nil else { return }
    form.proposedTools = proposed
    form.pendingToolSelection = nil
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if editable { status }
      if agent.isAssistant { assistantNote }
      if let catalog = access.catalog {
        AdminAgentToolPicker(
          groups: catalog.groups, state: access.state.merging(proposed) { $1 }, readOnly: !editable
        ) { key, on in
          settleSelection()
          form.proposedTools[key] = nil
          access.set([key: on], session: session)
        }
        .onChange(of: form.pendingToolSelection, initial: true) { _, _ in settleSelection() }
      } else if let problem = access.problem {
        NessieErrorState(problem, layout: .inline) { attempt += 1 }
      } else {
        NessieSpinner(adminText("agents.designer.tools.loading"))
      }
    }
    .task(id: "\(agent.id)|\(attempt)") { await access.load(session, agent: agent, editable: editable) }
  }

  private var assistantNote: some View {
    let base = agent.todosEnabled
      ? adminText("agents.tools.personalAssistantAllTools")
      : adminText("agents.tools.personalAssistantAllToolsExceptTodos")
    let crm = access.catalog?.crmTools.isEmpty == false ? adminText("agents.deepCrm.personalAssistantTools") : nil
    return AdminAgentNote(AdminAgentWords.joined([base, crm], " "))
  }

  @ViewBuilder private var status: some View {
    if !session.viewer.isOwnerOrAdmin { AdminAgentNote(adminText("agents.tools.protectedAccessOwnerOnly")) }
    if !proposed.isEmpty {
      AdminAgentNote(AdminAgentWords.adminCount("agents.tools.assistantProposed", proposed.count)) {
        NessieButton(adminText("agents.tools.discardProposed"), size: .compact) {
          form.pendingToolSelection = nil
          form.proposedTools = [:]
        }
        NessieButton(adminText("agents.tools.applyProposed"), variant: .primary, size: .compact) {
          access.set(proposed, session: session)
          form.pendingToolSelection = nil
          form.proposedTools = [:]
        }
      }
    }
    if let refusal = access.refusal { AdminAgentNote(refusal, tone: .danger) }
    if let notice = access.notice { AdminAgentNote(notice) }
    if access.saving { NessieSaveStatus(.saving).nessiePageMargin() }
  }
}
