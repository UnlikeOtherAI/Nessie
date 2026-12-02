import SwiftUI

/// The interactive components of a chat message surface, answered natively on iPhone.
///
/// `ChatCards` draws the surface in order and calls this view for every catalogue component named in
/// `handles`; every other component goes to the web presenter. Each flow is the same contract the web and Android cards use: the message carries only a
/// pointer, the viewer-scoped API says what this person may press, a press is claimed once by the server,
/// and nothing a person types as a secret is kept after it is sent. What a card cannot do natively (a
/// provider's sign-in, the customer and outreach forms, DeepWater's brief) continues in the conversation's
/// web presenter through `openInWeb`, or in the system browser.
struct NativeInteractiveChatCard: View {
  /// Catalogue component names this view draws. Names without a native flow open the web presenter.
  static let handles: Set<String> = [
    "AgentCard", "Approval", "AppSetup", "ContinueRun", "RestartRun", "Permissions",
    "Research", "ResearchNotice", "WorkflowRun", "Outcome", "ConnectComms", "ConnectEmail"
  ]

  let api: ChatAPI
  let channel: ChatValue
  let message: ChatValue
  let component: String
  let navigate: (String) -> Void
  let openInWeb: (() -> Void)?

  private var agentCardID: String? {
    let pointer = message["metadata"]["agentCard"]
    guard pointer["schemaVersion"] == .number(1), UUID(uuidString: pointer["cardId"].text) != nil else { return nil }
    return pointer["cardId"].text
  }

  var body: some View {
    switch component {
    case "AgentCard":
      if let id = agentCardID {
        NativeAgentCard(api: api, id: id, message: message, navigate: navigate, openInWeb: openInWeb)
      } else {
        VStack(alignment: .leading, spacing: 8) {
          if !message["content"].text.isEmpty { ChatMarkdown(text: message["content"].text) }
          NativeCardHandoff(openInWeb: openInWeb)
        }
      }
    case "Approval":
      NativeApprovalCard(api: api, message: message, navigate: navigate, openInWeb: openInWeb)
    case "AppSetup":
      NativeAppSetupCard(api: api, message: message, navigate: navigate, openInWeb: openInWeb)
    case "ContinueRun":
      NativeRunActionCard(api: api, message: message, kind: .continueRun, openInWeb: openInWeb)
    case "RestartRun":
      NativeRunActionCard(api: api, message: message, kind: .restartRun, openInWeb: openInWeb)
    case "Permissions":
      NativeScopeRequestCard(message: message, navigate: navigate)
    // `Research` is the actions beside the research card that shows where the run stands.
    case "Research":
      NativeResearchActions(api: api, message: message, notice: false, navigate: navigate, openInWeb: openInWeb)
    case "ResearchNotice":
      NativeResearchActions(api: api, message: message, notice: true, navigate: navigate, openInWeb: openInWeb)
    case "WorkflowRun":
      NativeWorkflowRunCard(api: api, message: message, navigate: navigate)
    case "Outcome":
      NativeOutcomeCard(api: api, message: message, navigate: navigate, openInWeb: openInWeb)
    case "ConnectComms":
      NativeConnectCommsCard(api: api, message: message, navigate: navigate)
    case "ConnectEmail":
      NativeConnectEmailCard(api: api, message: message, navigate: navigate)
    default:
      NativeCardHandoff(openInWeb: openInWeb)
    }
  }
}
