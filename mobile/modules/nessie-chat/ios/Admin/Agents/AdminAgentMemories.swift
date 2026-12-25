import NessieUI
import SwiftUI

/// What an agent has learned, and the switch that keeps it learning.
struct AdminAgentMemories: View {
  private static let stores = ["local", "learned", "remember"]

  let session: AdminSession
  let agent: AdminAgentRecord
  @StateObject private var actions = AdminAgentActions()
  @State private var scope = "personal"
  @State private var words = ""
  @State private var search = ""
  @State private var counts: [String: Int] = [:]
  @State private var opened: String?
  @State private var forgotten = false

  private var base: String { AdminAgentPath.agent(agent.id, "/memories") }
  private var asked: String { "\(scope)|\(search)|" }

  var body: some View {
    AdminAgentLine(adminText("agents.memories.description"))
    AdminAgentLoad(
      session: session, path: AdminAgentPath.agent(agent.id, "/memory"), version: actions.version,
      explain: AdminAgentMemoryWords.refusal
    ) { answer in
      VStack(alignment: .leading, spacing: NessieSpace.s16) { settled(answer["data"]) }
    }
    .nessieSheet(adminText("agents.memories.memories"), isPresented: $opened.adminAgentShown(), size: .large) {
      if let opened {
        AdminAgentMemory(
          session: session, agentID: agent.id, revision: opened, changed: { actions.refresh() },
          forgotten: {
            self.opened = nil
            forgotten = true
          })
      }
    }
  }

  @ViewBuilder private func settled(_ settings: ChatValue) -> some View {
    let connection = settings["connection"]
    let connected = connection["configured"].yes && connection["identityReady"].yes
    let allowed = settings["canChange"].yes
    NessieSection {
      NessieSwitchRow(
        adminText("agents.memories.switchLabel"), detail: adminText("agents.memories.switchDescription"),
        isOn: Binding(get: { settings["enabled"].yes }, set: { keep($0) }), isBusy: actions.busy != nil,
        lockedReason: allowed ? nil : settings["refusal"].text)
    }
    if let refusal = actions.refusal { AdminAgentNote(AdminAgentMemoryWords.refusal(refusal), tone: .danger) }
    AdminAgentNote(adminText("agents.memories.localAvailable"))
    if connection["configured"].yes, !connected {
      AdminAgentNote(adminText("agents.memories.identityRequired"), tone: .warning)
    }
    NessieSegmentedControl(
      adminText("agents.memories.scope"), selection: $scope,
      options: [
        NessieOption("personal", adminText("agents.memories.personal")),
        NessieOption("shared", adminText("agents.memories.shared")),
      ]
    )
    .nessiePageMargin()
    AdminAgentLine(
      scope == "personal"
        ? adminText("agents.memories.personalDescription") : adminText("agents.memories.sharedDescription"))
    NessieSearchField(text: $words, placeholder: adminText("agents.memories.search")) {
      search = String(words.trimmingCharacters(in: .whitespacesAndNewlines).prefix(2000))
    }
    .nessiePageMargin()
    .onChange(of: words) { if words.isEmpty { search = "" } }
    if forgotten {
      AdminAgentNote(
        adminText("agents.memories.forgotten"), tone: .success, onDismiss: { forgotten = false })
    }
    list("local", adminText("agents.memories.savedPreferences"))
    list("learned", adminText("agents.memories.procedures"))
    if connected {
      list(
        "remember",
        scope == "personal" ? adminText("agents.memories.learned") : adminText("agents.memories.keptForTeam"))
    }
    let read = Self.stores.filter { connected || $0 != "remember" }.map { counts[asked + $0] }
    if read.allSatisfy({ $0 == 0 }) {
      NessieEmptyState(
        search.isEmpty ? adminText("agents.memories.empty") : adminText("agents.memories.emptySearch"),
        icon: .brain)
    }
  }

  private func keep(_ enabled: Bool) {
    actions.run("switch", session) {
      try await session.put(AdminAgentPath.agent(agent.id, "/memory"), ["enabled": enabled])
      actions.refresh()
    }
  }

