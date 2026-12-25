import NessieUI
import SwiftUI

/// The browser an agent signs in with: whose account it runs on, what it is signed in to, and the two things a
/// person may do about it.
struct ChannelBrowserSettings: View {
  let api: ChatAPI
  let agent: ChatValue
  let thread: String
  /// Whether this conversation may bring Chrome sign-ins in; a dashboard conversation may not.
  let allowsImport: Bool
  let changed: () async -> Void

  @State private var read: ChatValue?
  @State private var failed = false
  @State private var askReset = false
  @State private var importing = false
  @State private var resetting = false
  @State private var problem: String?

  private var path: String { "/api/v1/executors/agents/" + agent.id + "/browser" }
  private var row: ChatValue? {
    guard let browser = read?["browser"], browser != .null else { return nil }
    return browser
  }
  /// Before the team browser exists there is no row to ask; an ordinary team agent is the one that opens it.
  private var team: Bool {
    if let row { return row["kind"].text == "team" }
    return agent["visibility"].text != "private" && !agent["systemManaged"].yes
  }

  var body: some View {
    NessieCard {
      if let row {
        details(row)
      } else if read != nil {
        Text(team
          ? L("This team has no shared browser yet. It is created the first time one of the team’s agents — or "
            + "you — opens it, and it keeps its sign-ins between runs.")
          : L("You have no personal browser in this team yet. It is created the first time you, or one of your "
            + "agents in your private conversation with it, opens it, and it keeps your sign-ins between runs."))
          .nessieText(.label, .inkMuted)
      } else if failed {
        Text(L("Couldn’t load this agent’s browser.")).nessieText(.label, .inkMuted)
        NessieButton(L("Try again"), size: .compact) { Task { await load() } }
      } else {
        NessieSpinner(L("Loading…"))
      }
      if let problem { NessieNotice(problem, tone: .danger) }
    }
    .task(id: agent.id) { await load() }
    .confirmationDialog(
      team ? L("Reset the team browser?") : L("Reset this agent’s browser?"), isPresented: $askReset,
      titleVisibility: .visible
    ) {
      Button(L("Sign out & reset"), role: .destructive) { Task { await reset() } }
    } message: {
      Text(team
        ? L("Every sign-in in the team browser is cleared for every agent of this team, and their saved tabs go "
          + "with it. The agents will have to be signed in again before they can reach those services.")
        : L("Every sign-in in this browser is cleared, including ones other people added. The agent will have "
          + "to be signed in again before it can reach those services."))
    }
    .modifier(ChannelBrowserCookieImport(api: api, agent: agent, thread: thread, isPresented: $importing))
  }

  @ViewBuilder private func details(_ row: ChatValue) -> some View {
    Text(team
      ? L("This is the team browser: every agent in this team uses it and its sign-ins, each in its own tabs.")
      : L("This is your personal browser in this team: your personal agents and the global agents use it and "
        + "your sign-ins, only in your private conversations with them, each in its own tabs."))
      .nessieText(.label, .ink)
    Text(account(row["connectionScope"].text) + " " + lastUsed(row["lastUsedAt"].text))
      .nessieText(.caption, .inkMuted)
    if row["inUse"].yes { NessiePill(L("Open now"), tone: .success) }
    if row["loginStatus"].text == "legacy_team_human" {
      NessieNotice(
        L("This team browser is private until it is reset.") + " "
          + L("It holds a sign-in nobody confirmed for the whole team. Its pages cannot be opened or viewed. "
            + "Reset it to start the team browser over."), tone: .danger)
    } else if row["logins"].items.isEmpty {
      Text(team
        ? L("Not signed in to anything.")
        : L("Not signed in to anything. When it needs a sign-in it will ask in chat, and you type into the "
          + "browser yourself."))
        .nessieText(.label, .inkMuted)
    } else {
      Text(L("Signed in to")).nessieText(.caption, .inkMuted)
      ForEach(row["logins"].items, id: \.id) { login in
        VStack(alignment: .leading, spacing: NessieSpace.s2) {
          Text(login["serviceHint"].text).nessieText(.label, .ink)
          Text(signedInBy(login)).nessieText(.caption, .inkMuted)
        }
      }
    }
    if allowsImport && agent["visibility"].text == "private" && agent["browserEnabled"].yes {
      NessieButton(L("Import selected Chrome sign-ins"), size: .compact) { importing = true }
        .disabled(row["inUse"].yes)
    }
    NessieButton(L("Sign out & reset"), size: .compact, destructive: true, isLoading: resetting) { askReset = true }
      .disabled(row["inUse"].yes)
    Text(row["inUse"].yes
      ? L("The browser is open right now. Close it first.")
      : L("Clears every sign-in at once and starts the browser over. It does not sign the services themselves "
        + "out: to do that fully, use each service’s own security page."))
      .nessieText(.caption, .inkMuted)
  }

