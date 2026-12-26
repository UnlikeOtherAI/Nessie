import NessieUI
import SwiftUI

/// The helpers a parent can name in a rule or tick for a child: the family's helpers, never a
/// spawned sub-helper or the app's own work agents (`member-rules/agent-choices.ts`).
enum FamilyRuleHelpers {
  static func load(_ api: ChatAPI, withAssistant: Bool) async -> [NessieOption<String>] {
    let agents = (try? await api.get("/api/v1/agents?scope=all").items) ?? []
    return agents
      .filter { $0["parentAgentId"].text.isEmpty }
      .filter { $0["agentKind"].text == "personal_assistant" || !$0["systemManaged"].yes }
      .filter { withAssistant || $0["agentKind"].text != "personal_assistant" }
      .map { NessieOption($0.id, $0["name"].text) }
      .sorted { $0.title.localizedCaseInsensitiveCompare($1.title) == .orderedAscending }
  }
}

/// One list of house rules: the child's own, or the one for every child in the family.
struct FamilyRuleList: View {
  let api: ChatAPI
  /// Where the list lives: a child's `…/guidance`, or `/api/v1/identity/supervision/guidance`.
  let path: String
  let title: String
  let footer: String
  let helpers: [NessieOption<String>]
  /// Why nothing can be changed here, when the server says so.
  var refusal: (String) -> String = { _ in "" }

  private struct Draft: Identifiable {
    /// Empty for a new rule.
    let id: String
    var text: String
    var helper: String?
  }

  @State private var phase: NessieLoadPhase<ChatValue> = .loading
  @State private var revision = 0
  @State private var draft: Draft?
  @State private var failure: String?
  @State private var saving = false

  var body: some View {
    NessieSection(title, footer: footer) {
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { answer in
        let refused = answer["refusal"].text
        if !refused.isEmpty {
          NessieListRow(refusal(refused), titleLines: 6)
        } else {
          ForEach(answer["lines"].items, id: \.id) { line in
            NessieListRow(
              line["text"].text,
              subtitle: familyText("shell.memberRules.guidance.forWhom", ["agent": name(line["agentId"])]),
              accessory: .chevron, titleLines: 6
            ) {
              let helper = line["agentId"].text
              draft = Draft(id: line.id, text: line["text"].text, helper: helper.isEmpty ? nil : helper)
            }
          }
          // With no rules yet, the row that adds one says so.
          NessieListRow(
            familyText("shell.memberRules.guidance.add"),
            subtitle: answer["lines"].items.isEmpty ? familyText("shell.memberRules.guidance.empty") : nil,
            leading: .icon(.plus, tone: .accent)
          ) { draft = Draft(id: "", text: "", helper: nil) }
        }
      })
    }
    .sheet(item: $draft) { _ in sheet }
    .task(id: revision) { await load() }
  }

  private var sheet: some View {
    let text = Binding(get: { draft?.text ?? "" }, set: { draft?.text = String($0.prefix(500)) })
    let helper = Binding<String?>(get: { draft?.helper }, set: { draft?.helper = $0 })
    let empty = (draft?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    return NessieSheetScaffold(
      title,
      confirm: NessieSheetAction(
        familyText(draft?.id.isEmpty == false ? "shell.memberRules.guidance.save" : "shell.memberRules.guidance.add"),
        disabled: empty || saving, isLoading: saving
      ) { Task { await keep() } },
      onClose: { draft = nil },
      content: {
        Group {
          NessieFormField(familyText("shell.memberRules.guidance.textLabel"), isRequired: true) {
            NessieTextArea(familyText("shell.memberRules.guidance.placeholder"), text: text, minLines: 3)
          }
          NessieFormField(familyText("shell.memberRules.guidance.forLabel")) {
            NessieSelect(familyText("shell.memberRules.guidance.allAgents"), selection: helper, options: helpers)
          }
        }
        .nessiePageMargin()
        if let failure { FamilyRefusalLine(text: failure) }
        if draft?.id.isEmpty == false {
          NessieButton(
            familyText("shell.memberRules.guidance.remove"), icon: .trash, variant: .plain, destructive: true,
            fullWidth: true
          ) { Task { await remove() } }
          .nessiePageMargin()
        }
      })
  }

  /// "Every helper", the helper's name, or that the helper has gone.
  private func name(_ agent: ChatValue) -> String {
    if agent.text.isEmpty { return familyText("shell.memberRules.guidance.allAgents") }
    return helpers.first { $0.value == agent.text }?.title ?? familyText("shell.memberRules.guidance.formerAgent")
  }

  @MainActor private func keep() async {
    guard let draft, !saving else { return }
    let body: [String: Any] = [
      "text": draft.text.trimmingCharacters(in: .whitespacesAndNewlines), "agentId": draft.helper.orNull
    ]
    await change(
      draft.id.isEmpty ? path : path + "/" + ClientsLink.segment(draft.id), draft.id.isEmpty ? "POST" : "PATCH", body)
  }

  @MainActor private func remove() async {
    guard let draft, !saving else { return }
    await change(path + "/" + ClientsLink.segment(draft.id), "DELETE", nil)
  }

  @MainActor private func change(_ target: String, _ method: String, _ body: [String: Any]?) async {
    saving = true
    failure = nil
    defer { saving = false }
    do {
      try await api.get(target, method, body)
      guard api.isActive else { return }
      draft = nil
      revision += 1
    } catch {
      guard api.isActive else { return }
      let said = (error as? ChatFailure)?.message ?? ""
      failure = said.isEmpty ? familyText("shell.memberRules.guidance.saveFailed") : said
    }
  }

  @MainActor private func load() async {
    do {
      let answer = try await api.get(path)
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(answer)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("shell.memberRules.guidance.loadFailed"))
    }
  }
}

