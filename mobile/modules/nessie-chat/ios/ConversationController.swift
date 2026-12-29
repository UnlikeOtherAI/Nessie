import SwiftUI
import UIKit

enum ConversationSheet: Identifiable, Hashable {
  case people, reminders, agent, call(String)
  var id: Self { self }
}

enum ConversationPrompt: Identifiable {
  case rename, leave, archive, callRefused(CallStartFailure), failure(String)

  var id: String {
    switch self {
    case .rename: return "rename"
    case .leave: return "leave"
    case .archive: return "archive"
    case .callRefused: return "call-refused"
    case .failure: return "failure"
    }
  }
}

/// What the conversation's header reads from the server and does for the person: the same
/// requests the web header's controls and its Details make, so a refusal is the server's.
@MainActor
final class ConversationController: ObservableObject {
  @Published private(set) var extras = ConversationExtras()
  @Published var sheet: ConversationSheet?
  @Published var prompt: ConversationPrompt?
  @Published var renameDraft = ""
  private(set) var renameError: String?
  /// Where a sheet that closes sends the person, once UIKit has finished dismissing it.
  var afterSheet: String?
  private(set) var api: ChatAPI
  private(set) var address: String
  private(set) var disposed = false
  var visible = false { didSet { if visible && !oldValue { checkArrival() } } }
  var active = false { didSet { if active && !oldValue { checkArrival() } } }

  // Finish UIKit's transition before a covered move is allowed to push its destination.
  private func checkArrival() {
    Task { [weak self] in self?.arrive() }
  }
  @Published var kept: ConversationMove.Kept?
  @Published var move: ConversationMove? {
    didSet { extras.moving = move?.busy == true }
  }
  @Published var revision = 0
  var refreshDirectory: () -> Void = {}
  var pendingRefresh: Task<Void, Never>?
  var pendingDirectory = false
  var moving: Task<Void, Never>?
  @Published private(set) var recordResolved = false
  private var recordSerial = 0
  private var loadSerial = 0
  private var callSerial = 0
  private var initialTitle = ""
  var identity: () -> ChatPageIdentity = { ChatPageIdentity(path: "", directory: nil) }
  var navigate: (String) -> Void = { _ in }
  var toggleStar: () -> Void = {}
  var channelChanged: (ChatValue) -> Void = { _ in }
  private var loadedKey = ""
  private var callNotes: (any NSObjectProtocol)?

  init(api: ChatAPI) {
    self.api = api
    address = api.path
    callNotes = NotificationCenter.default.addObserver(
      forName: CallRingCenter.roomCallChanged, object: nil, queue: .main
    ) { [weak self] note in
      MainActor.assumeIsolated { self?.callChanged(in: note.object as? String) }
    }
  }

  deinit {
    if let callNotes { NotificationCenter.default.removeObserver(callNotes) }
  }

  /// A call started, ended or was answered in this room: the header reads the room's call again.
  func callChanged(in channel: String?) {
    guard !disposed, api.isActive, current(api, address),
          channel?.isEmpty != false || channel == identity().conversationContext?.channel.id else { return }
    Task { [weak self] in await self?.refreshCall() }
  }

  func bind(_ next: ChatAPI, path: String) {
    guard !disposed, next !== api || path != address else { return }
    let changed = next.drafts.scope != api.drafts.scope || ChatPath.retainedKey(address) != ChatPath.retainedKey(path)
    if !changed, next !== api {
      // Back can replace the transport without replacing the conversation.
      // A retired POST might have committed. Never mint another key for it.
      moving?.cancel()
      moving = nil
      move?.transportRetired()
    }
    api = next
    address = path
    loadSerial += 1
    recordSerial += 1
    callSerial += 1
    extras.callStarting = false
    extras.renaming = false
    pendingRefresh?.cancel()
    pendingRefresh = nil
    pendingDirectory = false
    if changed {
      moving?.cancel()
      move = nil
      kept = nil
      extras = ConversationExtras()
      recordResolved = false
      prompt = nil
      sheet = nil
    }
  }

