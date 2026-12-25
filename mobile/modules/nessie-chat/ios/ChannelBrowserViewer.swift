import NessieUI
import SwiftUI

/// One live cloud browser: its picture, what the viewer may do with it, and the controls of whoever drives.
@MainActor final class ChannelBrowserSessionModel: ObservableObject {
  let api: ChatAPI
  let session: String
  @Published private(set) var detail: ChatValue = .null
  @Published private(set) var busy = false
  @Published private(set) var problem: String?
  /// The server no longer shows this browser: it closed, or it is not this person's to watch.
  @Published private(set) var gone = false

  init(api: ChatAPI, session: String) {
    self.api = api
    self.session = session
  }

  private var path: String { "/api/v1/executors/browser-sessions/" + session }
  var resumed: Bool { detail["runId"].text.isEmpty }
  var live: Bool { ["active", "allocating"].contains(detail["status"].text) }
  var canControl: Bool { detail["canControl"].yes }
  var controlling: Bool { detail["viewerMode"].text == "controller" }
  /// Somebody else holds the controls right now.
  var held: Bool { detail["controlLeaseActive"].yes && !controlling }

  func load() async {
    do {
      let read = try await api.get(path)
      guard api.isActive, !Task.isCancelled, read != .null else { return }
      detail = read
      gone = false
    } catch {
      if !Task.isCancelled, (error as? ChatFailure)?.status == 404 {
        detail = .null
        gone = true
      }
    }
  }

  private func run(_ fallback: String, _ work: () async throws -> Void) async -> Bool {
    guard !busy else { return false }
    busy = true
    problem = nil
    defer { busy = false }
    do {
      try await work()
      await load()
      return true
    } catch {
      problem = fallback
      await load()
      return false
    }
  }

  func take(sharedWithTeam: Bool) async -> Bool {
    let body: [String: Any] = sharedWithTeam ? ["sharedWithTeamConfirmed": true] : [:]
    return await run(L("Couldn’t take control — try Take control above.")) {
      _ = try await api.get(path + "/control", "POST", body)
    }
  }

  func handBack() async {
    _ = await run(L("Could not complete this action. Try again.")) {
      _ = try await api.get(path + "/control", "DELETE")
    }
  }

  /// The window is the browser's: an agent's is set through its conversation, a person's own through the session.
  /// The server keeps the size while somebody else is in the same browser.
  func resize(_ size: ChannelBrowserWindowSize, thread: String) async {
    guard !busy else { return }
    busy = true
    problem = nil
    defer { busy = false }
    let agent = detail["agentId"].text
    let target = agent.isEmpty
      ? path + "/viewport"
      : "/api/v1/executors/threads/" + thread + "/agents/" + agent + "/browser/viewport"
    do {
      _ = try await api.get(target, "POST", ["width": size.width, "height": size.height])
    } catch {
      problem = (error as? ChatFailure)?.code == "CLOUD_BROWSER_SHARED"
        ? L("Someone else is using this browser right now. Its size can change once you are the only one in it.")
        : L("Could not complete this action. Try again.")
    }
    await load()
  }

  func end() async -> Bool {
    await run(L("Could not complete this action. Try again.")) { _ = try await api.get(path, "DELETE") }
  }

  func home() async {
    _ = await run(L("Could not complete this action. Try again.")) {
      _ = try await api.get(path + "/home", "POST", [:])
    }
  }

  func keepAlive() async {
    _ = await run(L("Couldn’t keep the browser open.")) { _ = try await api.get(path + "/continue", "POST", [:]) }
  }
}

struct ChannelBrowserViewer: View {
  @StateObject private var model: ChannelBrowserSessionModel
  @StateObject private var canvas = ChannelBrowserCanvas()
  @State private var address = ""
  @State private var text = ""
  @State private var askShare = false
  @State private var claimed = false
  @FocusState private var editingAddress: Bool
  private let api: ChatAPI
  private let claim: Bool
  /// Take control was pressed on the conversation's miniature: claim once, whoever's run this is.
  private let takeRequested: Bool
  private let handBackTo: String
  /// An agent's window is sized through its conversation; empty where the browser stands on its own.
  private let thread: String
  private let ended: () -> Void

