import NessieUI
import SwiftUI

/// The conversation's cloud browser: the live one with its picture and controls, or the tabs it was left on.
/// An agent room shows that agent's browser; a person's own direct message shows theirs.
struct ChannelBrowserTool: View {
  let api: ChatAPI
  let channel: ChatValue
  let thread: String
  /// The agent whose browser this is; nil for the person's own.
  let agent: ChatValue?
  /// Whether this conversation has a browser at all.
  let available: Bool
  /// The address it was opened with: `?handoff=<card>` from a sign-in card, `?session=` from a saved sign-in.
  let path: String
  let navigate: (String) -> Void

  @State private var sessions: [ChatValue]?
  @State private var selected = ""
  @State private var claim = ""
  @State private var rest: ChatValue = .null
  @State private var choice: String? = "personal"
  @State private var handoff: ChatValue = .null
  @State private var opening = false
  @State private var handedOff = false
  @State private var failure: String?
  @State private var billing = false
  @State private var importing = false

  /// The browser a conversation offers: its one tool agent's, or the person's own in a direct message to themselves.
  /// Nil when it offers none; `agent` is nil for the person's own.
  static func doorway(
    api: ChatAPI, channel: ChatValue, agents: [ChatValue], mapped: ChatValue?
  ) -> (agent: ChatValue?, thread: String)? {
    let bound = agents.filter { $0.servesChannel(channel.id) }
    let single = mapped ?? (bound.count == 1 ? bound.first : nil)
    let ownDirectMessage = bound.isEmpty && channel["type"].text == "dm" && !channel["isGroupDm"].yes
      && channel["systemChannelType"].text.isEmpty && channel["dmUserId"].text == api.userID
    let offered = single?["browserEnabled"].yes == true
    let thread = channel["defaultThreadId"].text
    guard !thread.isEmpty, offered || ownDirectMessage else { return nil }
    return (offered ? single : nil, thread)
  }

  static func of(
    api: ChatAPI, channel: ChatValue, directory: ChatDirectory, path: String, navigate: @escaping (String) -> Void
  ) -> ChannelBrowserTool {
    let found = doorway(
      api: api, channel: channel, agents: directory.agents, mapped: directory.agent(for: channel))
    return ChannelBrowserTool(
      api: api, channel: channel, thread: found?.thread ?? "", agent: found?.agent, available: found != nil,
      path: path, navigate: navigate)
  }

  private var kind: String { choice ?? "personal" }
  private var card: String { ChatPath.query(path, "handoff").flatMap { UUID(uuidString: $0)?.uuidString } ?? "" }
  private var owned: [ChatValue] {
    (sessions ?? []).filter { $0["agentId"].text == (agent?.id ?? "") }
  }
  private var shown: ChatValue? {
    (sessions ?? []).first { $0.id == selected } ?? owned.first ?? sessions?.first
  }
  private var root: String { "/api/v1/executors/threads/" + thread }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      if !available {
        Text(L("This conversation has no browser.")).nessieText(.body, .inkMuted).padding(NessieSpace.s16)
      } else {
        signInBanner
        if let failure { resumeFailure(failure) }
        if sessions == nil {
          NessieSpinner(L("Connecting to the browser…"))
        } else {
          picker
          if let shown {
            ChannelBrowserViewer(
              api: api, session: shown.id, thread: thread, claim: claim == shown.id,
              takeRequested: ChatPath.query(path, "take") == shown.id,
              handBackTo: card.isEmpty ? "" : agent?["name"].text ?? ""
            ) {
              selected = ""
              Task { await load() }
            }
            .id(shown.id)
          } else {
            resting
          }
        }
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    .task(id: thread + path) {
      guard available else { return }
      if let named = ChatPath.query(path, "session"), ["personal", "team", "private"].contains(named) {
        choice = named
      }
      if let taken = ChatPath.query(path, "take") { selected = taken }
      while !Task.isCancelled && api.isActive {
        await load()
        await arrive()
        do { try await Task.sleep(for: .seconds(5)) } catch { return }
      }
    }
  }

