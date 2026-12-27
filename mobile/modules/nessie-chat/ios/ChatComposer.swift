import NessieUI
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

enum ChatComposerSheet: String, Identifiable {
  case actions, emoji, research, computer, browser, secret, audience
  var id: String { rawValue }
}

/// Where a conversation's message box stands: the box itself, or the reason there is none.
@MainActor struct ChatComposerSlot: View {
  let api: ChatAPI
  let channel: ChatValue
  let thread: String
  let root: String?
  let parent: ChatValue?
  let agents: [ChatValue]
  let mentions: ChatMentions
  let navigate: (String) -> Void
  let refresh: (ChatSendAttempt?) async throws -> Void
  let gate: ChatTicketWorkGate?
  /// What typing here does while an agent works for this person, in place of the usual words.
  var steeringPlaceholder: String? = nil

  var body: some View {
    Group {
      if let refusal = ChatPostRefusal.reason(channel: channel, root: root, parent: parent) {
        ChatPostRefusalNotice(refusal: refusal)
      } else if let gate, !gate.viewerCanPost {
        ChatTicketWorkNotice(gate: gate, navigate: navigate)
      } else if root == nil || parent != nil {
        VStack(spacing: 0) {
          if let gate, gate.notice != nil { ChatTicketWorkNotice(gate: gate, navigate: navigate) }
          ChatComposerView(
            api: api, channel: channel, thread: thread, root: root, agents: agents, mentions: mentions,
            navigate: navigate, refresh: refresh, steeringPlaceholder: steeringPlaceholder)
        }
      }
    }
  }
}

/// What a screen that embeds a conversation calls it, in place of the words for a channel.
struct ChatSurfaceCopy {
  /// The empty message box of the conversation itself; a reply thread keeps its own words.
  var placeholder: String?
  /// What stands where no message has been written yet.
  var emptyConversation: AnyView?
  /// Set where a card shows only the end of a reply thread.
  var excerpt: ChatThreadExcerpt?
  /// Set where an agent's panel shows only its part of the conversation, live and without a composer.
  var agentFeed: ChatAgentFeed?
}

private struct ChatSurfaceCopyKey: EnvironmentKey {
  static var defaultValue: ChatSurfaceCopy { ChatSurfaceCopy() }
}

private struct ChatMessageSentKey: EnvironmentKey {
  static let defaultValue: (String) -> Void = { _ in }
}

extension EnvironmentValues {
  var chatSurfaceCopy: ChatSurfaceCopy {
    get { self[ChatSurfaceCopyKey.self] }
    set { self[ChatSurfaceCopyKey.self] = newValue }
  }
  /// Told `<thread>/<message>` of a message written here, so an agent asked to open a page finds this screen.
  var chatMessageSent: (String) -> Void {
    get { self[ChatMessageSentKey.self] }
    set { self[ChatMessageSentKey.self] = newValue }
  }
}

/// Resolve the room and its posting rights together, before the first message read.
@MainActor struct ChatThreadAccess<Preview: View, Content: View>: View {
  @ObservedObject var api: ChatAPI
  let channel: ChatValue
  let thread: String
  @ViewBuilder let preview: () -> Preview
  @ViewBuilder let content: (ChatTicketWorkGate?) -> Content
  @Environment(\.scenePhase) private var scenePhase
  @State private var gate: ChatTicketWorkGate?

  // Renew the transport on Back without tearing down a verified view of the same room.
  private var scope: [String] { [api.generation, api.cacheScope, channel.id, thread] }
  @State private var checked: [String] = []
  @State private var failed = false
  @State private var denied = false
  @State private var retry = UUID()

  private var route: String { "/api/v1/tasks/threads/" + thread + "/ticket-work?channelId=" + channel.id }

  private var mayBeWorkThread: Bool { !thread.isEmpty && thread != channel["defaultThreadId"].text }

