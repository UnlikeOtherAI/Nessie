import NessieUI
import SwiftUI

/// The conversation that fills in an agent's form while a person describes what they want.
@MainActor final class AdminAgentAssistant: ObservableObject {
  struct Message: Hashable {
    let mine: Bool
    var words: String
  }

  /// What the assistant is told about the page it helps with.
  struct Context {
    let title: String
    let detail: String
    let actions: [String]

    var wire: [String: Any] { ["title": title, "description": detail, "actions": actions] }

    static func about(_ section: AdminAgentSection) -> Context {
      Context(
        title: adminText("agentPage.assistant.tabTitle", ["tab": section.title]), detail: section.context,
        actions: [
          adminText("agentPage.assistant.actions.settings"), adminText("agentPage.assistant.actions.instructions"),
          adminText("agentPage.assistant.actions.access"),
        ])
    }

    static var newAgent: Context {
      Context(
        title: adminText("agentPage.assistant.newTitle"), detail: adminText("agentPage.assistant.newDescription"),
        actions: [
          adminText("agentPage.assistant.actions.createSettings"),
          adminText("agentPage.assistant.actions.createInstructions"),
          adminText("agentPage.assistant.actions.createAccess"),
        ])
    }
  }

  /// Conversations nobody finished, kept while people look at something else.
  private static var kept: [String: [Message]] = [:]

  @Published private(set) var messages: [Message] { didSet { Self.kept[key] = messages } }
  @Published var input = ""
  @Published private(set) var streaming = false
  @Published private(set) var thinking = false
  @Published private(set) var status = ""
  @Published private(set) var failed = false
  @Published private(set) var outOfCredits = false
  private let key: String
  private let form: AdminAgentForm
  private var stream: Task<Void, Never>?

  init(form: AdminAgentForm) {
    self.form = form
    key = form.agent?.id ?? "new " + form.session.viewer.teamID
    messages = Self.kept[key] ?? []
  }

  func send(_ context: Context, reveal: @escaping (String) -> Void = { _ in }) {
    let words = input.agentTrimmed
    guard !words.isEmpty, !streaming, form.session.active else { return }
    // The first words about a new agent set all of it up at once.
    let first = form.agent == nil && messages.isEmpty
    input = ""
    failed = false
    outOfCredits = false
    messages.append(Message(mine: true, words: words))
    streaming = true
    thinking = true
    let body = body(context, first: first)
    stream = Task { @MainActor in
      do {
        let bytes = try await form.session.api.postEventStream("/api/v1/agents/designer/chat", body)
        try await read(bytes, reveal)
      } catch is CancellationError {
        // Somebody pressed Stop.
      } catch {
        if !Task.isCancelled { refuse((error as? ChatFailure)?.code ?? "") }
      }
      if !Task.isCancelled { settle() }
    }
  }

  func stop() {
    stream?.cancel()
    settle()
  }

  func clear() {
    stop()
    messages = []
    failed = false
    outOfCredits = false
  }

  private func settle() {
    streaming = false
    thinking = false
    status = ""
    messages.removeAll { $0.words.agentTrimmed.isEmpty }
  }

  private func refuse(_ code: String) {
    failed = true
    outOfCredits = code == "CREDITS_EXHAUSTED"
    thinking = false
    status = ""
  }

  private func body(_ context: Context, first: Bool) -> [String: Any] {
    let levels = form.levels.map(\.option)
    let models = first && !levels.isEmpty ? levels : form.rows.filter { !$0.disabled }
    var body: [String: Any] = [
      "messages": messages.map(wire), "formState": formState, "availableModels": models.map(\.wire),
      "pageContext": context.wire,
    ]
    if first { body["quickSetup"] = true }
    return body
  }

  private func wire(_ message: Message) -> [String: Any] {
    ["role": message.mine ? "user" : "assistant", "content": message.words]
  }

  private var formState: [String: Any] {
    let draft = form.draft
    return [
      "name": draft.name, "role": draft.role, "systemPrompt": draft.instructions, "provider": draft.model.provider,
      "model": draft.model.model, "tools": draft.tools.merging(form.proposedTools) { $1 },
    ]
  }

  private func read(_ bytes: URLSession.AsyncBytes, _ reveal: (String) -> Void) async throws {
    var event = ""
    for try await line in bytes.lines {
      try Task.checkCancellation()
      guard form.session.active else { throw CancellationError() }
      if line.hasPrefix("event:") {
        event = String(line.dropFirst(6)).trimmingCharacters(in: .whitespaces)
        continue
      }
      guard line.hasPrefix("data:"),
        let data = try? JSONDecoder().decode(ChatValue.self, from: Data(line.dropFirst(5).utf8))
      else { continue }
      take(event, data, reveal)
      event = ""
    }
  }