  private func list(_ store: String, _ title: String) -> some View {
    let key = asked + store
    return AdminAgentFeed(
      session: session,
      path: AdminAgentPath.query(base, [("scope", scope), ("store", store), ("query", search)]),
      version: actions.version, explain: AdminAgentMemoryWords.refusal,
      slice: { answer in
        let data = answer["data"]
        // The person's own card comes with the first page and is drawn above the rows.
        let card = data["card"] == .null ? [] : [data["card"]]
        return AdminAgentSlice(rows: card + data["records"].items, next: answer["meta"]["nextCursor"].text)
      }
    ) { rows in
      let card = rows.first { $0["slots"] != .null }
      let records = rows.filter { $0["slots"] == .null }
      let slots = card?["slots"].items ?? []
      let entries = card?["entries"].items ?? []
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        LoadStandIn()
        group(adminText("agents.memories.card"), slots)
        group(adminText("agents.memories.cardEntries"), entries)
        if (card?["omitted"].count ?? 0) > 0 { AdminAgentLine(adminText("agents.memories.cardOmitted")) }
        group(title, records)
      }
      .onChange(of: records.count + slots.count + entries.count, initial: true) { _, count in
        counts[key] = count
      }
    }
    .id(key)
  }

  @ViewBuilder private func group(_ title: String, _ rows: [ChatValue]) -> some View {
    if !rows.isEmpty {
      NessieSection(title) {
        ForEach(rows, id: \.agentRevision) { row in
          let slot = row["slot"].text
          NessieListRow(
            row["text"].text,
            subtitle: AdminAgentWords.joined([
              slot.isEmpty ? nil : AdminAgentMemoryWords.slot(slot), AdminAgentMemoryWords.role(row["role"].text),
              AdminAgentMemoryWords.state(row),
              row["otherAgent"].yes ? adminText("agents.memories.byAnotherAgent") : nil,
            ]),
            leading: .icon(.brain), accessory: .chevron, titleLines: 4
          ) {
            forgotten = false
            opened = row.agentRevision
          }
        }
      }
    }
  }
}

private extension ChatValue {
  var agentRevision: String { self["revisionId"].text }
}

/// One memory: its words, where they came from, and the way to correct, trust or forget them.
private struct AdminAgentMemory: View {
  let session: AdminSession
  let agentID: String
  let changed: () -> Void
  let forgotten: () -> Void
  @StateObject private var actions = AdminAgentActions()
  @State private var revision: String
  @State private var editing = false
  @State private var forgetting = false
  @State private var draft = ""
  @State private var saved: String?

  init(
    session: AdminSession, agentID: String, revision: String, changed: @escaping () -> Void,
    forgotten: @escaping () -> Void
  ) {
    self.session = session
    self.agentID = agentID
    self.changed = changed
    self.forgotten = forgotten
    _revision = State(initialValue: revision)
  }

  private var path: String {
    AdminAgentPath.agent(agentID, "/memories/") + AdminAgentPath.part(revision)
  }