  var body: some View {
    Group {
      if !mayBeWorkThread {
        content(nil)
      } else if checked != scope {
        // Only an explicitly verified ordinary thread can preview the same session's messages.
        // No composer, stream, acknowledgement or ticket actions before the live check.
        if api.sessionValue(route) == .null {
          preview().disabled(true).allowsHitTesting(false)
        } else {
          NessieSpinner(L("Loading…"))
        }
      } else if denied {
        NessieNotice(L("Conversation unavailable"))
      } else if failed {
        NessieErrorState(L("Conversation unavailable"), layout: .inline) { checked = []; retry = UUID() }
      } else {
        content(gate)
      }
    }
    .task(id: scope + [api.owner, retry.uuidString, scenePhase == .active ? "active" : "inactive"]) {
      await readGate()
    }
  }

  /// A visible room can include work whose board the reader cannot edit.
  @MainActor private func readGate() async {
    guard mayBeWorkThread else {
      checked = scope
      denied = false
      failed = false
      gate = nil
      return
    }
    guard scenePhase == .active else { return }
    do {
      let value = try await api.get(route)
      guard !Task.isCancelled, api.isActive else { return }
      gate = ChatTicketWorkGate(value)
      checked = scope
      denied = false
      failed = value != .null && gate == nil
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      checked = scope
      gate = nil
      let status = (error as? ChatFailure)?.status
      denied = status == 403 || status == 404 || status == 410
      failed = !denied
    }
  }
}

/// The message box, themed from the conversation's palette. It sends through `ChatComposerModel`, keeps its
/// words and files in `ChatComposerDraft`, and opens everything beyond typing from one sheet.
@MainActor struct ChatComposerView: View {
  @EnvironmentObject var palette: ChatPalette
  @Environment(\.scenePhase) private var scenePhase
  @Environment(\.chatSurfaceCopy) private var surfaceCopy
  @Environment(\.chatMessageSent) private var messageSent
  let api: ChatAPI
  let context: ChatComposerContext
  let navigate: (String) -> Void
  let steeringPlaceholder: String?
  @Bindable var draft: ChatComposerDraft
  @State var model: ChatComposerModel
  @State var dictation: ChatDictation
  @State var voice: ChatVoiceNote
  @FocusState var composing: Bool
  @State var sheet: ChatComposerSheet?
  @State var showFiles = false
  @State var showPhotos = false
  @State var photos: [PhotosPickerItem] = []

  init(
    api: ChatAPI, channel: ChatValue, thread: String, root: String?, agents: [ChatValue],
    mentions: ChatMentions, navigate: @escaping (String) -> Void,
    refresh: @escaping (ChatSendAttempt?) async throws -> Void,
    openThread: (() async throws -> (channelID: String, threadID: String))? = nil,
    openedThread: ((String, String) -> Void)? = nil,
    steeringPlaceholder: String? = nil
  ) {
    self.api = api
    self.steeringPlaceholder = steeringPlaceholder
    self.navigate = navigate
    var context = ChatComposerContext(
      channel: channel, thread: thread, root: root, agents: agents, mentions: mentions)
    if let directory = api.preparedDirectory ?? ChatSeeds.shared.directory(api.generation) {
      context.rooms = directory.channels
      context.conversationAgent = directory.agent(for: channel)
      context.assistantRoom = directory.assistant["channel"].id == channel.id
      context.policy = ChatComposerPolicy.forSession(directory.me)
    }
    // The room's own assistants, and the agents the surface offers, join the directory-wide list.
    context.mentions = mentions.scoped(to: channel, viewerID: api.userID, policy: context.policy)
    context.openThread = openThread
    context.openedThread = openedThread
    self.context = context
    let held = api.drafts.composer(channel: channel.id, thread: thread.isEmpty ? nil : thread, replyRoot: root)
    draft = held
    _model = State(initialValue: ChatComposerModel(api: api, draft: held, refresh: refresh))
    _dictation = State(initialValue: ChatDictation(api: api))
    _voice = State(initialValue: ChatVoiceNote())
  }