/// The House rules tab: what every helper sticks to with this child, then the rules for every
/// child in the family. The child sees that there are rules, never what they say.
struct FamilyChildRules: View {
  let api: ChatAPI
  let child: FamilyChild

  @State private var helpers: [NessieOption<String>] = []

  var body: some View {
    FamilyRuleList(
      api: api, path: child.path("guidance"), title: familyText("shell.memberRules.guidance.title"),
      footer: familyText("shell.memberRules.guidance.description", ["name": child.name]), helpers: helpers,
      refusal: { familyText("shell.memberRules.refusal." + $0, ["name": child.name]) }
    )
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.child.rules")
    FamilyRuleList(
      api: api, path: "/api/v1/identity/supervision/guidance",
      title: familyText("shell.memberRules.guidance.supervisedTitle"),
      footer: familyText("shell.memberRules.guidance.supervisedDescription", ["name": child.name]),
      helpers: helpers
    )
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.child.rulesForAll")
    .task { helpers = await FamilyRuleHelpers.load(api, withAssistant: true) }
  }
}

/// "Tell Digit how to help Tom" under a chat a parent is reading: one house rule for this child
/// and this chat's helper, added to the list the House rules tab shows. Nothing is written in the chat.
struct FamilyChatHouseRule: View {
  let api: ChatAPI
  let child: FamilyChild
  /// The helpers in the chat (`{id, name}`).
  let helpers: [ChatValue]

  @State private var text = ""
  @State private var chosen: String?
  @State private var busy = false
  @State private var added = false
  @State private var failure: String?

  private var helper: ChatValue? { helpers.first { $0.id == chosen } ?? helpers.first }

  var body: some View {
    let label = familyText("parents.rule.label", [
      "helper": helper?["name"].text ?? familyText("parents.rule.helpers"), "name": child.name
    ])
    return VStack(alignment: .leading, spacing: NessieSpace.s12) {
      VStack(alignment: .leading, spacing: NessieSpace.s12) {
        if helpers.count > 1 {
          NessieFormField(familyText("parents.rule.forHelper")) {
            NessieSelect(
              helper?["name"].text ?? "", selection: Binding(get: { helper?.id ?? "" }, set: { chosen = $0 }),
              options: helpers.map { NessieOption($0.id, $0["name"].text) })
          }
        }
        NessieFormField(label) {
          NessieTextArea(familyText("parents.rule.placeholder"), text: $text, minLines: 2, maxLines: 5)
        }
        NessieButton(
          familyText("parents.rule.add"), icon: .plus, variant: .primary, fullWidth: true, isLoading: busy
        ) { Task { await add() } }
        .disabled(busy || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        if added { Text(familyText("parents.rule.added")).nessieText(.footnote, .inkMuted) }
      }
      .nessiePageMargin()
      if let failure { FamilyRefusalLine(text: failure) }
    }
    .onChange(of: text) { _, new in if !new.isEmpty { added = false } }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.child.chatRule")
  }

  @MainActor private func add() async {
    let rule = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(500))
    guard !rule.isEmpty, !busy else { return }
    busy = true
    failure = nil
    defer { busy = false }
    do {
      try await api.get(child.path("guidance"), "POST", ["text": rule, "agentId": (helper?.id).orNull])
      guard api.isActive else { return }
      text = ""
      added = true
    } catch {
      guard api.isActive else { return }
      let said = (error as? ChatFailure)?.message ?? ""
      failure = said.isEmpty ? familyText("parents.rule.failed") : said
    }
  }
}
