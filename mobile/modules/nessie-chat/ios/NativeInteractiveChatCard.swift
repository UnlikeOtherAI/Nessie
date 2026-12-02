import SwiftUI

/// The integration hook for cards that change something: agent cards and their follow-ups, approvals,
/// app setup, run continue/restart, provider permissions, connection prompts, outcome jobs, research
/// notice actions and workflow retries. `ChatCards` calls this view once per catalogue component, in
/// the message's own order, for every component named in `handles`; display-only components never
/// reach it. A component that is not in `handles` is handed to the web conversation by `ChatCards`.
///
/// Whoever implements a flow adds its component name to `handles` and draws it in `body`. Drawing a
/// card here also stops `ChatCards` from showing the message's own text for components that replace
/// it (`ChatCardCatalogue.replacing`), so a card must show its own words when it cannot load.
struct NativeInteractiveChatCard: View {
  /// The catalogue components this view draws natively today.
  static let handles: Set<String> = ["AgentCard"]

  let api: ChatAPI
  /// The channel record the message is in.
  let channel: ChatValue
  /// The message record, including `metadata` and the projected `chatSurface`.
  let message: ChatValue
  /// The catalogue component to draw, such as `AgentCard` or `Approval`.
  let component: String
  /// Opens an in-app path such as `/channels/<id>/threads/<id>`.
  let navigate: (String) -> Void
  /// Hands the exact message to the web presenter. Nil when the message ids are not valid.
  let openInWeb: (() -> Void)?

  var body: some View {
    switch component {
    case "AgentCard":
      AgentCard(
        api: api, id: message["metadata"]["agentCard"]["cardId"].text, navigate: navigate,
        openInWeb: openInWeb)
    default: EmptyView()
    }
  }
}