  func dispose() {
    disposed = true
    visible = false
    pendingRefresh?.cancel()
    moving?.cancel()
    move = nil
    kept = nil
    identity = { ChatPageIdentity(path: "", directory: nil) }
    navigate = { _ in }
    toggleStar = {}
    channelChanged = { _ in }
    refreshDirectory = {}
    if let callNotes {
      NotificationCenter.default.removeObserver(callNotes)
      self.callNotes = nil
    }
  }

  func current(_ origin: ChatAPI, _ path: String) -> Bool {
    !disposed && api === origin && api.isActive && address == path && api.path == path && identity().path == path
  }

  private func read(_ path: String) async -> ChatValue? { try? await api.get(path) }

  /// Reads what the header needs beyond the directory. Each read stands alone: one that fails
  /// leaves its control out rather than the whole header.
  func load() async {
    guard let context = identity().conversationContext, current(api, address) else {
      if identity().transcriptContext?.directAgent != nil { await refreshRecord() }
      return
    }
    let key = context.channel.id + "/" + context.thread + "/" + (context.directAgent?.id ?? "")
    loadSerial += 1
    let serial = loadSerial
    let origin = api
    let path = address
    if key != loadedKey {
      loadedKey = key
      dismissMove()
      kept = nil
      recordResolved = false
      extras = ConversationExtras()
    }
    let verify = context.directAgent != nil && !context.thread.isEmpty
      && context.thread != context.channel["defaultThreadId"].text
    if verify {
      await refreshRecord()
      guard serial == loadSerial, current(origin, path), context.direct(extras) != nil else { return }
    }
    async let record: Void = verify ? () : refreshRecord()
    async let people = readMemberCount(context)
    async let reminders = readReminders(context)
    async let voice = readVoice(context)
    async let call: Void = refreshCall()
    let (_, nextPeople, nextReminders, nextVoice, _) = await (record, people, reminders, voice, call)
    guard !Task.isCancelled, serial == loadSerial, current(origin, path) else { return }
    var next = extras
    next.memberCount = nextPeople
    next.hasReminders = nextReminders
    next.voiceAvailable = nextVoice
    extras = next
  }

  func refreshRecord() async {
    guard let context = identity().transcriptContext, current(api, address),
      !context.thread.isEmpty, context.thread != context.channel["defaultThreadId"].text else { return }
    recordSerial += 1
    let serial = recordSerial
    let origin = api
    let path = address
    let route = "/api/v1/agents/threads/" + context.thread + "/conversation"
    if extras.conversation == nil, !recordResolved, let stored = origin.sessionValue(route),
      DirectConversation(room: context.channel, thread: context.thread, agent: context.directAgent, record: stored) != nil {
      extras.conversation = stored
    }
    let record: ChatValue?
    do {
      record = try await origin.get(route)
    } catch {
      // A transient refresh failure must not unmount a verified transcript and lose its scroll.
      if let previous = extras.conversation, context.direct(extras) != nil,
        (error as? ChatFailure)?.refusedDefinitively != true {
        record = previous
      } else { record = nil }
    }
    guard !Task.isCancelled, serial == recordSerial, current(origin, path),
      identity().transcriptContext?.directAgent?.id == context.directAgent?.id else { return }
    recordResolved = true
    if let record, record.id == context.thread, record["channel"].id == context.channel.id,
      context.directAgent.map({ $0.id == record["agentId"].text }) ?? true {
      extras.conversation = record
      arrive()
    } else {
      extras.conversation = nil
    }
  }

  private func readMemberCount(_ context: ConversationContext) async -> Int? {
    guard !context.isAssistant else { return nil }
    return await read("/api/v1/messaging/channels/" + context.channel.id + "/members")?.items.count
  }

