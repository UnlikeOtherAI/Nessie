import SwiftUI
import UIKit

struct ConversationTab: Identifiable, Equatable {
  let id: String
  let label: String
}

extension ConversationContext {
  /// The web's workflow gate: an organisation owner or admin may pause and resume.
  var isOrganizationAdmin: Bool {
    me["user"]["roleIds"].items.contains { ["owner", "admin"].contains($0.text) }
  }
}

/// The conversation's sections, drawn where the web draws its tab strip: visible, above the
/// messages. Which sections a conversation offers is the page's decision (`channel-tabs`), read
/// from the choices it publishes, so a phone never offers one the web would not.
struct ConversationTabStrip: View {
  @EnvironmentObject private var palette: ChatPalette
  let tabs: [ConversationTab]
  let selection: String
  let select: (String) -> Void

  private func symbol(_ id: String) -> String {
    switch id {
    case "conversations": return "bubble.left.and.bubble.right"
    case "files": return "paperclip"
    case "to-dos": return "checklist"
    case "triggers": return "clock"
    case "automations": return "bolt"
    case "agents": return "person.crop.circle"
    default: return "bubble.left"
    }
  }

  var body: some View {
    VStack(spacing: 0) {
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: 8) {
          ForEach(tabs) { tab in
            let selected = tab.id == selection
            Button { select(tab.id) } label: {
              Label(tab.label, systemImage: symbol(tab.id))
                .font(.subheadline.weight(selected ? .semibold : .regular))
                .padding(.horizontal, 12).padding(.vertical, 6)
                .background(selected ? palette.selection : Color.clear, in: Capsule())
                .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .foregroundStyle(selected ? palette.text : palette.textMuted)
            .accessibilityAddTraits(selected ? .isSelected : [])
            .accessibilityIdentifier("nessie.native.chat.tab." + tab.id)
          }
        }.padding(.horizontal, 12).padding(.vertical, 6)
      }
      Divider().overlay(palette.divider)
    }.background(palette.controlSurface)
  }
}

/// Wraps a conversation (or an agent's home) with its section strip and the panels the strip
/// opens, in place: choosing To-dos shows the agent's to-dos under the strip, and Messages
/// brings the conversation back as it was, scroll and draft included.
struct ConversationChrome<Content: View>: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  let context: ConversationContext
  let navigate: (String) -> Void
  let content: Content
  @State private var tab = "messages"

  init(
    api: ChatAPI, context: ConversationContext, navigate: @escaping (String) -> Void,
    @ViewBuilder content: () -> Content
  ) {
    self.api = api
    self.context = context
    self.navigate = navigate
    self.content = content()
  }

  /// Where the shell published no sections, the two every conversation has.
  private var tabs: [ConversationTab] {
    if let choices = api.sections, !choices.controls.isEmpty {
      return choices.controls.map { ConversationTab(id: $0.id, label: $0.label) }
    }
    return [ConversationTab(id: "messages", label: L("Messages")), ConversationTab(id: "files", label: L("Files"))]
  }

  private func select(_ id: String) {
    if id == "conversations" {
      navigate("/channels/" + context.channel.id)
      return
    }
    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    tab = id
  }

  @ViewBuilder private var panel: some View {
    switch tab {
    case "files":
      ChannelDetails(api: api, channel: context.channel, section: "files", navigate: navigate)
    case "to-dos":
      if let agent = context.agent {
        AgentTodosPanel(api: api, agent: agent, privateHome: context.isPrivateHome, navigate: navigate)
      }
    case "triggers":
      if let agent = context.agent {
        AgentTriggersPanel(api: api, agent: agent, thread: context.thread, navigate: navigate)
      }
    case "automations":
      ConversationAutomationsPanel(
        api: api, channelID: context.channel.id, canPause: context.isOrganizationAdmin, navigate: navigate)
    case "agents":
      ConversationAgentsPanel(context: context, navigate: navigate)
    default:
      EmptyView()
    }
  }

  var body: some View {
    VStack(spacing: 0) {
      ConversationTabStrip(tabs: tabs, selection: tab, select: select)
      ZStack {
        content
          .opacity(tab == "messages" ? 1 : 0)
          .allowsHitTesting(tab == "messages")
          .accessibilityHidden(tab != "messages")
        if tab != "messages" { panel.background(palette.surface) }
      }
    }
  }
}
