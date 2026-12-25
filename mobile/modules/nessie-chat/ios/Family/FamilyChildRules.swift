import NessieUI
import SwiftUI

private func familyRuleText(_ key: String, _ values: [String: String] = [:]) -> String {
  familyHomeText("shell.memberRules." + key, values)
}

/// The helpers an admin can name for a child: the family's own, not spawned or built-in work ones.
func familyRuleAgents(_ api: ChatAPI) async throws -> [ChatValue] {
  try await api.get("/api/v1/agents?scope=all", forceNetwork: true).items
    .filter { $0["parentAgentId"].text.isEmpty }
    .filter { $0["agentKind"].text == "personal_assistant" || $0["systemManaged"] != .flag(true) }
    .sorted { $0["name"].text.localizedStandardCompare($1["name"].text) == .orderedAscending }
}

/// A list of house rules: one child's, or the rules for every child of the family.
private struct FamilyRuleList: View {
  let api: ChatAPI
  let path: String
  let lines: [ChatValue]
  let agents: [ChatValue]
  let writable: Bool
  let changed: () -> Void

  private struct Draft: Identifiable {
    let id: String
    var text: String
    var agentID: String
  }

  @State private var draft: Draft?
  @State private var busy = false
  @State private var problem: String?

  var body: some View {
    VStack(spacing: NessieSpace.s8) {
      if let problem { FamilyRefusalLine(text: problem) }
      NessieSection {
        if lines.isEmpty { NessieListRow(familyRuleText("guidance.empty")) }
        ForEach(lines, id: \.id) { row($0) }
      }
      if writable {
        NessieButton(familyRuleText("guidance.add"), icon: .plus, variant: .secondary, fullWidth: true) {
          problem = nil
          draft = Draft(id: "", text: "", agentID: "")
        }
        .nessiePageMargin()
      }
    }
    .sheet(item: $draft) { value in editor(value) }
  }

  private func target(_ line: ChatValue) -> String {
    let agent = line["agentId"].text
    if agent.isEmpty { return familyRuleText("guidance.allAgents") }
    let name = agents.first { $0.id == agent }?["name"].text
    return name ?? familyRuleText("guidance.formerAgent")
  }

  private func row(_ line: ChatValue) -> some View {
    var items = [
      NessieMenuItem(familyRuleText("guidance.remove"), icon: .trash, destructive: true) {
        Task { await write(path + "/" + ClientsLink.segment(line.id), "DELETE", nil) }
      }
    ]
    if writable {
      items.insert(
        NessieMenuItem(familyRuleText("guidance.edit"), icon: .pencil) {
          problem = nil
          draft = Draft(id: line.id, text: line["text"].text, agentID: line["agentId"].text)
        }, at: 0)
    }
    return HStack(spacing: NessieSpace.s4) {
      NessieListRow(
        line["text"].text, subtitle: familyRuleText("guidance.forWhom", ["agent": target(line)]),
        titleLines: 20)
      NessieMoreButton(items: items).padding(.trailing, NessieSpace.s8)
    }
  }

  private func editor(_ value: Draft) -> some View {
    let text = Binding(get: { draft?.text ?? "" }, set: { draft?.text = String($0.prefix(500)) })
    let agent = Binding(get: { draft?.agentID ?? "" }, set: { draft?.agentID = $0 })
    let empty = (draft?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    return NessieSheetScaffold(
      familyRuleText("guidance.title"),
      confirm: NessieSheetAction(
        familyRuleText(value.id.isEmpty ? "guidance.add" : "guidance.save"), disabled: busy || empty,
        isLoading: busy
      ) { save() },
      onClose: { draft = nil }, content: {
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        if let problem { NessieNotice(problem, tone: .danger) }
        NessieFormField(familyRuleText("guidance.textLabel")) {
          NessieTextArea(familyRuleText("guidance.placeholder"), text: text, minLines: 3, maxLines: 8)
        }
        NessieFormField(familyRuleText("guidance.forLabel")) {
          NessieSelect(
            familyRuleText("guidance.forLabel"), selection: agent,
            options: [NessieOption("", familyRuleText("guidance.allAgents"))]
              + agents.map { NessieOption($0.id, $0["name"].text) })
        }
      }
      .padding(NessieSpace.s16)
    })
  }

  private func save() {
    guard let draft, !busy else { return }
    let body: [String: Any] = [
      "text": draft.text.trimmingCharacters(in: .whitespacesAndNewlines),
      "agentId": draft.agentID.isEmpty ? NSNull() : draft.agentID as Any
    ]
    Task { @MainActor in
      let done = draft.id.isEmpty
        ? await write(path, "POST", body)
        : await write(path + "/" + ClientsLink.segment(draft.id), "PATCH", body)
      if done { self.draft = nil }
    }
  }

