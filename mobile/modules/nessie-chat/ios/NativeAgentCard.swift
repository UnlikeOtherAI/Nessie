import SwiftUI

/// An agent chat card, answered natively: choices, forms, secrets, approvals the agent asked for, browser
/// sign-in hand-offs, mail drafts, portraits and Computers reviews. The message holds only the card id; every
/// fact, including whether this person may press anything, comes from the viewer-scoped presenter, and every
/// press is claimed once by the server.
struct NativeAgentCard: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.chatCardRevisions) private var revisions
  @Environment(\.scenePhase) private var scenePhase
  let api: ChatAPI
  let id: String
  let message: ChatValue
  let navigate: (String) -> Void
  @State private var card: ChatValue = .null
  @State private var form = NativeCardForm()
  @State private var busy = false
  @State private var problem: String?
  @State private var issues: [String: String] = [:]
  @State private var confirm: ChatValue?
  @State private var review: NativeExecutorReview?
  private var model: NativeAgentCardModel { NativeAgentCardModel(card: card) }
  private var allowed: Bool { model.canRespond && !busy }
  private var agentName: String { card["agentName"].text.isEmpty ? L("The agent") : card["agentName"].text }

  // MARK: Reading

  @MainActor private func load() async {
    do {
      let read = try await api.get("/api/v1/agents/agent-cards/" + id, forceNetwork: true)
      guard api.isActive, !Task.isCancelled else { return }
      guard NativeAgentCardModel(card: read).matches(id: id, message: message) else {
        card = .null
        problem = L("This card is unavailable.")
        return
      }
      card = NativeCustomerQuestion.relabelled(read)
      problem = nil
    } catch where !Task.isCancelled && api.isActive { problem = error.localizedDescription } catch {}
  }

  // MARK: Pressing

  private func press(_ action: ChatValue, using answers: NativeCardForm? = nil) {
    guard allowed else { return }
    let href = action["href"].text
    let continues = action["submits"].yes || action["collectsValues"].yes
    if !href.isEmpty, !continues {
      if let path = NativeCardLinks.appPath(href) { navigate(path) }
      return
    }
    let built = model.press(action, answers ?? form)
    guard let body = built.body else {
      issues = built.issues
      return
    }
    issues = [:]
    problem = nil
    busy = true
    Task {
      defer { busy = false }
      do {
        let result = try await api.get("/api/v1/agents/agent-cards/" + id + "/respond", "POST", body)
        form.secrets = [:]
        await finish(result, action: action)
      } catch {
        await failed(error)
      }
    }
  }

  @MainActor private func finish(_ result: ChatValue, action: ChatValue) async {
    if let prepared = NativeExecutorReview(result) {
      review = prepared
      await load()
      return
    }
    await load()
    let href = action["href"].text
    if !href.isEmpty, let target = NativeCardLinks.withCard(href, card: id) { navigate(target) }
  }

  @MainActor private func failed(_ error: Error) async {
    await load()
    let failure = error as? ChatFailure
    // The server names the fields it refused; each shows its own line beside it.
    let refused = failure?.code == "CARD_INVALID_VALUES" ? failure?.details["fieldKeys"].items.map(\.text) ?? [] : []
    let editable = model.blocks.filter { ["input", "secret"].contains($0["type"].text) }.map { $0["key"].text }
    let fields = refused.filter { editable.contains($0) }
    if !fields.isEmpty { issues = Dictionary(fields.map { ($0, "invalid") }, uniquingKeysWith: { first, _ in first }) }
    // A customer question and a sign-in card each say why in the reader's own language.
    switch failure?.code ?? "" {
    case "CLIENTS_QUESTION_UNAVAILABLE", "AUTHORIZATION_UNAVAILABLE":
      if model.isCustomerQuestion, let known = NativeCustomerQuestion.refusal(error) {
        problem = known
        return
      }
    // Done on a sign-in card waits for the sign-in and for the computer to be handed back.
    case "BROWSER_SIGN_IN_STILL_OPEN":
      problem = L("The computer is still open. Press Hand back there, which closes it and finishes this.")
      return
    case "BROWSER_SIGN_IN_MISSING":
      problem = L("Take the controls and sign in first, then hand the computer back.")
      return
    default: break
    }
    problem = L("Could not complete this action. Check the details and try again.")
  }

  /// "Open computer": the agent's own tabs when this is its private room, otherwise the person's own browser
  /// in their conversation with themselves, on the session the card names.
  private func openComputer() {
    let login = model.login
    guard allowed, login != .null else { return }
    problem = nil
    let room = login["channelId"].text
    if login["doorway"].text == "here", UUID(uuidString: room) != nil {
      navigate("/channels/" + room + "/tools/browser?handoff=" + id)
      return
    }
    guard ["personal", "team"].contains(login["session"].text) else { return }
    busy = true
    Task {
      defer { busy = false }
      do {
        let path = try await api.directMessagePath(for: api.userID)
        navigate(path + "/tools/browser?session=" + login["session"].text)
      } catch { problem = L("Could not open your browser. Try again.") }
    }
  }

  // MARK: Drawing

  private var pill: (text: String, warning: Bool)? {
    if model.login != .null {
      switch (model.status, model.signInState) {
      case ("resolved", _): return (L("Handed back"), false)
      case ("open", "open"): return (L("Computer open"), true)
      case ("open", "signed_in"): return (L("Ready to hand back"), false)
      case ("open", _): return (L("Waiting for you"), false)
      default: break
      }
    }
    switch model.status {
    case "resolved": return (card["chatAnswer"] == .null ? L("Answered") : L("Answered in chat"), false)
    case "cancelled": return (card["chatAnswer"] == .null ? L("Cancelled") : L("Closed in chat"), false)
    case "expired": return (L("Expired"), true)
    default: return (L("Waiting for an answer"), false)
    }
  }

  private var portraitOutcome: String? {
    switch card["portrait"]["outcome"].text {
    case "pending": L("Generating your avatar…")
    case "saved": L("Avatar saved.")
    case "default": L("The default icon is in use.")
    case "failed": L("Couldn’t generate the avatar. Ask the agent to try again.")
    case "superseded": L("A newer avatar choice replaced this one.")
    default: nil
    }
  }

  private var title: String {
    guard model.isPortrait else { return card["title"].text }
    let name = card["portrait"]["targetName"].text
    return card["portrait"]["self"].yes
      ? L("What would you like me to look like?") : String(format: L("What should %@ look like?"), name)
  }

  private func actionLabel(_ action: ChatValue) -> String {
    guard model.isPortrait else { return action.label }
    return action["submits"].yes ? L("Generate avatar") : L("Use default")
  }

  @ViewBuilder private var receipt: some View {
    let resolved = card["chatAnswer"] == .null ? card["resolution"] : card["chatAnswer"]
    let waitingFor = card["waitingFor"].items.map(\.text).joined(separator: ", ")
    VStack(alignment: .leading, spacing: 3) {
      if let portraitOutcome { Text(portraitOutcome) }
      if model.isOpen, card["action"].text == "none", !waitingFor.isEmpty {
        Text(String(format: L("Waiting for %@"), waitingFor))
      }
      if resolved != .null, portraitOutcome == nil {
        HStack {
          if !resolved["actionLabel"].text.isEmpty { Text(resolved["actionLabel"].text) }
          if !resolved["byName"].text.isEmpty { Text(resolved["byName"].text) }
          if let time = chatDate(resolved["at"].text) { Text(time, style: .time) }
        }
      }
    }.font(.caption).foregroundStyle(palette.textMuted)
  }

  @ViewBuilder private var buttons: some View {
    if model.canRespond {
      if model.login != .null {
        NativeCardButton(
          title: L("Open computer"), prominent: model.signInState != "signed_in", disabled: busy,
          action: openComputer)
      }
      let quick = model.quickAction
      ForEach(Array(model.actions.enumerated()), id: \.offset) { _, action in
        if action != quick {
          let danger = action["style"].text == "danger"
          let unchosen = action["submits"].yes && model.isPortrait && form.values["portraitStyle"] == nil
          let preparedCaption = action["preparedCaption"].text
          VStack(alignment: .leading, spacing: 2) {
            NativeCardButton(
              title: actionLabel(action), role: danger ? .destructive : nil, prominent: prominent(action),
              disabled: busy || unchosen
            ) { if danger { confirm = action } else { press(action) } }
            if !preparedCaption.isEmpty {
              Text(preparedCaption).font(.caption2).foregroundStyle(palette.textMuted)
            }
          }
        }
      }
    }
  }

  /// A sign-in card's Done becomes the lead action once the person has signed in.
  private func prominent(_ action: ChatValue) -> Bool {
    if model.login != .null { return model.signInState == "signed_in" && action["style"].text == "primary" }
    return action["style"].text == "primary"
  }

  var body: some View {
    Group {
      if model.hidden {
        LoadStandIn()
      } else if card["supportReport"] != .null {
        NativeSupportReportCard(api: api, card: card, navigate: navigate, reload: load)
      } else {
        NativeCardPanel {
          if card == .null, problem == nil { ProgressView() }
          // The message's own words stand in for a card that cannot be read.
          if card == .null, problem != nil, !message["content"].text.isEmpty {
            ChatMarkdown(text: message["content"].text)
          }
          if card != .null { cardBody }
          if let problem {
            NativeCardProblem(
              message: problem, retry: { Task { await load() } })
          }
        }
      }
    }
    .task(id: id + "/" + revisions.revision(id)) { await load() }
    // A portrait being made announces nothing when it is done, so the card asks until it is.
    .task(id: card["portrait"]["outcome"].text == "pending" && scenePhase == .active) {
      guard scenePhase == .active else { return }
      while card["portrait"]["outcome"].text == "pending" {
        do { try await Task.sleep(for: .seconds(3)) } catch { return }
        await load()
      }
    }
    .onChange(of: scenePhase) { _, phase in
      // Coming back from the browser or another screen: the card may have been answered or signed in meanwhile.
      if phase == .active, card != .null { Task { await load() } }
    }
    .onDisappear { form.secrets = [:] }
    .background {
      if let review {
        Color.clear
          .modifier(NativeExecutorReviewSheet(api: api, review: review) {
            self.review = nil
            Task { await load() }
          })
          .id(review.press)
      }
    }
    .confirmationDialog(
      confirm?.label ?? "",
      isPresented: Binding(get: { confirm != nil }, set: { if !$0 { confirm = nil } }),
      presenting: confirm
    ) { action in
      Button(action.label, role: .destructive) { press(action) }
    }
  }

  @ViewBuilder private var cardBody: some View {
    if !card["message"].text.isEmpty { ChatMarkdown(text: card["message"].text) }
    HStack(alignment: .firstTextBaseline) {
      if !card["service"]["label"].text.isEmpty {
        Text(card["service"]["label"].text).font(.caption).foregroundStyle(palette.textMuted)
      }
      Spacer()
      if let pill { NativeCardStatus(text: pill.text, warning: pill.warning) }
    }
    Text(title).font(.headline)
    if !card["subtitle"].text.isEmpty {
      Text(card["subtitle"].text).font(.subheadline).foregroundStyle(palette.textMuted)
    }
    if model.login != .null, model.isOpen {
      NativeSignInPanel(login: model.login, agent: agentName)
    }
    ForEach(Array(model.blocks.enumerated()), id: \.offset) { _, field in
      if model.shown(field, form) {
        NativeCardBlockView(
          api: api, model: model, agent: agentName, field: field, form: $form, issues: issues,
          disabled: !allowed,
          answerQuickly: { next in if let quick = model.quickAction { press(quick, using: next) } },
          navigate: navigate)
      }
    }
    receipt
    if busy { ProgressView() }
    buttons
  }
}