  private func readReminders(_ context: ConversationContext) async -> Bool {
    guard context.canOpenDetails, !context.thread.isEmpty,
      let list = await read("/api/v1/messaging/threads/" + context.thread + "/reminders")
    else { return false }
    return !list["reminders"].items.isEmpty || !list["nextCursor"].text.isEmpty
  }

  private func readVoice(_ context: ConversationContext) async -> Bool {
    guard context.isAssistant || context.agent != nil, !context.thread.isEmpty else { return false }
    return await read("/api/v1/messaging/voice/capability")?["available"].yes ?? false
  }

  private func readCall(_ context: ConversationContext) async -> ConversationCall? {
    guard !context.isAssistant else { return nil }
    do {
      let path = "/api/v1/messaging/channels/" + context.channel.id + "/call"
      return ConversationCall(try await api.get(path, forceNetwork: true))
    } catch {
      if let status = (error as? ChatFailure)?.status, [401, 403, 404, 410].contains(status) { return nil }
      return extras.call
    }
  }

  func setHasReminders(_ value: Bool) { extras.hasReminders = value }

  /// A call started, ended or was answered: what the header, the banner and the caller's controls show.
  func refreshCall() async {
    guard let context = identity().conversationContext, current(api, address) else { return }
    let origin = api
    let path = address
    callSerial += 1
    let serial = callSerial
    let call = await readCall(context)
    guard !Task.isCancelled, serial == callSerial, current(origin, path) else { return }
    extras.call = call
  }

  /// Cancels the ringing call or ends the running one.
  func finishCall(_ call: ConversationCall) async throws {
    let origin = api
    let path = address
    guard current(origin, path), extras.call?.id == call.id, call.canFinish(viewerID: api.userID) else { return }
    let action = call.status == "ringing" ? "cancel" : "end"
    do {
      try await origin.get("/api/v1/messaging/calls/" + call.id + "/" + action, "POST", [:])
    } catch {
      if let refusal = error as? ChatFailure, refusal.status == 404 || refusal.status == 409,
         current(origin, path), extras.call?.id == call.id {
        if ["CALL_NOT_ACTIVE", "CALL_NOT_FOUND", "CHANNEL_NOT_FOUND"].contains(refusal.code) {
          extras.call = nil
        }
        await refreshCall()
      }
      throw error
    }
    guard current(origin, path), extras.call?.id == call.id else { return }
    extras.call = nil
    await refreshCall()
  }
}

extension ConversationController {
  func perform(_ command: ConversationCommand) {
    let page = identity()
    switch command {
    case .favorite: toggleStar()
    case .search: if let path = page.searchPath { navigate(path) }
    case .details: if let path = page.infoPath { navigate(path) }
    case .reminders: sheet = .reminders
    case .people: sheet = .people
    case .agent: sheet = .agent
    case .moveUpdates: moveUpdates()
    case .rename:
      guard let record = extras.conversation, !extras.renaming else { return }
      initialTitle = ConversationRules.title(record)
      renameError = nil
      renameDraft = initialTitle
      prompt = .rename
    case .leave: prompt = .leave
    case .archive:
      guard let context = page.conversationContext else { return }
      if context.isArchived { attempt { try await self.archive(context, archived: false) } } else { prompt = .archive }
    case .join, .mute, .call:
      guard let context = page.conversationContext else { return }
      attempt {
        switch command {
        case .join: try await self.join(context)
        case .mute: try await self.mute(context)
        default: try await self.call(context)
        }
      }
    }
  }

  func confirmLeave() {
    guard let context = identity().conversationContext else { return }
    attempt { try await self.leave(context) }
  }

  func confirmArchive() {
    guard let context = identity().conversationContext else { return }
    attempt { try await self.archive(context, archived: true) }
  }

  var renameTitle: String? {
    guard let record = extras.conversation, !extras.renaming else { return nil }
    return ConversationRules.rename(renameDraft, opened: initialTitle, current: ConversationRules.title(record))
  }

