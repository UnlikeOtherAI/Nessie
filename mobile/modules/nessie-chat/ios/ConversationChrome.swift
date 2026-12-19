import NessieUI
import SwiftUI
import UIKit

struct ConversationTab: Identifiable, Equatable {
  let id: String
  let label: String
}

extension ConversationContext {
  var isOrganizationAdmin: Bool {
    me["user"]["roleIds"].items.contains { ["owner", "admin"].contains($0.text) }
  }
}

/// The transcript stays mounted under native panels. Only a hosted destination is handed to the
/// presenter, and only after checking both the published choices and the current thread record.
struct ConversationChrome<Content: View>: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  @ObservedObject var controller: ConversationController
  let context: ConversationContext
  let path: String
  let homeOwned: Bool
  let action: ChatAction
  @ViewBuilder let content: () -> Content
  @State private var requested = "messages"

  private var direct: DirectConversation? { context.direct(controller.extras) }
  private var dashboard: Bool { !context.channel["dashboardId"].text.isEmpty }
  private var isThread: Bool { ChatPath.parts(path).count == 4 }

  private func navigate(_ target: String) { action("navigate", target) }

  private func access(_ agent: ChatValue) -> ConversationTriggerAccess {
    ConversationTriggerAccess(
      agent: agent, admin: context.isOrganizationAdmin, own: direct != nil, dashboard: dashboard,
      session: context.me)
  }

  private var managedTriggers: Bool {
    guard let agent = context.agent else { return false }
    let holds = !agent["systemManaged"].yes || agent["agentKind"].text == "personal_assistant"
    return !dashboard && context.isOrganizationAdmin && holds
  }

  private var nativeTabs: [ConversationTab] {
    var items: [ConversationTab] = []
    if context.directAgent != nil && isThread {
      items.append(ConversationTab(id: "conversations", label: L("Conversations")))
    }
    items.append(ConversationTab(id: "messages", label: L("Messages")))
    if direct?.offersTickets == true {
      items.append(ConversationTab(id: "tickets", label: L("Tickets")))
    }
    items.append(ConversationTab(id: "files", label: L("Files")))
    if let agent = context.agent {
      if !dashboard && agent["todosEnabled"].yes {
        items.append(ConversationTab(id: "to-dos", label: L("To-dos")))
      }
      if direct != nil || managedTriggers {
        items.append(ConversationTab(id: "triggers", label: L("Triggers")))
      }
    }
    if !context.isDirect && !context.isAssistant {
      items.append(ConversationTab(id: "automations", label: L("Automations")))
    }
    if context.agent == nil && !context.isAssistant
      && (!context.isDirect || !context.boundAgents.isEmpty
        || !context.channel["personalAssistantPresences"].items.isEmpty)
    {
      items.append(ConversationTab(id: "agents", label: L("Agents")))
    }
    return items
  }

  private var tabs: [ConversationTab] {
    if homeOwned { return nativeTabs }
    guard let choices = api.sections?.conversationChoices(at: path) else {
      // Preserve the legacy native sections while the publisher loads. Only a current
      // published model can add the reader's Triggers tab or hand Tickets to the page.
      return nativeTabs.filter { $0.id != "tickets" && ($0.id != "triggers" || managedTriggers) }
    }
    let allowed = Set(nativeTabs.map(\.id))
    return choices.compactMap { choice in
      guard allowed.contains(choice.id) else { return nil }
      return ConversationTab(id: choice.id, label: choice.label)
    }
  }

  private var selection: String {
    requested != "conversations" && ChatPath.validTabs.contains(requested)
      && tabs.contains { $0.id == requested } ? requested : "messages"
  }

  private func hosted(_ section: String) {
    guard controller.visible, controller.active, controller.current(api, path),
      let current = controller.identity().conversationContext, let direct = current.direct(controller.extras),
      let target = direct.present(section, from: path, homeOwned: homeOwned, panel: api.sections) else { return }
    if section == "triggers" {
      guard let agent = current.directAgent,
        ConversationTriggerAccess(agent: agent, admin: current.isOrganizationAdmin, own: true,
          dashboard: !current.channel["dashboardId"].text.isEmpty, session: current.me).emailSetup else { return }
    }
    switch target {
    case .web(let address): action("present-web", address)
    case .channelSection(let id): action("channel-section", id)
    }
  }

  private func select(_ id: String) {
    guard controller.current(api, path), tabs.contains(where: { $0.id == id }) else { return }
    if id == "conversations" {
      if isThread { navigate("/channels/" + context.channel.id) }
      return
    }
    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    if id == "tickets" {
      hosted(id)
    } else {
      requested = id
    }
  }

  @ViewBuilder private var panel: some View {
    switch selection {
    case "files":
      ChannelDetails(api: api, channel: context.channel, section: "files", navigate: navigate)
    case "to-dos":
      if let agent = context.agent {
        AgentTodosPanel(api: api, agent: agent, privateHome: context.isPrivateHome, navigate: navigate)
      }
    case "triggers":
      if !controller.recordResolved, isThread, context.directAgent != nil,
        context.thread != context.channel["defaultThreadId"].text {
        // Managers can enter before the record arrives. Wait for it to decide whether
        // this thread has a second, independent sources read before announcing an empty panel.
        NessieSpinner(L("Loading…"))
      } else if let agent = context.agent {
        let rights = access(agent)
        AgentTriggersPanel(
          api: api, agent: agent, thread: context.thread, rights: rights, revision: controller.revision,
          offersMove: direct?.offersMove == true, moving: controller.extras.moving,
          move: controller.moveUpdates, emailSetup: { hosted("triggers") }, navigate: navigate)
          .id(rights)
          .id([api.owner, api.generation, agent.id, context.thread])
      }
    case "automations":
      ConversationAutomationsPanel(
        api: api, channelID: context.channel.id, canPause: context.isOrganizationAdmin, navigate: navigate)
    case "agents":
      ConversationAgentsPanel(api: api, context: context, navigate: navigate)
    default:
      EmptyView()
    }
  }

  @ViewBuilder private var notices: some View {
    if let press = controller.move {
      switch press.status {
      case .pending:
        NessieNotice(L("Moving updates…"), onDismiss: controller.dismissMove)
      case .failed(let message):
        NessieNotice(message, tone: .danger, onDismiss: controller.dismissMove) {
          NessieLink(L("Try again"), action: controller.moveUpdates)
        }
      case .refused(let message):
        NessieNotice(message, tone: .danger, onDismiss: controller.dismissMove)
      case .moved:
        EmptyView()
      }
    }
    if let kept = controller.kept, let direct {
      ScrollView {
        NessieNotice(
          kept.description, title: L("Some updates did not move."), tone: .warning,
          onDismiss: { controller.kept = nil }
        ) {
          NessieLink(L("Open the old conversation")) {
            navigate("/channels/" + direct.channel + "/threads/" + kept.from)
          }
        }
      }
      .scrollBounceBehavior(.basedOnSize)
      .containerRelativeFrame(.vertical, count: 3, span: 1, spacing: NessieSpace.s0)
    }
  }

  var body: some View {
    VStack(spacing: NessieSpace.s0) {
      NessieTabStrip(
        selection: Binding(get: { selection }, set: select),
        tabs: tabs.map { NessieTab($0.id, $0.label) })
      notices
      ZStack {
        content()
          .opacity(selection == "messages" ? 1 : 0)
          .allowsHitTesting(selection == "messages")
          .accessibilityHidden(selection != "messages")
        if selection != "messages" { panel.background(palette.surface) }
      }
    }
    .onChange(of: path, initial: true) { _, next in
      requested = ChatPath.tab(next) ?? "messages"
    }
    .onChange(of: tabs) { old, next in
      if requested == "triggers" && !controller.recordResolved && context.directAgent != nil { return }
      if old.contains(where: { $0.id == requested }), !next.contains(where: { $0.id == requested }) {
        requested = "messages"
      }
    }
    .onChange(of: requested == "conversations" && tabs.contains { $0.id == "conversations" }) { _, open in
      if open { select("conversations") }
    }
  }
}