  private func account(_ scope: String) -> String {
    switch scope {
    case "platform": return L("Nessie supplies the cloud browser account.")
    case "organization": return L("Runs on the company Browserbase account.")
    default: return L("Runs on its owner’s personal Browserbase account.")
    }
  }

  private func lastUsed(_ raw: String) -> String {
    guard let at = chatDate(raw) else { return L("Never used yet.") }
    return String(format: L("Last used %@."), at.formatted(date: .abbreviated, time: .omitted))
  }

  private func signedInBy(_ login: ChatValue) -> String {
    let name = login["signedInByName"].text.isEmpty ? L("Someone") : login["signedInByName"].text
    guard let at = chatDate(login["createdAt"].text) else { return name }
    return name + " · " + at.formatted(date: .abbreviated, time: .omitted)
  }

  private func load() async {
    failed = false
    do {
      let next = try await api.get(path)
      if !Task.isCancelled { read = next }
    } catch {
      if chatAccessLost(error) { read = nil }
      if !Task.isCancelled && read == nil { failed = true }
    }
  }

  private func reset() async {
    resetting = true
    problem = nil
    defer { resetting = false }
    do {
      _ = try await api.get(path + "/reset", "POST", [:])
      await load()
      await changed()
    } catch {
      problem = L("Couldn’t reset the browser.")
    }
  }
}

/// What a person's own chosen browser is for and who it is shared with, and, for a saved one, how a sign-in
/// saved there is removed.
struct ChannelBrowserDirectNotes: View {
  let api: ChatAPI
  let thread: String
  /// `personal`, `team` or `private`.
  let kind: String
  /// The chosen browser as the conversation's direct read states it.
  let rest: ChatValue
  let changed: () async -> Void

  @State private var askReset = false
  @State private var resetting = false
  @State private var problem: String?

  private var team: Bool { kind == "team" }

  private var about: String {
    switch kind {
    case "team":
      return L("The team browser. Sites you sign in to here are shared with the whole team: every agent of this "
        + "team can use them.")
    case "private":
      return L("A private window for a site you do not trust. Nothing is saved: no sign-ins and no tabs.")
    default:
      return L("Your personal browser. Sites you sign in to here stay signed in for your Personal Assistant and "
        + "your personal agents in your private conversations in this team, and for nobody else.")
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      Text(about).nessieText(.label, .inkMuted)
      if kind != "private" && rest["hasBrowser"].yes {
        NessieButton(L("Sign out & reset"), size: .compact, destructive: true, isLoading: resetting) {
          askReset = true
        }
        .disabled(!rest["canReset"].yes)
        Text(team
          ? L("The team browser can be reset by anyone who signed it in, or by an organisation owner or admin.")
          : L("Only you can reset your personal browser."))
          .nessieText(.caption, .inkMuted)
      }
      if let problem { NessieNotice(problem, tone: .danger) }
    }
    .confirmationDialog(
      team ? L("Reset the team browser?") : L("Reset your personal browser?"), isPresented: $askReset,
      titleVisibility: .visible
    ) {
      Button(L("Sign out & reset"), role: .destructive) { Task { await reset() } }
    } message: {
      Text(team
        ? L("Every sign-in in the team browser is cleared for every agent of this team, and their saved tabs go "
          + "with it. The agents will have to be signed in again before they can reach those services.")
        : L("Every sign-in in your personal browser is cleared, and your saved tabs go with it. Your agents "
          + "will need you to sign in again before they can reach those services."))
    }
  }

  private func reset() async {
    resetting = true
    problem = nil
    defer { resetting = false }
    do {
      _ = try await api.get(
        "/api/v1/executors/threads/" + thread + "/browser/direct/reset", "POST", ["session": kind])
      await changed()
    } catch {
      problem = L("Couldn’t reset the browser.")
    }
  }
}
