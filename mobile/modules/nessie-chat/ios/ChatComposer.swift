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
  let refresh: () async throws -> Void

  var body: some View {
    if let refusal = ChatPostRefusal.reason(channel: channel, root: root, parent: parent) {
      ChatPostRefusalNotice(refusal: refusal)
    } else if root == nil || parent != nil {
      ChatComposerView(
        api: api, channel: channel, thread: thread, root: root, agents: agents, mentions: mentions,
        navigate: navigate, refresh: refresh)
    }
  }
}

/// The message box, themed from the conversation's palette. It sends through `ChatComposerModel`, keeps its
/// words and files in `ChatComposerDraft`, and opens everything beyond typing from one sheet.
@MainActor struct ChatComposerView: View {
  @EnvironmentObject var palette: ChatPalette
  @Environment(\.scenePhase) private var scenePhase
  let api: ChatAPI
  let context: ChatComposerContext
  let navigate: (String) -> Void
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
    mentions: ChatMentions, navigate: @escaping (String) -> Void, refresh: @escaping () async throws -> Void
  ) {
    self.api = api
    self.navigate = navigate
    var context = ChatComposerContext(
      channel: channel, thread: thread, root: root, agents: agents, mentions: mentions)
    if let directory = api.preparedDirectory ?? ChatSeeds.shared.directory(api.generation) {
      context.rooms = directory.channels
      context.conversationHasAgent = directory.agent(for: channel).map { !$0.id.isEmpty } == true
      context.assistantRoom = directory.assistant["channel"].id == channel.id
    }
    self.context = context
    let held = api.drafts.composer(channel: channel.id, thread: thread, replyRoot: root)
    draft = held
    _model = State(initialValue: ChatComposerModel(api: api, draft: held, refresh: refresh))
    _dictation = State(initialValue: ChatDictation(api: api))
    _voice = State(initialValue: ChatVoiceNote())
  }

  var placeholder: String {
    context.root == nil ? String(format: L("Message #%@"), context.channel.label) : L("Reply to thread")
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      toggles
      agentInvites
      notices
      suggestionStrip
      fileRows
      inputBar
    }
    .padding(.horizontal, 12).padding(.vertical, 6)
    .sheet(item: presented) { sheetContent($0) }
    .fileImporter(isPresented: $showFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
      guard case .success(let urls) = result else { return }
      Task { await model.attach(urls: urls) }
    }
    .photosPicker(
      isPresented: $showPhotos, selection: $photos, maxSelectionCount: max(1, remainingFiles),
      matching: .any(of: [.images, .videos])
    )
    .onChange(of: photos) { _, items in
      guard !items.isEmpty else { return }
      Task {
        await model.attach(photos: items)
        photos = []
      }
    }
    .confirmationDialog(
      L("Send as a file?"), isPresented: oversizeShown, titleVisibility: .visible
    ) {
      Button(L("Send as a file")) {
        guard let text = model.oversize else { return }
        Task { await model.sendAsFile(text, context) }
      }
      Button(L("Keep editing"), role: .cancel) { model.oversize = nil }
    } message: {
      Text(String(format: L("This message is longer than %lld characters. Send it as a text file instead?"),
        Int64(ChatComposerLimits.characters)))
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
      dictation.cancel()
      voice.discard()
    }
    .onDisappear {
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
      ChatComputerRunSheet(api: api, context: context, instruction: draft.text) { launched in
        sheet = nil
        guard launched else { return }
        draft.text = ""
        Task { try? await model.refresh() }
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