  func saveRename() {
    guard let context = identity().conversationContext, context.canRename(extras),
      let title = renameTitle, current(api, address) else { return }
    let origin = api
    let path = address
    extras.renaming = true
    Task {
      defer { if current(origin, path) { extras.renaming = false } }
      guard current(origin, path) else { return }
      do {
        try await origin.get("/api/v1/agents/threads/" + context.thread, "PATCH", ["title": title])
        if current(origin, path) { await refreshRecord() }
      } catch {
        guard current(origin, path), prompt == nil, sheet == nil else { return }
        renameError = error.localizedDescription
        prompt = .rename
      }
    }
  }

  func openCall(_ url: URL) { UIApplication.shared.open(url) }

  private func attempt(_ work: @escaping () async throws -> Void) {
    Task {
      do { try await work() } catch { if api.isActive { prompt = .failure(error.localizedDescription) } }
    }
  }

  private func join(_ context: ConversationContext) async throws {
    try await api.get("/api/v1/messaging/channels/" + context.channel.id + "/join", "POST", [:])
    await refreshChannel(context.channel.id)
  }

  private func mute(_ context: ConversationContext) async throws {
    try await api.get(
      "/api/v1/messaging/channels/" + context.channel.id + "/notifications", "PATCH", ["muted": !context.isMuted])
    await refreshChannel(context.channel.id)
  }

  private func archive(_ context: ConversationContext, archived: Bool) async throws {
    let updated = try await api.get("/api/v1/messaging/channels/" + context.channel.id + (archived ? "/archive" : "/unarchive"), "POST", [:])
    if !updated.id.isEmpty {
      channelChanged(updated)
      NotificationCenter.default.post(name: Notification.Name("NessieChannelsShouldReload"), object: nil)
      await load()
    } else {
      await refreshChannel(context.channel.id)
    }
  }

  /// A person may always remove themselves from a channel they are in; the server holds that rule.
  private func leave(_ context: ConversationContext) async throws {
    try await api.get("/api/v1/messaging/channels/" + context.channel.id + "/members/" + context.userID, "DELETE")
    navigate("/channels")
  }

  private func call(_ context: ConversationContext) async throws {
    if context.voiceCallSupported(extras) {
      try await ChatVoiceProvisioner.startCall(api: api, context: context, agent: context.voiceAgent())
      return
    }
    if let call = extras.call {
      sheet = .call(call.id)
      return
    }
    guard (extras.memberCount ?? 0) >= 2, extras.call == nil, !extras.callStarting else { return }
    extras.callStarting = true
    let origin = api
    let path = address
    defer { if current(origin, path) { extras.callStarting = false } }
    let record: ChatValue
    do {
      record = try await origin.get("/api/v1/messaging/channels/" + context.channel.id + "/call", "POST", [:])
    } catch {
      guard current(origin, path) else { return }
      let code = (error as? ChatFailure)?.code ?? ""
      if code == "ACTIVE_CALL_EXISTS" { await refreshCall() }
      guard current(origin, path) else { return }
      prompt = .callRefused(CallStartFailure(code: code, running: extras.call?.url))
      return
    }
    guard current(origin, path), let started = ConversationCall(record) else { return }
    if let live = extras.call {
      guard live.id == started.id else { return }
      sheet = .call(live.id)
      return
    }
    callSerial += 1
    extras.call = started
    sheet = .call(started.id)
  }

  /// The channel's record as the server holds it after a change, so the bar shows what is true.
  private func refreshChannel(_ id: String) async {
    if let detail = await read("/api/v1/messaging/channels/" + id), !detail["channel"].id.isEmpty {
      channelChanged(detail["channel"])
      await load()
      return
    }
    guard let list = await read("/api/v1/messaging/channels"), let fresh = list.items.first(where: { $0.id == id }) else { return }
    channelChanged(fresh)
    await load()
  }
}