  private func take(_ event: String, _ data: ChatValue, _ reveal: (String) -> Void) {
    switch event {
    case "text.delta":
      if messages.last?.mine != false { messages.append(Message(mine: false, words: "")) }
      messages[messages.count - 1].words += data["content"].text
      thinking = false
      status = ""
    case "reasoning.delta": thinking = true
    case "status":
      status = data["message"].text
      thinking = true
    case "error": refuse(data["code"].text)
    case "tool_call.start": reveal(data["name"].text)
    case "tool_call.done": form.take(data["name"].text, data["args"])
    default: break
    }
  }

  /// Carries the draft and what was said into the person's own conversation with the assistant.
  func continueInChat() async throws {
    let all = messages.filter { !$0.words.agentTrimmed.isEmpty }
    let kept = all.count > 20 ? all.prefix(1) + all.suffix(19) : all[...]
    var body: [String: Any] = [
      "formState": formState,
      "messages": kept.map { wire(Message(mine: $0.mine, words: String($0.words.prefix(8000)))) },
    ]
    if let agent = form.agent { body["editingAgentId"] = agent.id }
    let answer = try await form.session.post("/api/v1/agents/designer/continue-in-chat", body)
    form.session.open("/channels/" + AdminAgentPath.part(answer["channelId"].text))
  }
}

/// The assistant's conversation, for a sheet over an agent's page or the first half of making one.
struct AdminAgentAssistantChat: View {
  let session: AdminSession
  @ObservedObject var assistant: AdminAgentAssistant
  let context: AdminAgentAssistant.Context
  /// Making an agent, where the assistant speaks first about that.
  var guided = false
  var configure: (() -> Void)?
  var reveal: (String) -> Void = { _ in }
  @StateObject private var actions = AdminAgentActions()

  private var name: String { adminText("agents.designer.chat.name") }

  private var intro: String {
    if guided {
      return [adminText("agents.designer.chat.guidedIntro"), adminText("agents.designer.chat.guidedDetails")]
        .joined(separator: "\n\n")
    }
    let page = adminText("agents.designer.chat.pageIntro", ["title": context.title, "description": context.detail])
    let help = context.actions.isEmpty
      ? adminText("agents.designer.chat.pageExplain")
      : adminText("agents.designer.chat.pageAction", ["action": AdminAgentWords.list(context.actions)])
    return page + "\n\n" + help
  }

  var body: some View {
    row(name, intro, mine: false)
    ForEach(Array(assistant.messages.enumerated()), id: \.offset) { _, message in
      if !message.words.isEmpty {
        row(message.mine ? person : name, message.words, mine: message.mine)
      }
    }
    if assistant.thinking {
      NessieSpinner(assistant.status.isEmpty ? adminText("common.loading") : assistant.status)
    }
    if assistant.outOfCredits { AdminAgentCredits(session: session) }
    if assistant.failed {
      if !assistant.outOfCredits { AdminAgentNote(adminText("agents.designer.chatFailed"), tone: .danger) }
      if let configure { AdminAgentButton(adminText("agents.designer.configureManually"), action: configure) }
    }
    AdminAgentProblem(actions: actions)
    NessieComposer(
      text: $assistant.input, placeholder: adminText("agents.designer.chat.placeholder"),
      isBusy: assistant.streaming
    ) { assistant.send(context, reveal: reveal) }
    .nessiePageMargin()
    if assistant.streaming {
      AdminAgentButton(adminText("agents.designer.chat.stop"), icon: .stop) { assistant.stop() }
    } else if !guided {
      let opening = actions.busy != nil
      AdminAgentButton(
        opening ? adminText("agents.designer.chat.opening") : adminText("agents.designer.chat.continue"),
        icon: .message, busy: opening
      ) {
        actions.run("continue", session, fallback: adminText("agentPage.assistant.continueFailedBody")) {
          try await assistant.continueInChat()
        }
      }
    }
  }

  private var person: String {
    session.viewer.displayName.isEmpty ? adminText("common.unknownUser") : session.viewer.displayName
  }

  private func row(_ author: String, _ words: String, mine: Bool) -> some View {
    NessieMessageRow(
      author: author, time: "", avatar: NessieAvatar(name: author, icon: mine ? nil : .sparkles, size: .sm)
    ) { AdminAgentRichText(words: words) }
  }
}

/// Who can put money in when the team has run out of it.
struct AdminAgentCredits: View {
  let session: AdminSession

  var body: some View {
    AdminAgentNote(adminText("billing.recovery.creditsExhausted"), tone: .warning)
    AdminAgentLoad(
      session: session, path: "/api/v1/billing-platform/billing/capability", poll: 30,
      failure: adminText("billing.recovery.unavailable")
    ) { answer in
      if answer["data"]["canManageBilling"].yes {
        AdminAgentButton(adminText("billing.recovery.manage"), icon: .credits) { session.open("/admin/billing") }
      } else {
        AdminAgentLine(adminText("billing.recovery.member"))
      }
    }
  }
}
