import AuthenticationServices
import NessieUI
import SwiftUI

/// The person's own email and calendar accounts: which are connected, and the provider's own
/// consent to connect one, sign in again, or allow the calendar again. Consent is asked in the
/// system's sign-in sheet and never inside the app (`FamilyConsent`).
struct FamilyAccounts: View {
  /// Mail and the calendar together, in one consent: what the family needs from an account.
  static let wholeAsk = [
    "google": ["gmail.read", "meet.create", "calendar.read", "calendar.write"],
    "microsoft": ["mail.read", "calendar.read", "calendar.write"]
  ]

  let api: ChatAPI
  /// `me.connections` or `setup.email`: whose words the rows speak.
  var setup = false
  /// Told whenever the accounts were read: whether one is connected.
  var connected: (Bool) -> Void = { _ in }

  @Environment(\.webAuthenticationSession) private var browser
  @State private var accounts: [ChatValue]?
  @State private var offered: [String] = []
  /// Mail and the calendar together, without what this installation has not had approved.
  @State private var wholeAsk: [String: [String]] = [:]
  @State private var loadFailed = false
  @State private var working = false
  @State private var failure: String?

  var body: some View {
    Group {
      if loadFailed {
        NessieErrorState(
          familyText(setup ? "setup.email.loadFailed" : "me.connections.loadFailed"), layout: .inline
        ) { Task { await load() } }
      } else if let accounts {
        ForEach(accounts, id: \.id) { account in row(account) }
        // Words and buttons share one block, so no hairline falls between two buttons.
        if !offered.isEmpty || setup || accounts.isEmpty {
          VStack(alignment: .leading, spacing: NessieSpace.s12) {
            if accounts.isEmpty, !setup {
              Text(familyText(offered.isEmpty ? "me.connections.noProvider" : "me.connections.none"))
                .nessieText(.body, .inkMuted)
            }
            ForEach(Array(offered.enumerated()), id: \.element) { index, provider in
              NessieButton(
                familyText((setup ? "setup.email.connectNamed" : "me.connections.connect." + provider), [
                  "name": familyText("setup.email." + provider + ".name")
                ]),
                icon: .mail, variant: index == 0 && accounts.isEmpty ? .primary : .secondary, fullWidth: true,
                isLoading: working
              ) { ask(provider, capabilities: setup ? wholeAsk[provider] : nil) }
            }
            if setup, offered.isEmpty { Text(familyText("setup.email.notHere")).nessieText(.body, .inkMuted) }
          }
          .familyCardBlock()
        }
      } else {
        NessieSpinner(familyText("me.connections.loading"))
      }
      if let failure { FamilyRefusalLine(text: failure, inCard: true) }
    }
    .disabled(working)
    .task { await load() }
  }

  /// The account still signs in, but its provider stopped letting Nessie read its calendar.
  private static func calendarRefused(_ account: ChatValue) -> Bool {
    account["status"].text == "active" && account["healthReason"].text == "calendar_not_allowed"
  }

  private func row(_ account: ChatValue) -> some View {
    let provider = account["provider"].text
    let refused = Self.calendarRefused(account)
    let line = account["status"].text != "active" ? familyText("me.connections.needsSignIn")
      : refused ? familyText("me.connections.calendarRefused")
      : familyText("me.connections.connected." + provider)
    return NessieRowLayout {
      NessieIcon(.mail, role: .inkSubtle)
    } content: {
      VStack(alignment: .leading, spacing: NessieSpace.s2) {
        Text(account["externalUserId"].text).nessieText(.body, .ink)
        Text(line).nessieText(.footnote, .inkMuted)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    } trailing: {
      if account["status"].text == "needs_reauthorization" {
        NessieButton(familyText("me.connections.signInAgain"), size: .compact) { ask(provider, id: account.id) }
      } else if refused {
        NessieButton(familyText("me.connections.allowCalendar"), size: .compact) {
          ask(provider, id: account.id, capabilities: ["calendar.read"])
        }
      }
    }
  }

  private func ask(_ provider: String, id: String? = nil, capabilities: [String]? = nil) {
    guard !working else { return }
    working = true
    failure = nil
    Task { @MainActor in
      defer { working = false }
      do {
        guard try await FamilyConsent.connect(
          api, browser: browser, provider: provider, connectionID: id, capabilities: capabilities)
        else { return }
        await load()
      } catch {
        guard api.isActive else { return }
        failure = familyText(setup ? "setup.email.notConnected" : "me.connections.startFailed")
      }
    }
  }

  @MainActor private func load() async {
    async let providers = try? api.get("/api/v1/comms/providers")
    let read = try? await api.get("/api/v1/comms/connections")
    let known = await providers
    guard !Task.isCancelled, api.isActive else { return }
    guard let read else {
      loadFailed = accounts == nil
      return
    }
    loadFailed = false
    let mine = read["connections"].items.filter {
      FamilyConsent.providers.contains($0["provider"].text) && $0["status"].text != "disconnected"
    }
    accounts = mine
    offered = FamilyConsent.providers.filter { provider in
      known?["providers"].items.contains { $0["provider"].text == provider && $0["available"].yes } == true
    }
    wholeAsk = Dictionary(uniqueKeysWithValues: Self.wholeAsk.map { provider, wanted in
      (provider, wanted.filter { ClientsConnections.approved(known ?? .null, provider, $0) })
    })
    connected(!mine.isEmpty)
  }
}

/// What the family sees of the person's calendar, from the most shown to the least. It saves
/// when it is pressed and is always the person's own.
struct FamilyCalendarSharing: View {
  static let choices = ["guests", "everything", "busy", "nothing"]

  /// `me.sharing` or `setup.sharing`.
  let words: String
  /// What is stored; empty when the person has not chosen, which reads as only busy.
  let stored: String
  var footer: String?
  let save: (String) async -> Void

  var body: some View {
    let value = Self.choices.contains(stored) ? stored : "busy"
    NessieSection(familyText(words + ".title"), footer: footer) {
      ForEach(Self.choices, id: \.self) { choice in
        NessieChoiceRow(
          familyText(words + "." + choice), detail: familyText(words + "." + choice + "Help"),
          isSelected: value == choice
        ) { Task { await save(choice) } }
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.calendarSharing")
  }
}

/// The Me page's own email and calendar: the accounts, then what the family sees.
struct FamilyMeConnections: View {
  let api: ChatAPI
  let visibility: String
  let save: (String) async -> Void

  var body: some View {
    NessieSection(familyText("me.connections.title")) {
      FamilyAccounts(api: api)
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.me.connections")
    FamilyCalendarSharing(words: "me.sharing", stored: visibility, save: save)
  }
}
