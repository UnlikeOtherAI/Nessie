import SwiftUI

/// The alerts and sheets the conversation's bar opens: rename, leave and archive questions, a
/// started call, a refusal, and the People, Reminders and Agent sheets.
struct ConversationPresentations: ViewModifier {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var controller: ConversationController
  let api: ChatAPI
  let identity: ChatPageIdentity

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
    case .callStarted: return L("Call started")
    case .failure: return L("Something went wrong")
    }
  }

  private func message(_ prompt: ConversationPrompt) -> String {
    switch prompt {
    case .rename: return ""
    case .leave:
      return L("You will stop receiving messages from this channel. A private channel needs an invitation to join again.")
    case .archive: return L("This channel will be hidden from the channel list. You can unarchive it later.")
    case .callStarted: return L("Your call is ready.")
    case .failure(let text): return text
    }
  }

  @ViewBuilder private func actions(_ prompt: ConversationPrompt) -> some View {
    switch prompt {
    case .rename:
      TextField(L("Conversation name"), text: $controller.renameDraft)
      Button(L("Save")) { controller.saveRename() }
      Button(L("Cancel"), role: .cancel) {}
    case .leave:
      Button(L("Leave channel"), role: .destructive) { controller.confirmLeave() }
      Button(L("Cancel"), role: .cancel) {}
    case .archive:
      Button(L("Archive")) { controller.confirmArchive() }
      Button(L("Cancel"), role: .cancel) {}
    case .callStarted(let url):
      Button(L("Join call")) { controller.openCall(url) }
      Button(L("Cancel"), role: .cancel) {}
    case .failure:
      Button(L("Dismiss"), role: .cancel) {}
    }
  }

  @ViewBuilder private func sheetContent(_ sheet: ConversationSheet) -> some View {
    if let context = identity.conversationContext {
      switch sheet {
      case .people:
        ConversationPeopleSheet(api: api, context: context) { Task { await controller.load() } }
      case .reminders:
        ConversationRemindersSheet(api: api, thread: context.thread) { controller.setHasReminders($0) }
      case .agent:
        if let agent = context.agent {
          ConversationAgentSheet(api: api, agent: agent) { path in
            controller.afterSheet = path
            controller.sheet = nil
          }
        }
      }
    }
  }

  func body(content: Content) -> some View {
    content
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
