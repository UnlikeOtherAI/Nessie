import SwiftUI

/// The alerts and sheets the conversation's bar opens: rename, leave and archive questions, a
/// started call, a refusal, and the People, Reminders and Agent sheets.
struct ConversationPresentations: ViewModifier {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var controller: ConversationController
  let api: ChatAPI
  let identity: ChatPageIdentity
  /// The call this visit to the address already opened a ring for, so Back never rings twice.
  @State private var namedCall: String?

  private var promptShown: Binding<Bool> {
    Binding(
      get: { controller.prompt != nil },
      set: { if !$0 { controller.prompt = nil } })
  }

  private func title(_ prompt: ConversationPrompt) -> String {
    switch prompt {
    case .rename: return L("Rename this conversation")
    case .leave: return L("Leave channel?")
    case .archive: return L("Archive channel?")
    case .callRefused(let refusal): return refusal.title
    case .failure: return L("Something went wrong")
    }
  }

  private func message(_ prompt: ConversationPrompt) -> String {
    switch prompt {
    case .rename:
      return [controller.renameError, L("Use 80 characters or fewer.")].compactMap { $0 }.joined(separator: "\n")
    case .leave:
      return L("You will stop receiving messages from this channel. To rejoin a protected channel, request access.")
    case .archive: return L("This channel will be hidden from the channel list. You can unarchive it later.")
    case .callRefused(let refusal): return refusal.message
    case .failure(let text): return text
    }
  }

  @ViewBuilder private func actions(_ prompt: ConversationPrompt) -> some View {
    switch prompt {
    case .rename:
      TextField(L("Conversation name"), text: $controller.renameDraft)
      Button(L("Save")) { controller.saveRename() }.disabled(controller.renameTitle == nil)
      Button(L("Cancel"), role: .cancel) {}
    case .leave:
      Button(L("Leave channel"), role: .destructive) { controller.confirmLeave() }
      Button(L("Cancel"), role: .cancel) {}
    case .archive:
      Button(L("Archive")) { controller.confirmArchive() }
      Button(L("Cancel"), role: .cancel) {}
    case .callRefused(let refusal):
      if let running = refusal.running {
        Button(L("Join existing call")) { controller.openCall(running) }
      } else if let connection = refusal.connection {
        Button(connection.title) { controller.navigate(connection.path) }
      }
      Button(L("Close"), role: .cancel) {}
    case .failure:
      Button(L("Dismiss"), role: .cancel) {}
    }
  }

  @ViewBuilder private func sheetContent(_ sheet: ConversationSheet) -> some View {
    if let context = identity.conversationContext {
      switch sheet {
      case .people:
        ConversationPeopleSheet(api: api, context: context, navigate: { path in
          controller.afterSheet = path
          controller.sheet = nil
        }) { Task { await controller.load() } }
      case .call(let callID):
        ConversationCallerSheet(
          controller: controller, callID: callID, channel: context.channel.label,
          openSetting: context.canManageCallSettings ? { controller.navigate("/admin/teams") } : nil)
      case .reminders:
        ConversationRemindersSheet(api: api, thread: context.thread) { controller.setHasReminders($0) }
      case .agent:
        if let agent = context.agent {
          ConversationAgentSheet(api: api, agent: agent, canOpenPage: context.readsExchanges) { path in
            controller.afterSheet = path
            controller.sheet = nil
          }
        }
      }
    }
  }

  /// A push tap named a call to answer in this room (`?incomingCall=`). The ring opens once per visit
  /// to the address, and only if the call still rings for this person.
  @MainActor private func answerNamedCall() {
    let parts = identity.parts
    guard parts.count >= 2, let callID = ChatPath.incomingCall(identity.path), namedCall != callID else { return }
    namedCall = callID
    CallRingCenter.shared.present(callID: callID, channelID: parts[1])
  }

  func body(content: Content) -> some View {
    content
      .task(id: identity.path) { answerNamedCall() }
      .onReceive(NotificationCenter.default.publisher(for: .chatCallChanged)) { _ in
        Task { await controller.refreshCall() }
      }
      .alert(
        controller.prompt.map(title) ?? "", isPresented: promptShown, presenting: controller.prompt
      ) { prompt in
        actions(prompt)
      } message: { prompt in
        Text(message(prompt))
      }
      .sheet(
        item: $controller.sheet,
        onDismiss: {
          // Finish UIKit's sheet dismissal before the screen it leads to replaces this one.
          if let path = controller.afterSheet {
            controller.afterSheet = nil
            controller.navigate(path)
          }
        }
      ) { sheet in
        sheetContent(sheet)
          .environment(\.colorScheme, palette.contentScheme)
      }
  }
}
