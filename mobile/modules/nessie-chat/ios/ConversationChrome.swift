import NessieUI
import SwiftUI
import UIKit

private struct AgentPagesAllowed: EnvironmentKey {
  static let defaultValue = false
}

extension EnvironmentValues {
  var chatAgentPagesAllowed: Bool {
    get { self[AgentPagesAllowed.self] }
    set { self[AgentPagesAllowed.self] = newValue }
  }
}

struct ConversationTab: Identifiable, Equatable {
  let id: String
  let label: String
}

extension ConversationContext {
  var isOrganizationAdmin: Bool {
    me["user"]["roleIds"].items.contains { ["owner", "admin"].contains($0.text) }
  }

  /// Exchanges between agents are read in the agents' administration, so they follow that section's access.
  var readsExchanges: Bool { me["context"].permitsTeamSection("admin") }
}

/// The transcript stays mounted under native panels. Which sections there are is decided here, from the
/// channel, the current thread record and what this person may do.
struct ConversationChrome<Content: View>: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  @ObservedObject var controller: ConversationController
  let context: ConversationContext
  let path: String
  let action: ChatAction
  @ViewBuilder let content: () -> Content
  @State private var requested = "messages"

  @State private var availability: ChatValue = .null
  @State private var availabilityScope: [String] = []
  @State private var availabilityExpired = false

  private var reading: ChatAgentAvailability? {
    guard let agent = context.directAgent, context.channel["type"].text == "dm",
      !context.channel["isGroupDm"].yes else { return nil }
    let reading = ChatAgentAvailability(agent: agent, privateRoom: true)
    return reading.applies ? reading : nil
  }

  private var scope: [String] { [api.generation, context.channel.id, reading?.agent.id ?? ""] }
  private var value: ChatValue { availabilityScope == scope ? availability : .null }
  private var needsRecord: Bool {
    context.directAgent != nil && !context.thread.isEmpty
      && context.thread != context.channel["defaultThreadId"].text && direct == nil
  }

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

  private var tabs: [ConversationTab] {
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
      if direct != nil || managedTriggers || dashboard {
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

  private var selection: String {
    requested != "conversations" && ChatPath.validRoomTabs.contains(requested)
      && tabs.contains { $0.id == requested } ? requested : "messages"
  }

  private func select(_ id: String) {
    guard !needsRecord, controller.current(api, path), tabs.contains(where: { $0.id == id }) else { return }
    if id == "conversations" {
      if isThread { navigate("/channels/" + context.channel.id) }
      return
    }
    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    requested = id
  }

  private func emailPlace(_ agent: ChatValue) -> ConversationEmailSetupModel.Place {
    let agentConversation = context.channel["type"].text == "dm" && !context.channel["isGroupDm"].yes
    return ConversationEmailSetupModel.Place(
      agentID: agent.id, channelID: context.channel.id, threadID: context.thread,
      ownConversation: agentConversation,
      hereOffered: agentConversation && context.thread != context.channel["defaultThreadId"].text)
  }

  @ViewBuilder private var panel: some View {
    switch selection {
    case "tickets":
      if let direct, direct.offersTickets {
        ConversationTicketsPanel(
          api: api, agentID: direct.agent, projectID: direct.source["projectId"].text, channelID: direct.channel,
          threadID: direct.thread, revision: controller.revision, navigate: navigate)
          .id([api.owner, api.generation, direct.agent, direct.source["projectId"].text])
      }
    case "files":
      ChannelDetails(
        api: api, channel: context.channel, section: "files", navigate: navigate,
        agent: context.agent, fileThread: isThread ? context.thread : nil,
        startInThread: ChatPath.query(path, "files-view") == "thread", startCursor: ChatPath.fileCursor(path))
        .id(path)
    case "to-dos":
      if let agent = context.agent {
        AgentTodosPanel(api: api, agent: agent, privateHome: context.isPrivateHome) { target in
          // The tab changes in place. Give even this thread a separate visit for Back.
          navigate(target == path ? String(target.prefix { $0 != "?" }) : target)
        }
      }
    case "triggers":
      if dashboard, let agent = context.agent {
        DashboardTriggersPanel(
          api: api, dashboard: context.channel["dashboardId"].text, agent: agent, revision: controller.revision,
          navigate: navigate)
          .id([api.owner, api.generation, context.channel["dashboardId"].text])
      } else if !controller.recordResolved, isThread, context.directAgent != nil,
        context.thread != context.channel["defaultThreadId"].text {
        // Managers can enter before the record arrives. Wait for it to decide whether
        // this thread has a second, independent sources read before announcing an empty panel.
        NessieSpinner(L("Loading…"))
      } else if let agent = context.agent {
        let rights = access(agent)
        AgentTriggersPanel(
          api: api, agent: agent, thread: context.thread, rights: rights, revision: controller.revision,
          offersMove: direct?.offersMove == true, moving: controller.extras.moving,
          move: controller.moveUpdates, emailPlace: emailPlace(agent), navigate: navigate)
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
    if reading != nil, context.channel["dmUserId"].text == api.userID,
      value["inference"]["provider"].text == "executor/chatgpt" {
      ChatAgentPlanUsage(source: value["inference"], navigate: navigate)
    }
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
        .disabled(needsRecord)
      if !needsRecord { notices }
      ZStack(alignment: .top) {
        if needsRecord {
          if controller.recordResolved {
            NessieErrorState(L("Conversation unavailable")) { Task { await controller.load() } }
          } else {
            NessieSpinner(L("Loading…"))
          }
        } else {
          content()
            .opacity(selection == "messages" ? 1 : 0)
            .allowsHitTesting(selection == "messages")
            .accessibilityHidden(selection != "messages")
          if selection != "messages" { panel.background(palette.surface) }
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
      .environment(\.chatAgentPagesAllowed, context.readsExchanges)
      .environment(\.chatAgentStatus, reading.flatMap {
        ChatAgentStatus($0, value: availabilityExpired ? .null : value)
      })
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    .task(id: scope + [api.owner, String(needsRecord)]) {
      guard !needsRecord, let reading else { return }
      while !Task.isCancelled && api.isActive {
        let result = try? await api.get("/api/v1/agents/" + reading.agent.id + "/availability")
        guard !Task.isCancelled, api.isActive else { return }
        availabilityScope = scope
        availabilityExpired = false
        availability = result ?? .null
        do { try await Task.sleep(for: .seconds(30)) } catch { return }
      }
    }
    .task(id: scope + [value["validUntil"].text]) {
      // An old answer must stop showing green even when the next poll stalls.
      guard let until = chatDate(value["validUntil"].text), until > Date() else { return }
      do { try await Task.sleep(for: .seconds(until.timeIntervalSinceNow)) } catch { return }
      availabilityExpired = true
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