  var body: some View {
    AdminAgentLoad(
      session: session, path: path, version: actions.version, explain: AdminAgentMemoryWords.refusal
    ) { answer in
      let memory = answer["data"]
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        if editing, memory["canEdit"].yes { editor(memory) } else { reader(memory) }
        if let refusal = actions.refusal {
          AdminAgentNote(
            AdminAgentMemoryWords.refusal(refusal), tone: .danger, onDismiss: { actions.clear() })
        }
      }
    }
    .nessieConfirm(
      adminText("agents.memories.forgetTitle"), isPresented: $forgetting,
      message: adminText("agents.memories.forgetBody"), confirmTitle: adminText("agents.memories.forget"),
      cancelTitle: adminText("agents.memories.cancel")
    ) {
      actions.run("forget", session) {
        try await session.post(path + "/forget")
        changed()
        forgotten()
      }
    }
  }

  @ViewBuilder private func reader(_ memory: ChatValue) -> some View {
    if let saved { AdminAgentNote(saved, tone: .success) }
    let slot = memory["slot"].text
    let shared = memory["scope"].text == "shared"
    NessieSection {
      NessieListRow(
        slot.isEmpty ? AdminAgentMemoryWords.role(memory["role"].text) : AdminAgentMemoryWords.slot(slot),
        subtitle: AdminAgentWords.joined([
          AdminAgentMemoryWords.state(memory),
          shared ? adminText("agents.memories.shared") : adminText("agents.memories.personal"),
        ]),
        leading: .icon(.brain))
    }
    if memory["learning"] != .null { learning(memory) }
    AdminAgentMarkdown(words: memory["markdown"].text)
    let sources = memory["sources"].items
    if !sources.isEmpty {
      NessieSection(adminText("agents.memories.learnedIn")) {
        ForEach(Array(sources.enumerated()), id: \.offset) { _, source in
          let href = source["href"].text
          NessieListRow(
            AdminAgentMemoryWords.source(source), leading: .icon(.link),
            accessory: href.isEmpty ? .none : .chevron, action: href.isEmpty ? nil : { session.open(href) })
        }
      }
    }
    if memory["otherAgent"].yes { AdminAgentLine(adminText("agents.memories.otherAgent")) }
    if memory["canEdit"].yes {
      AdminAgentButton(adminText("agents.memories.edit"), icon: .pencil, enabled: actions.busy == nil) {
        draft = memory["markdown"].text
        saved = nil
        editing = true
      }
    }
    if memory["canForget"].yes {
      AdminAgentButton(
        adminText("agents.memories.forget"), icon: .trash, destructive: true, busy: actions.busy == "forget",
        enabled: actions.busy == nil
      ) { forgetting = true }
    }
  }

  /// How a procedure has done so far, and whether a person vouches for it.
  @ViewBuilder private func learning(_ memory: ChatValue) -> some View {
    let learning = memory["learning"]
    if ["candidate", "provisional"].contains(memory["state"].text) {
      AdminAgentNote(adminText("agents.memories.unverifiedProcedure"), tone: .warning)
    }
    let allowed = learning["canSetReliable"].yes
    let run = learning["lastSuccessfulRunHref"].text
    let reason = learning["stateReason"].text
    NessieSection(footer: adminText("agents.memories.reliableHelp")) {
      NessieListRow(
        adminText(
          "agents.memories.evidence",
          [
            "applied": AdminAgentWords.number(learning["applied"].count),
            "passed": AdminAgentWords.number(learning["passed"].count),
            "failed": AdminAgentWords.number(learning["failed"].count),
          ]),
        subtitle: reason.isEmpty ? nil : adminText("agents.memories.stateReasons." + reason),
        leading: .icon(.barChart))
      if !run.isEmpty {
        NessieListRow(
          adminText("agents.memories.lastSuccessfulRun"), leading: .icon(.checkCircle), accessory: .chevron
        ) { session.open(run) }
      }
      NessieSwitchRow(
        adminText("agents.memories.reliable"),
        isOn: Binding(get: { memory["state"].text == "active" }, set: { trust($0) }),
        isBusy: actions.busy == "reliable", lockedReason: allowed ? nil : blocked(learning))
    }
  }

  private func blocked(_ learning: ChatValue) -> String {
    switch learning["reliableRefusal"].text {
    case "requires_trials": return adminText("agents.memories.reliableBlocked.requires_trials")
    case "retired": return adminText("agents.memories.reliableBlocked.retired")
    default: return adminText("agents.memories.reliableBlocked.write_denied")
    }
  }

  private func trust(_ reliable: Bool) {
    let path = path
    actions.run("reliable", session) {
      try await session.put(path + "/reliable", ["reliable": reliable])
      actions.refresh()
      changed()
    }
  }

  @ViewBuilder private func editor(_ memory: ChatValue) -> some View {
    let local = memory["store"].text == "local"
    let replaces = local && memory["correctionState"].text == "active"
    let candidate = local && revision.hasPrefix("learned.")
    NessieSectionHeader(adminText("agents.memories.editTitle"))
    AdminAgentField(
      adminText("agents.memories.editLabel"),
      help: candidate ? adminText("agents.memories.localCandidateEditGuidance")
        : replaces ? adminText("agents.memories.personalEditGuidance") : adminText("agents.memories.editGuidance")
    ) {
      NessieTextArea("", text: $draft, minLines: 8, maxLines: 24)
    }
    .disabled(actions.busy != nil)
    let empty = draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    AdminAgentButton(
      replaces ? adminText("agents.memories.updatePreference") : adminText("agents.memories.proposeCorrection"),
      variant: .primary, busy: actions.busy == "edit",
      enabled: !empty && draft != memory["markdown"].text && draft.count <= 100_000
    ) { correct() }
    AdminAgentButton(adminText("agents.memories.cancel"), enabled: actions.busy == nil) {
      actions.clear()
      editing = false
    }
  }

  private func correct() {
    let body: [String: Any] = ["markdown": draft, "requestId": UUID().uuidString.lowercased()]
    let path = path
    actions.run("edit", session) {
      let result = try await session.post(path + "/revisions", body)
      saved = result["state"].text == "active"
        ? adminText("agents.memories.corrected") : adminText("agents.memories.saved")
      editing = false
      let next = result["revisionId"].text
      if next.isEmpty || next == revision { actions.refresh() } else { revision = next }
      changed()
    }
  }
}

