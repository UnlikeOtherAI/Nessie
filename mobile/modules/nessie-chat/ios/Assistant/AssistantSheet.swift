import NessieUI
import SwiftUI

/// Help and the assistant of the screen in front, in one sheet: both where the screen has both, else the
/// one it has (docs/standards/help-and-navigation.md).
struct AssistantSheet: View {
  @ObservedObject var store: AssistantStore
  @EnvironmentObject private var palette: ChatPalette

  private var shown: AssistantView {
    if store.help == nil { return .chat }
    return store.hasChat ? store.view : .help
  }

  private var selection: Binding<AssistantView> {
    Binding(get: { shown }, set: { store.show($0) })
  }

  var body: some View {
    let title = assistantText(shown == .chat ? "siteAgent.pageAssistant" : "helpRail.title")
    return NessieSheetScaffold(title, scrolls: false, onClose: { store.close() }, content: {
      VStack(spacing: NessieSpace.s0) {
        if store.help != nil, store.hasChat {
          NessieTabStrip(selection: selection, tabs: [
            NessieTab(.help, assistantText("helpRail.title")), NessieTab(.chat, assistantText("siteAgent.chat"))
          ])
        }
        if shown == .chat {
          AssistantChat(store: store)
        } else if let help = store.help {
          ScrollView {
            PageHelpView(help: help)
              .frame(maxWidth: NessieSize.readableWidth)
              .frame(maxWidth: .infinity)
              .padding(.vertical, NessieSpace.s16)
          }
        }
      }
    })
    .nessieAppearance(palette)
    .presentationDragIndicator(.visible)
  }
}

/// The conversation with the assistant: the web's transcript and composer (`SiteAgentChat.tsx`).
private struct AssistantChat: View {
  @ObservedObject var store: AssistantStore
  @State private var following = true
  @State private var hasNew = false
  @State private var height: CGFloat = 0

  private static let space = "nessie.assistant.transcript"
  private static let end = "end"

  private var state: AssistantState { store.state }

  /// What makes the transcript longer.
  private struct Growth: Equatable {
    let message: Int?
    let busy, saving: Bool
    let candidate: String?
    let saved: AssistantState.Outcome?
  }

  private var growth: Growth {
    Growth(
      message: state.messages.last?.id, busy: state.busy, saving: state.saving, candidate: state.candidate,
      saved: state.saved)
  }

  var body: some View {
    ScrollViewReader { proxy in
      VStack(spacing: NessieSpace.s0) {
        ScrollView {
          transcript
            .background(GeometryReader { shape in
              let place = shape.frame(in: .named(Self.space))
              Color.clear.onChange(of: place) { old, new in
                // Growing is not scrolling: only the person's own movement decides whether they read the end.
                guard old.height == new.height else { return }
                following = new.maxY - height <= 48
                if following { hasNew = false }
              }
            })
        }
        .coordinateSpace(name: Self.space)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { next in
          height = next
          if following { proxy.scrollTo(Self.end, anchor: .bottom) }
        }
        .scrollDismissesKeyboard(.interactively)
        .task { proxy.scrollTo(Self.end, anchor: .bottom) }
        .onChange(of: growth) { _, _ in
          if following || state.messages.last?.role == .user && state.busy {
            latest(proxy)
          } else {
            hasNew = true
          }
        }
        if hasNew {
          NessieButton(assistantText("siteAgent.latestMessages"), icon: .arrowDown, size: .compact) { latest(proxy) }
            .padding(.vertical, NessieSpace.s4)
        }
        failure
        NessieComposer(
          text: Binding(get: { store.draft }, set: { store.draft = String($0.prefix(AssistantStore.longest)) }),
          placeholder: assistantText("siteAgent.placeholder"), canSend: state.busy ? false : nil,
          // It stands where Send stands while an answer is on its way, so the next question can be written.
          trailing: state.busy
            ? NessieBarAction(.stop, label: assistantText("siteAgent.stop")) { store.stop() } : nil,
          onSend: { store.send() })
          .nessiePageMargin()
          .padding(.vertical, NessieSpace.s8)
      }
    }
  }

  private func latest(_ proxy: ScrollViewProxy) {
    following = true
    hasNew = false
    withAnimation { proxy.scrollTo(Self.end, anchor: .bottom) }
  }

  private var transcript: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      if state.canTeach { NessieNotice(assistantText("siteAgent.teaching")).nessiePageMargin() }
      if state.messages.isEmpty { row(.assistant, assistantText("siteAgent.intro")) }
      ForEach(state.messages) { message in row(message.role, message.content) }
      if state.busy { NessieSpinner(assistantText("siteAgent.working")) }
      if state.canTeach, let candidate = state.candidate { procedure(candidate) }
      if let saved = state.saved {
        Text(assistantText(saved == .saved ? "siteAgent.saved" : "siteAgent.refused"))
          .nessieText(.body, .inkMuted).nessiePageMargin()
      }
      Color.clear.frame(height: NessieSize.borderWidth).id(Self.end)
    }
    .frame(maxWidth: NessieSize.readableWidth, alignment: .leading)
    .frame(maxWidth: .infinity)
    .padding(.vertical, NessieSpace.s12)
  }

  private func row(_ role: AssistantState.Role, _ text: String) -> some View {
    let author = assistantText(role == .user ? "siteAgent.you" : "siteAgent.agent")
    return NessieMessageRow(
      author: author, time: "",
      avatar: NessieAvatar(name: author, icon: role == .user ? nil : .bot, shape: role == .user ? .circle : .tile)
    ) {
      ChatMarkdown(text: text).textSelection(.enabled)
    }
  }

  private func procedure(_ candidate: String) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieDivider()
      Text(candidate).nessieText(.body, .inkMuted).textSelection(.enabled)
      NessieButton(
        assistantText(state.saving ? "siteAgent.reviewing" : "siteAgent.saveProcedure"), isLoading: state.saving
      ) { store.save() }
        .disabled(state.saving || state.busy || state.saved == .saved)
    }
    .nessiePageMargin()
  }

  @ViewBuilder private var failure: some View {
    if let failure = state.failure {
      Group {
        switch failure {
        case .credits:
          if let api = store.api {
            ChatCreditRecoveryNotice(api: api)
          } else {
            NessieNotice(assistantText("siteAgent.error"), tone: .danger)
          }
        case .access:
          NessieNotice(assistantText("siteAgent.failure.access"), tone: .danger) {
            NessieLink(assistantText("siteAgent.retry")) { store.retry() }
          }
        case .service: NessieNotice(assistantText("siteAgent.failure.service"), tone: .danger)
        case .connection: NessieNotice(assistantText("siteAgent.failure.connection"), tone: .danger)
        case .billing: NessieNotice(assistantText("siteAgent.failure.billing"), tone: .danger)
        }
      }
      .padding(.vertical, NessieSpace.s8)
      .nessiePageMargin()
    }
  }
}