  @MainActor private func write(_ target: String, _ method: String, _ body: [String: Any]?) async -> Bool {
    guard !busy else { return false }
    busy = true
    problem = nil
    defer { busy = false }
    do {
      try await api.get(target, method, body)
      guard api.isActive else { return false }
      changed()
      return true
    } catch {
      guard api.isActive else { return false }
      problem = familyRefusalText(error, familyRuleText("guidance.saveFailed"))
      return false
    }
  }
}

/// The house rules tab: this child's rules, and the ones for every child.
struct FamilyChildRules: View {
  let api: ChatAPI
  let child: FamilyMember

  private struct Loaded {
    let lines: [ChatValue]
    let refusal: String
    let shared: [ChatValue]?
    let agents: [ChatValue]
  }

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var revision = 0

  private var path: String { FamilyParentsAPI.person(child.userID) + "/guidance" }
  private let sharedPath = "/api/v1/identity/supervision/guidance"

  var body: some View {
    VStack(spacing: NessieSpace.s16) {
      NessieNotice(familyRuleText("guidance.description", ["name": child.name])).nessiePageMargin()
      NessieLoadState(phase, retry: { revision += 1 }, content: { value in
        if value.refusal.isEmpty {
          FamilyRuleList(
            api: api, path: path, lines: value.lines, agents: value.agents, writable: true,
            changed: { revision += 1 })
          if let shared = value.shared {
            NessieNotice(
              familyRuleText("guidance.supervisedDescription", ["name": child.name]),
              title: familyRuleText("guidance.supervisedTitle")
            )
            .nessiePageMargin()
            FamilyRuleList(
              api: api, path: sharedPath, lines: shared, agents: value.agents, writable: true,
              changed: { revision += 1 })
          }
        } else {
          NessieNotice(familyRuleText("refusal." + value.refusal, ["name": child.name])).nessiePageMargin()
          // What was written before the refusal can still be taken off.
          if !value.lines.isEmpty {
            FamilyRuleList(
              api: api, path: path, lines: value.lines, agents: value.agents, writable: false,
              changed: { revision += 1 })
          }
        }
      })
    }
    .task(id: revision) { await load() }
  }

  @MainActor private func load() async {
    do {
      let own = try await api.get(path, forceNetwork: true)
      let mark = try await api.get(
        FamilyParentsAPI.person(child.userID) + "/supervision", forceNetwork: true)
      let shared = mark["supervised"].yes
        ? try await api.get(sharedPath, forceNetwork: true)["lines"].items : nil
      // The rules stand on their own: a refused helper list leaves the For choice at "all helpers".
      let agents = (try? await familyRuleAgents(api)) ?? []
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(Loaded(
        lines: own["lines"].items, refusal: own["refusal"].text, shared: shared, agents: agents))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase, !DocsAPI.withdrawn(error) { return }
      phase = .failed(familyRuleText("guidance.loadFailed"))
    }
  }
}

/// One house rule added from under the chat that prompted it.
struct FamilyChatHouseRule: View {
  let api: ChatAPI
  let child: FamilyMember
  let agents: [ChatValue]

  @State private var text = ""
  @State private var agentID = ""
  @State private var busy = false
  @State private var added = false
  @State private var problem: String?

  private func word(_ key: String, _ values: [String: String] = [:]) -> String {
    familyHouseText("parents.rule." + key, values)
  }

  private var helper: ChatValue? { agents.first { $0.id == agentID } ?? agents.first }

  var body: some View {
    let name = helper.map(familyChildAgentName) ?? word("helpers")
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      if agents.count > 1 {
        NessieSelect(
          word("forHelper"),
          selection: Binding(get: { helper?.id ?? "" }, set: { agentID = $0 }),
          options: agents.map { NessieOption($0.id, familyChildAgentName($0)) })
      }
      NessieFormField(word("label", ["helper": name, "name": child.name])) {
        NessieTextField(
          word("placeholder"),
          text: Binding(get: { text }, set: { text = String($0.prefix(500)); added = false }))
      }
      NessieButton(word("add"), isLoading: busy) { add() }
        .disabled(busy || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      if added { NessieNotice(word("added"), tone: .success) }
      if let problem { NessieNotice(problem, tone: .danger) }
    }
    .nessiePageMargin()
  }

  private func add() {
    let rule = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !busy, !rule.isEmpty else { return }
    busy = true
    added = false
    problem = nil
    let agent = helper?.id ?? ""
    Task { @MainActor in
      defer { busy = false }
      do {
        try await api.get(
          FamilyParentsAPI.person(child.userID) + "/guidance", "POST",
          ["text": rule, "agentId": agent.isEmpty ? NSNull() : agent as Any])
        guard api.isActive else { return }
        text = ""
        added = true
      } catch {
        guard api.isActive else { return }
        problem = familyRefusalText(error, word("failed"))
      }
    }
  }
}