  var placeholder: String {
    if let steeringPlaceholder { return steeringPlaceholder }
    if context.root != nil { return L("Reply to thread") }
    if let words = surfaceCopy.placeholder { return words }
    if context.channel["systemChannelType"].text.isEmpty, let agent = context.conversationAgent,
      !agent["name"].text.isEmpty
    {
      return String(format: L("Message %@"), agent["name"].text)
    }
    if context.thread.isEmpty { return L("Start a conversation") }
    if context.channel["type"].text == "dm" {
      return String(format: L("Message %@"), context.channel.label)
    }
    return String(format: L("Message #%@"), context.channel.label)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      toggles
      if !context.policy.plain {
        ChatExecutorLeases(
          api: api, thread: context.thread, root: context.root, agents: context.agents)
      }
      agentInvites
      notices
      if let design = context.design {
        Text(design.privacy).font(.footnote).foregroundStyle(palette.textMuted)
          .fixedSize(horizontal: false, vertical: true)
      }
      suggestionStrip
      fileRows
      inputBar
    }
    .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, composing ? 10 : 8)
    .sheet(
      item: presented, onDismiss: { NativeChatStatusInk.refresh?() },
      content: { destination in
        sheetContent(destination)
          .environment(\.colorScheme, palette.contentScheme)
          .background(NativeChatStatusInkObserver())
      })
    .task(id: context.thread + "/" + (context.root ?? "")) {
      // After the screen has settled, which would otherwise take the keyboard back.
      guard ChatComposerArrival.take(context.root.flatMap { $0.isEmpty ? nil : $0 } ?? context.thread) else { return }
      try? await Task.sleep(for: .milliseconds(600))
      if !Task.isCancelled { composing = true }
    }
    .onChange(of: draft.address) { _, _ in
      model.openingError = nil
    }
    .onChange(of: ObjectIdentifier(api), initial: true) { _, _ in
      model.sent = messageSent
      guard model.api !== api, model.api.drafts === api.drafts else { return }
      model.api = api
      dictation.api = api
    }
    .fileImporter(isPresented: $showFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
      guard case .success(let urls) = result else { return }
      Task { await model.attach(urls: urls) }
    }
    .photosPicker(
      isPresented: $showPhotos, selection: $photos, maxSelectionCount: max(1, remainingFiles),
      matching: .any(of: [.images, .videos])
    )
    .onChange(of: photos, initial: false) {
      let items = photos
      guard !items.isEmpty else { return }
      Task {
        await model.attach(photos: items)
        photos = []
      }
    }
    .confirmationDialog(
      L(context.design == nil ? "Send as a file?" : "That's too long for chat"), isPresented: oversizeShown,
      titleVisibility: .visible
    ) {
      if context.design == nil {
        Button(L("Send as a file")) {
          guard let text = model.oversize else { return }
          Task { await model.sendAsFile(text, context) }
        }
      }
      Button(String(format: L("composer.insertFirst"), Int64(ChatComposerLimits.characters))) {
        guard let text = model.oversize else { return }
        model.draft.text = String(text.prefix(ChatComposerLimits.characters))
        model.oversize = nil
      }
      Button(L("Keep editing"), role: .cancel) { model.oversize = nil }
    } message: {
      if context.design == nil {
        Text(String(format: L("This message is longer than %lld characters. Send it as a text file instead?"),
          Int64(ChatComposerLimits.characters)))
      }
    }
    .onChange(of: draft.retryRequested) { _, _ in
      // The transcript's own row asked for the same send again.
      send()
    }
    .confirmationDialog(
      L("Dictation isn’t ready on this iPhone"), isPresented: questionShown, titleVisibility: .visible,
      presenting: dictation.question
    ) { question in
      if question.canSetUp { Button(L("Set up dictation")) { Task { await dictation.setUpDevice() } } }
      if question.canUseTeam { Button(L("Use your team’s voice model")) { Task { await dictation.useTeamModel() } } }
      Button(L("Cancel"), role: .cancel) { dictation.question = nil }
    } message: { question in
      Text(dictationQuestion(question))
    }
    .onChange(of: scenePhase) { _, phase in
      guard phase != .active else { return }
      draft.flush()
      dictation.cancel()
      voice.discard()
    }
    .onAppear { model.visit.enter() }
    .onDisappear {
      model.visit.leave()
      model.audience = nil
      model.oversize = nil
      dictation.cancel()
      voice.discard()
      draft.flush()
    }
  }

  private var questionShown: Binding<Bool> {
    Binding(get: { dictation.question != nil }, set: { if !$0 { dictation.question = nil } })
  }

  /// Says why this iPhone cannot dictate, and what the team's model would do with the audio.
  private func dictationQuestion(_ question: ChatDictation.Question) -> String {
    let reason: String
    switch question.reason {
    case .missing: reason = L("Local English dictation is not on this iPhone yet. Once downloaded, it works offline.")
    case .downloading: reason = L("Local English dictation is still downloading.")
    case .off: reason = L("Local English dictation is turned off on this iPhone.")
    case .unsupported: reason = L("This iPhone can’t run Local English dictation.")
    case .failed: reason = L("Local English dictation could not start. Open dictation to check it.")
    }
    guard question.canUseTeam else { return reason }
    return reason + " " + L("Your team’s voice model sends the audio to your team’s speech service.")
  }

  private var oversizeShown: Binding<Bool> {
    Binding(get: { model.oversize != nil }, set: { if !$0 { model.oversize = nil } })
  }

  /// The credential and audience questions interrupt a send, so they take the sheet whatever else is open.
  private var presented: Binding<ChatComposerSheet?> {
    Binding(
      get: {
        if model.secret != nil { return ChatComposerSheet.secret }
        return model.audience != nil ? ChatComposerSheet.audience : sheet
      },
      set: { next in
        if next == nil {
          if model.secret != nil {
            model.discardSecret()
          } else if model.audience != nil {
            model.cancelAudience()
          }
          sheet = nil
        } else {
          sheet = next
        }
      })
  }

  @ViewBuilder private func sheetContent(_ item: ChatComposerSheet) -> some View {
    switch item {
    case .actions:
      ChatComposerActionsSheet(actions: actionRows) { sheet = nil }
    case .emoji:
      ChatEmojiSheet { glyph in
        draft.text += glyph
        sheet = nil
      }.presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
    case .research:
      ChatResearchSheet(model: model, context: context, topic: draft.text, navigate: navigate) { sheet = nil }
    case .computer:
      ChatComputerRunSheet(api: api, context: context, instruction: draft.text) { started in
        sheet = nil
        guard started != nil else { return }
        draft.text = ""
        Task { try? await model.refresh(nil) }
      }
    case .browser:
      ChatBrowserSheet(api: api, model: model, thread: context.thread, navigate: navigate) { sheet = nil }
    case .secret:
      ChatSecretCaptureSheet(model: model, context: context)
    case .audience:
      ChatMentionAudienceSheet(model: model, context: context)
    }
  }

  // MARK: Sending

  var canSend: Bool {
    guard !model.busy, !draft.attachmentBusy, !dictation.active, !voice.recording else { return false }
    return draft.attempt != nil || !draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      || !draft.attachments.isEmpty
  }

  func send(goal: Bool = false) {
    Task {
      await model.submit(context, goal: goal)
      if draft.attempt == nil && draft.text.isEmpty { composing = false }
    }
  }

  func dictate() {
    guard !voice.recording else { return }
    Task {
      await dictation.toggle { transcript in
        guard !draft.locked else { return }
        let separator = draft.text.isEmpty || draft.text.last?.isWhitespace == true ? "" : " "
        draft.text += separator + transcript
      }
    }
  }

  func stopVoiceNote() {
    guard let file = voice.finish() else { return }
    Task { await model.attach([file]) }
  }
}