  init(
    api: ChatAPI, session: String, thread: String, claim: Bool, takeRequested: Bool, handBackTo: String,
    ended: @escaping () -> Void
  ) {
    _model = StateObject(wrappedValue: ChannelBrowserSessionModel(api: api, session: session))
    self.api = api
    self.claim = claim
    self.takeRequested = takeRequested
    self.handBackTo = handBackTo
    self.thread = thread
    self.ended = ended
  }

  private var canDrive: Bool {
    model.controlling && model.canControl && model.live && canvas.connected && !canvas.inputStopped
  }
  private var direct: Bool { model.detail["agentId"].text.isEmpty }
  private var needsShare: Bool { direct && model.detail["sessionKind"].text == "team" }

  private var status: String {
    if !model.live { return L("This browser has closed.") }
    if !model.canControl { return L("You can watch this browser, but only its private owner can take control.") }
    if canvas.inputStopped { return L("Control connection stopped. Reconnect.") }
    if model.controlling { return canvas.connected ? L("You are driving.") : L("Reconnecting controls…") }
    return model.held ? L("Someone is driving.") : L("Take control to use this browser.")
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      if model.gone {
        NessieEmptyState(L("This browser has closed."), icon: .globe)
      } else if model.detail == .null {
        NessieSpinner(L("Connecting to the browser…"))
      } else {
        heading
        if canDrive { navigation }
        if model.live && (direct ? canDrive : !thread.isEmpty) { windowSize }
        ChannelBrowserSurface(canvas: canvas, canDrive: canDrive)
        if canDrive { keyboard }
        if let problem = model.problem { NessieNotice(problem, tone: .danger) }
        countdown
        controls
      }
    }
    .padding(NessieSpace.s12)
    .task {
      while !Task.isCancelled && api.isActive {
        await model.load()
        claimOnce()
        do { try await Task.sleep(for: .seconds(5)) } catch { return }
      }
    }
    .task(id: canvas.attempt) {
      await canvas.run(api: api, session: model.session) { await model.load() }
    }
    .onChange(of: canvas.pageURL) { _, url in
      if !editingAddress { address = url }
    }
    .confirmationDialog(
      L("Share your sign-ins with the whole team?"), isPresented: $askShare, titleVisibility: .visible
    ) {
      Button(L("Share with the team")) { take(sharedWithTeam: true) }
    } message: {
      Text(L("Anything you sign in to while you control the team browser is saved there, and every agent of "
        + "this team can use it."))
    }
  }

  private var heading: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      HStack {
        Text(direct ? L("Your browser") : String(format: L("%@ browser"), model.detail["agentName"].text))
          .nessieText(.heading, .ink)
        Spacer()
        NessiePill(model.live ? L("Live") : L("Closed"), tone: model.live ? .success : .info)
      }
      Text(status).nessieText(.caption, .inkMuted)
    }
  }

  private var navigation: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      HStack {
        NessieButton(L("Back"), size: .compact) { canvas.send(["type": "back"]) }
        NessieButton(L("Forward"), size: .compact) { canvas.send(["type": "forward"]) }
        NessieButton(L("Reload"), size: .compact) { canvas.send(["type": "reload"]) }
        NessieButton(L("Home"), size: .compact) { Task { await model.home() } }
      }
      HStack {
        NessieTextField(L("Address"), text: $address)
          .focused($editingAddress)
          .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
          .onSubmit(go)
        NessieButton(L("Go to address"), size: .compact, action: go)
      }
      if canvas.tabs.count > 1 {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack {
            ForEach(canvas.tabs) { tab in
              NessieButton(tab.title.isEmpty ? L("Tab") : tab.title, variant: .plain, size: .compact) {
                canvas.send(["type": "switch_tab", "targetId": tab.id])
              }
            }
          }
        }
        .accessibilityLabel(L("Open tabs"))
      }
    }
  }

  private var windowSize: some View {
    let stated = model.detail["viewport"]
    let size = canvas.viewport == .zero
      ? CGSize(width: stated["width"].count, height: stated["height"].count) : canvas.viewport
    return ChannelBrowserWindowPicker(current: size) { preset in
      Task { await model.resize(preset, thread: thread) }
    }
    .disabled(model.busy)
  }

  /// Only a whole HTTPS address is followed.
  private func go() {
    let url = address.trimmingCharacters(in: .whitespacesAndNewlines)
    guard URL(string: url)?.scheme == "https" else { return }
    editingAddress = false
    canvas.send(["type": "navigate", "url": url])
  }

  private var keyboard: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      HStack {
        NessieTextField(L("Type on the page"), text: $text)
          .textInputAutocapitalization(.never).autocorrectionDisabled()
          .onSubmit(type)
        NessieButton(L("Send text"), size: .compact, action: type)
      }
      HStack {
        NessieButton(L("Enter key"), size: .compact) { key("Enter") }
        NessieButton(L("Delete key"), size: .compact) { key("Backspace") }
        NessieButton(L("Tab key"), size: .compact) { key("Tab") }
      }
      Text(L("Your keystrokes are not recorded in chat. After Done, the agent can read pages it has access to."))
        .nessieText(.caption, .inkMuted)
    }
  }

  private func type() {
    guard !text.isEmpty else { return }
    canvas.send(["type": "text", "text": text])
    text = ""
  }
  private func key(_ name: String) { canvas.send(["type": "key", "key": name]) }

  @ViewBuilder private var countdown: some View {
    if model.resumed, let expires = chatDate(model.detail["expiresAt"].text) {
      TimelineView(.periodic(from: .now, by: 1)) { timeline in
        let left = max(0, Int(expires.timeIntervalSince(timeline.date).rounded(.up)))
        if left <= 60 {
          HStack {
            Text(String(format: L("Closes in %@."), String(format: "%d:%02d", left / 60, left % 60)))
              .nessieText(.label, .ink)
            Spacer()
            NessieButton(L("Continue"), size: .compact) { Task { await model.keepAlive() } }
          }
        }
      }
    }
  }

  @ViewBuilder private var controls: some View {
    if model.live && model.canControl {
      HStack {
        if canvas.inputStopped {
          NessieButton(L("Reconnect")) { canvas.reconnect() }
        }
        if !model.controlling {
          NessieButton(L("Take control"), variant: .primary, isLoading: model.busy) { requestTake() }
        } else if !model.resumed || direct {
          NessieButton(L("Hand back"), isLoading: model.busy) { Task { await model.handBack() } }
        }
        // A browser the person brought back is theirs to close: that is what hands a sign-in card back.
        if model.resumed && canDrive {
          NessieButton(
            handBackTo.isEmpty ? L("Done") : String(format: L("Hand back to %@"), handBackTo),
            variant: .primary, isLoading: model.busy
          ) { Task { if await model.end() { ended() } } }
        }
      }
    }
  }

  private func requestTake() {
    if needsShare { askShare = true } else { take(sharedWithTeam: false) }
  }

  private func take(sharedWithTeam: Bool) {
    Task {
      if await model.take(sharedWithTeam: sharedWithTeam) && canvas.inputStopped { canvas.reconnect() }
    }
  }

  /// "Open computer" brings the browser back for the person to drive, so its controls are claimed once.
  private func claimOnce() {
    guard !claimed, model.canControl, model.detail["status"].text == "active" else { return }
    let brought = claim && model.resumed && model.detail["controlledByUserId"].text.isEmpty
    guard brought || (takeRequested && !model.held && !model.controlling) else { return }
    claimed = true
    requestTake()
  }
}
