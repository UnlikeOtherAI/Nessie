import NessieUI
import SwiftUI

/// Lines agents follow when they work for one member, or for every supervised member of the team when `shared`.
struct OrgGuidance: View {
  let session: AdminSession
  let name: String
  let path: String
  let shared: Bool

  var body: some View {
    let copy = OrgCopy(session)
    OrgLoaded(session: session, path: path, failure: copy.rules("guidance.loadFailed")) { answer, reload in
      let refusal = answer["data"]["refusal"].text
      if refusal.isEmpty {
        OrgLoaded(session: session, path: OrgAgentChoices.path) { agents, _ in
          OrgGuidanceLines(
            session: session, name: name, path: path, shared: shared, lines: answer["data"]["lines"].items,
            agents: OrgAgentChoices.read(agents, family: copy.family, assistant: true), reload: reload)
        }
      } else {
        NessieSection(copy.rules("guidance.title")) {
          NessieListRow(copy.rules("refusal." + refusal, ["name": name]), leading: .icon(.lock), titleLines: 4)
        }
      }
    }
  }
}

private struct OrgGuidanceLines: View {
  private struct Draft {
    /// Empty for a new line.
    var id = ""
    var text = ""
    var agent = ""
  }

  /// What the server stores in one line.
  private static let limit = 500

  let session: AdminSession
  let name: String
  let path: String
  let shared: Bool
  let lines: [ChatValue]
  let agents: [NessieOption<String>]
  let reload: () -> Void
  @StateObject private var action = OrgAction()
  @State private var draft: Draft?

  var body: some View {
    let copy = OrgCopy(session)
    NessieSection(
      shared ? copy.rules("guidance.supervisedTitle") : copy.rules("guidance.title"),
      footer: shared
        ? copy.rules("guidance.supervisedDescription", ["name": name])
        : copy.rules("guidance.description", ["name": name])
    ) {
      if lines.isEmpty { NessieListRow(copy.rules("guidance.empty")) }
      ForEach(lines, id: \.self) { line in row(line, copy) }
      NessieListRow(copy.rules("guidance.add"), leading: .icon(.plus, tone: .accent)) { draft = Draft() }
    }
    .disabled(action.busy)
    .nessieSheet(
      copy.rules("guidance.title"), isPresented: .orgPresent($draft), size: .large,
      confirm: NessieSheetAction(
        draft?.id.isEmpty == true ? copy.rules("guidance.add") : copy.rules("guidance.save"),
        disabled: draft?.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty != false,
        isLoading: action.busy, action: save)
    ) { form(copy) }
    if draft == nil { OrgProblem(action: action) }
  }

  private func row(_ line: ChatValue, _ copy: OrgCopy) -> some View {
    let agent = line["agentId"].text
    let known = agents.first { $0.value == agent }?.title ?? copy.rules("guidance.formerAgent")
    return HStack(spacing: 0) {
      NessieListRow(
        line["text"].text,
        subtitle: copy.rules("guidance.forWhom", ["agent": agent.isEmpty ? copy.rules("guidance.allAgents") : known]),
        titleLines: 8)
      NessieMoreButton(items: [
        NessieMenuItem(copy.rules("guidance.edit"), icon: .pencil) {
          draft = Draft(id: line.id, text: line["text"].text, agent: agent)
        },
        NessieMenuItem(copy.rules("guidance.remove"), icon: .trash, destructive: true) { remove(line.id) },
      ])
    }
  }

  @ViewBuilder private func form(_ copy: OrgCopy) -> some View {
    NessieFormField(copy.rules("guidance.textLabel"), isRequired: true) {
      NessieTextArea(
        copy.rules("guidance.placeholder"),
        text: Binding(get: { draft?.text ?? "" }, set: { draft?.text = String($0.prefix(Self.limit)) }))
    }
    .nessiePageMargin()
    OrgSelect(
      label: copy.rules("guidance.forLabel"), value: draft?.agent ?? "",
      options: [NessieOption("", copy.rules("guidance.allAgents"))] + agents
    ) { draft?.agent = $0 }
    OrgProblem(action: action)
  }

  private func save() {
    guard let draft else { return }
    let agent: Any = draft.agent.isEmpty ? NSNull() : draft.agent
    let body: [String: Any] = ["text": draft.text, "agentId": agent]
    write {
      if draft.id.isEmpty {
        try await session.post(path, body)
      } else {
        try await session.patch(path + "/" + orgQuery(draft.id), body)
      }
      self.draft = nil
    }
  }

  private func remove(_ id: String) {
    write { try await session.delete(path + "/" + orgQuery(id)) }
  }

  private func write(_ work: @escaping @MainActor () async throws -> Void) {
    let failure = OrgCopy(session).rules("guidance.saveFailed")
    action.run(message: { session.errorMessage($0, fallback: failure) }) {
      try await work()
      reload()
    }
  }
}
