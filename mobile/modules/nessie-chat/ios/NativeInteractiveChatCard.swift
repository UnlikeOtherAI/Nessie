import SwiftUI

/// Routes validated message components to their viewer-scoped decisions and service connections.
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
  let runChanged: () -> Void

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
      NativeRunActionCard(api: api, message: message, kind: .continueRun, openInWeb: openInWeb, changed: runChanged)
    case "RestartRun":
      NativeRunActionCard(api: api, message: message, kind: .restartRun, openInWeb: openInWeb, changed: runChanged)
    case "Permissions":
      NativeScopeRequestCard(message: message, navigate: navigate)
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