/// The names of what a memory is, how far it is trusted and where it came from.
enum AdminAgentMemoryWords {
  static func role(_ role: String) -> String { adminText("agents.memories.roles." + role) }
  static func slot(_ slot: String) -> String { adminText("agents.memories.slots." + slot) }

  static func state(_ memory: ChatValue) -> String {
    let state = memory["state"].text
    if memory["learning"] != .null {
      switch state {
      case "candidate", "provisional": return adminText("agents.memories.learningStates.candidate")
      case "active": return adminText("agents.memories.reliable")
      case "suspended": return adminText("agents.memories.learningStates.suspended")
      default: break
      }
    }
    return adminText("agents.memories.states." + state)
  }

  static func source(_ source: ChatValue) -> String {
    let label = source["label"].text
    let named = ["name": label]
    switch source["kind"].text {
    case "channel":
      return label.isEmpty
        ? adminText("agents.memories.sources.conversation") : adminText("agents.memories.sources.channel", named)
    case "project":
      return label.isEmpty
        ? adminText("agents.memories.sources.someProject") : adminText("agents.memories.sources.project", named)
    case "team":
      return label.isEmpty
        ? adminText("agents.memories.sources.yourTeam") : adminText("agents.memories.sources.team", named)
    case "organization": return adminText("agents.memories.sources.organization")
    case "personal": return adminText("agents.memories.sources.personal")
    case "document": return adminText("agents.memories.sources.document")
    default: return label.isEmpty ? adminText("agents.memories.sources.document") : label
    }
  }

  /// What went wrong, from the server's stable code. A failed read is never shown as "nothing kept".
  static func refusal(_ error: Error) -> String {
    let failure = error as? ChatFailure
    switch failure?.code ?? "" {
    case "AGENT_MEMORY_SWITCH_DENIED": return failure?.message ?? adminText("agents.memories.errors.generic")
    case "MEMORY_NOT_CONFIGURED": return adminText("agents.memories.errors.MEMORY_NOT_CONFIGURED")
    case "MEMORY_IDENTITY_REQUIRED": return adminText("agents.memories.errors.MEMORY_IDENTITY_REQUIRED")
    case "MEMORY_NOT_PAIRED": return adminText("agents.memories.errors.MEMORY_NOT_PAIRED")
    case "MEMORY_REFUSED": return adminText("agents.memories.errors.MEMORY_REFUSED")
    case "MEMORY_UNAVAILABLE": return adminText("agents.memories.errors.MEMORY_UNAVAILABLE")
    case "MEMORY_NOT_FOUND": return adminText("agents.memories.errors.MEMORY_NOT_FOUND")
    case "MEMORY_WRITE_DENIED": return adminText("agents.memories.errors.MEMORY_WRITE_DENIED")
    case "MEMORY_UNCHANGED": return adminText("agents.memories.errors.MEMORY_UNCHANGED")
    default: return adminText("agents.memories.errors.generic")
    }
  }
}