  private var picker: some View {
    Group {
      if (sessions?.count ?? 0) > 1 {
        VStack(alignment: .leading, spacing: NessieSpace.s4) {
          Text(L("Open browsers")).nessieText(.caption, .inkMuted)
          ScrollView(.horizontal, showsIndicators: false) {
            HStack {
              ForEach(sessions ?? [], id: \.id) { session in
                NessieButton(
                  session["agentName"].text.isEmpty ? L("Your browser") : session["agentName"].text,
                  variant: session.id == shown?.id ? .tinted : .plain, size: .compact
                ) { selected = session.id }
              }
            }
          }
        }.padding(.horizontal, NessieSpace.s12)
      }
    }
  }

  @ViewBuilder private var signInBanner: some View {
    let sites = handoff["browserLogin"]["sites"].items.map { $0["label"].text }.filter { !$0.isEmpty }
    if !sites.isEmpty, let agent {
      NessieNotice(
        String(format: L("Sign in to: %@"), ListFormatter.localizedString(byJoining: sites)) + " "
          + String(format: L("When you are done, hand the computer back to %@."), agent["name"].text))
        .padding(.horizontal, NessieSpace.s12)
    }
  }

  private func resumeFailure(_ message: String) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieNotice(message, tone: .danger)
      if billing { NessieButton(L("Open Billing"), size: .compact) { navigate("/admin/billing") } }
    }.padding(.horizontal, NessieSpace.s12)
  }

  private var resting: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: NessieSpace.s12) {
        if agent == nil {
          NessieFormField(L("Which browser to open")) {
            NessieSelect(
              L("Which browser to open"), selection: $choice,
              options: [
                NessieOption("personal", L("Personal")), NessieOption("team", L("Team")),
                NessieOption("private", L("Private")),
              ])
          }
        }
        if rest["quarantined"].yes {
          NessieNotice(
            L("This team browser holds a sign-in nobody confirmed for the whole team, so its pages stay private. "
              + "Reset it below before opening it."), tone: .warning)
        } else if rest != .null, rest["tabs"].items.isEmpty {
          Text(L("No browser is open in this conversation.")).nessieText(.label, .inkMuted)
        }
        if rest != .null {
          ChannelBrowserResting(
            rest: rest, open: rest["quarantined"].yes || opening ? nil : { Task { await open() } })
        }
        if rest != .null, !rest["quarantined"].yes {
          NessieButton(opening ? L("Opening…") : L("Open browser"), variant: .primary, isLoading: opening) {
            Task { await open() }
          }
        }
        settings
      }
      .padding(NessieSpace.s16)
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .task(id: (agent?.id ?? "") + kind) {
      rest = .null
      await loadRest()
    }
  }

  /// What may be done with the browser besides opening it: a person's own has its notes and reset, an agent's its
  /// sign-ins. A system agent has no browser of its own to manage, only the Chrome import.
  @ViewBuilder private var settings: some View {
    let allowsImport = channel["dashboardId"].text.isEmpty
    if let agent {
      if !agent["systemManaged"].yes {
        ChannelBrowserSettings(
          api: api, agent: agent, thread: thread, allowsImport: allowsImport, changed: loadRest)
      } else if allowsImport && agent["browserEnabled"].yes {
        NessieButton(L("Import selected Chrome sign-ins"), size: .compact) { importing = true }
          .modifier(ChannelBrowserCookieImport(api: api, agent: agent, thread: thread, isPresented: $importing))
      }
    } else if rest != .null {
      ChannelBrowserDirectNotes(api: api, thread: thread, kind: kind, rest: rest, changed: loadRest)
        .id(kind)
    }
  }

  private func load() async {
    do {
      let read = try await api.get(root + "/browser-sessions?active=1")
      guard api.isActive, !Task.isCancelled else { return }
      sessions = read["sessions"].items
    } catch {
      // The last list stays up; the next read replaces it.
      if !Task.isCancelled, sessions == nil { sessions = [] }
    }
  }

  private func loadRest() async {
    let url = agent.map { root + "/agents/" + $0.id + "/browser/tabs" }
      ?? root + "/browser/direct?session=" + kind
    do {
      let read = try await api.get(url)
      if !Task.isCancelled { rest = read }
    } catch {
      if !Task.isCancelled { failure = L("Couldn’t open the browser.") }
    }
  }

  /// A sign-in card asks for the browser once: bring it back when nothing is running, else claim the running one.
  private func arrive() async {
    guard !handedOff, !card.isEmpty, agent != nil, sessions != nil else { return }
    handedOff = true
    do {
      let read = try await api.get("/api/v1/agents/agent-cards/" + card)
      guard read["status"].text == "open", !read["browserLogin"]["sites"].items.isEmpty else { return }
      handoff = read
      if let running = owned.first {
        claim = running.id
        selected = running.id
      } else {
        await open()
      }
    } catch {
      // Without the card this is an ordinary browser view, which already offers every control.
      return
    }
  }

  private func open() async {
    guard !opening else { return }
    opening = true
    failure = nil
    billing = false
    defer { opening = false }
    do {
      let resumed: ChatValue
      if let agent {
        resumed = try await api.get(root + "/agents/" + agent.id + "/browser/resume", "POST", [:])
      } else {
        resumed = try await api.get(root + "/browser/direct/resume", "POST", ["session": kind])
      }
      claim = resumed["sessionId"].text
      selected = claim
      await load()
    } catch {
      let code = (error as? ChatFailure)?.code ?? ""
      billing = [
        "BILLING_ACCESS_REQUIRED", "CLOUD_BROWSER_BILLING_PAYMENT_REQUIRED", "CLOUD_BROWSER_INSUFFICIENT_CREDITS",
        "CLOUD_BROWSER_BUDGET_EXCEEDED",
      ].contains(code)
      failure = ChannelBrowserTool.sentence(code, direct: agent == nil)
    }
  }

  private static func sentence(_ code: String, direct: Bool) -> String {
    switch code {
    case "CLOUD_BROWSER_NO_CONNECTION":
      return L("A Nessie instance superuser must set up Cloud browsers before this browser can open.")
    case "AUTH_FAILED":
      return L("Ask a Nessie instance superuser to repair the shared browser connection.")
    case "SESSION_ALREADY_OPEN", "CLOUD_BROWSER_SESSION_ALREADY_OPEN":
      return direct
        ? L("Your browser is already open here, or it is starting or stopping. Try again in a moment.")
        : L("This agent is already using this browser, or it is starting or stopping. Try again in a moment.")
    case "AGENT_BROWSER_QUARANTINED":
      return L("This team browser holds a sign-in nobody confirmed for the whole team, so its pages stay private. "
        + "Reset it below before opening it.")
    case "CLOUD_BROWSER_CAPACITY": return L("All of this team’s browsers are in use. Close one and try again.")
    case "AGENT_BROWSER_SIGNED_IN_BY_OTHERS":
      return L("This browser is signed in by someone else, so only they can open it.")
    case "CLOUD_BROWSER_UNREACHABLE":
      return L("Browserbase could not be reached. Try opening the browser again.")
    case "CLOUD_BROWSER_INSUFFICIENT_CREDITS":
      return L("There are not enough prepaid credits for this browser. Add or request credits in Billing.")
    case "CLOUD_BROWSER_BUDGET_EXCEEDED":
      return L("A spending limit blocks this browser. Review the applicable budget in Billing.")
    case "BILLING_ACCESS_REQUIRED", "CLOUD_BROWSER_BILLING_PAYMENT_REQUIRED":
      return L("Billing needs attention before this browser can open. Open Billing or contact your organisation "
        + "administrator.")
    case "CLOUD_BROWSER_BILLING_SETUP_REQUIRED":
      return L("Ask a Nessie instance superuser to review the browser tariff and billing connection in "
        + "UnlikeOtherAI.")
    case "CLOUD_BROWSER_BILLING_ACCESS_REQUIRED":
      return L("Sign in again and check that you can access the selected team.")
    case "BILLING_ACCESS_UNAVAILABLE", "CLOUD_BROWSER_BILLING_UNAVAILABLE":
      return L("Cloud browser billing is temporarily unavailable. Try again later.")
    default: return L("Couldn’t open the browser.")
    }
  }
}
