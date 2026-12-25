import NessieUI
import SwiftUI

/// A program that signs in through the browser, such as ChatGPT or Claude: the decision, then the further teams,
/// then the way back to it. The server keeps the steps, so closing this never loses them.
struct AdvancedAuthorizeProgram: View {
  let session: AdminSession
  let request: String
  let close: () -> Void
  @StateObject private var actions = AdvancedActions()
  @StateObject private var consent = AdvancedConsent()
  @State private var returning: String?
  @State private var mailVersion = 0

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let returning {
        AdvancedNotice(adminText("settings.pairedAgents.returnSent"), tone: .success)
        AdvancedButton(
          adminText("settings.pairedAgents.openCallback", ["host": URL(string: returning)?.host ?? returning])
        ) { session.openExternal(returning) }
        done
      } else {
        AdvancedRead(
          key: "authorization-" + request, version: actions.version,
          failure: adminText("settings.pairedAgents.invalidAuthorization"),
          load: {
            let path = advancedPath(AdvancedProgramRules.base + "authorization", [("request", request)])
            let answer = try await session.get(path)
            if consent.request.advancedIsNull { consent.ask(answer) }
            return answer
          },
          content: { answer in
            if answer["progress"].advancedIsNull { decision } else { steps(answer) }
          })
      }
    }
  }

  private var done: some View {
    AdvancedButton(adminText("settings.pairedAgents.done"), action: close)
  }

  @ViewBuilder private var decision: some View {
    AdvancedText(adminText("settings.pairedAgents.authorizeDescription"))
    AdvancedConsentControls(session: session, consent: consent, busy: actions.busy != nil)
    AdvancedOutcome(actions: actions)
    AdvancedConsentDecision(
      session: session, consent: consent, busy: actions.busy != nil, decide: { decide($0) })
    done
  }

  private func decide(_ approve: Bool) {
    var body = consent.decision(approve, viewer: session.viewer)
    body["requestId"] = request
    write("decide") { [body] in
      let answer = try await session.post(AdvancedProgramRules.base + "authorization/decide", body)
      if let address = answer["redirectTo"].text.advancedFilled {
        leave(address)
      } else if answer["remaining"].items.isEmpty {
        throw ChatFailure(message: "", status: 0)
      } else {
        consent.mailboxes = []
        actions.refresh()
      }
    }
  }

  /// Every team the approval still reaches is added in that team's own session, with its own mailbox choice.
  @ViewBuilder private func steps(_ answer: ChatValue) -> some View {
    let progress = answer["progress"]
    let remaining = progress["remaining"].items
    let mail = progress["mailRead"].yes
    NessieSection(adminText("settings.pairedAgents.addingTeams", ["client": answer["clientName"].text])) {
      ForEach(progress["recorded"].items.map { AdvancedKeyed(id: $0.id, item: $0) }) { team in
        NessieListRow(
          team.item["name"].text,
          accessory: .pill(adminText("settings.pairedAgents.teamAdded"), tone: .success))
      }
      ForEach(remaining.map { AdvancedKeyed(id: $0["teamRef"].text, item: $0) }) { team in
        NessieListRow(label(team.item), accessory: .value(adminText("settings.pairedAgents.teamWaiting")))
      }
    }
    if remaining.isEmpty {
      AdvancedOutcome(actions: actions)
      AdvancedButton(
        adminText("settings.pairedAgents.done"), variant: .primary, loading: actions.busy == "finish"
      ) { finish("finish") }
    } else if remaining.contains(where: { isHere($0) }) {
      if mail {
        AdvancedMailChoices(
          session: session, request: request, chosen: $consent.mailboxes, busy: actions.busy != nil,
          version: mailVersion)
      }
      AdvancedOutcome(actions: actions)
      AdvancedButton(addition(mail), variant: .primary, loading: actions.busy == "add") {
        add(mail ? ["mailboxSelections": Array(consent.mailboxes)] : [:], as: "add")
      }
    } else if let next = remaining.first {
      waiting(next, everywhere: answer["allTeams"].yes || consent.allTeams)
    }
    if !remaining.isEmpty {
      AdvancedButton(
        adminText("settings.pairedAgents.cancelConnecting"), variant: .plain, loading: actions.busy == "cancel"
      ) { finish("cancel") }
    }
  }

  private func addition(_ mail: Bool) -> String {
    guard mail else {
      return adminText("settings.pairedAgents.addTeam", ["team": AdvancedTeam.currentName(session.viewer)])
    }
    return consent.mailboxes.isEmpty
      ? adminText("settings.pairedAgents.mail.addTeamWithoutMail")
      : adminText("settings.pairedAgents.mail.addTeamWithMail")
  }

  @ViewBuilder private func waiting(_ next: ChatValue, everywhere: Bool) -> some View {
    let name = label(next)
    if let team = team(next) {
      AdvancedText(adminText("settings.pairedAgents.teamsDetail"))
      AdvancedOutcome(actions: actions)
      AdvancedButton(adminText("settings.pairedAgents.addTeam", ["team": name]), variant: .primary) {
        session.switchTeam(team.id)
      }
    } else {
      AdvancedNotice(adminText("settings.pairedAgents.teamBlocked", ["team": name]), tone: .danger)
      AdvancedOutcome(actions: actions)
    }
    AdvancedButton(
      everywhere
        ? adminText("settings.pairedAgents.skipTeamMail", ["team": name])
        : adminText("settings.pairedAgents.continueWithout", ["team": name]),
      loading: actions.busy == "skip"
    ) { add(["skip": next["teamRef"].text], as: "skip") }
  }

  private func team(_ pending: ChatValue) -> AdvancedTeam? {
    AdvancedTeam.all(session.viewer).first {
      $0.id == pending["teamRef"].text && $0.organizationID == pending["organizationRef"].text
    }
  }

  private func label(_ pending: ChatValue) -> String { team(pending)?.label ?? pending["teamRef"].text }

  private func isHere(_ pending: ChatValue) -> Bool {
    guard let here = AdvancedTeam.current(session.viewer) else { return false }
    let reference = pending["teamRef"].text
    return (reference == here.id || reference == session.viewer.teamID)
      && pending["organizationRef"].text == here.organizationID
  }

  private func add(_ fields: [String: Any], as id: String) {
    var body = fields
    body["requestId"] = request
    write(id) { [body] in
      try await session.post(AdvancedProgramRules.base + "authorization/teams", body)
      consent.mailboxes = []
      actions.refresh()
    }
  }

  private func finish(_ id: String) {
    write(id) {
      let answer = try await session.post(
        AdvancedProgramRules.base + "authorization/" + id, ["requestId": request])
      guard let address = answer["redirectTo"].text.advancedFilled else {
        throw ChatFailure(message: "", status: 0)
      }
      leave(address)
    }
  }

  private func leave(_ address: String) {
    returning = address
    session.openExternal(address)
  }

  /// Mailbox choices are signed for a while; refused ones are read again before the next try.
  private func write(_ id: String, _ work: @escaping @MainActor () async throws -> Void) {
    actions.run(
      id, saying: adminText("settings.pairedAgents.decisionFailed"),
      recover: { error in
        if (error as? ChatFailure)?.code == "MAILBOX_SELECTION_INVALID" {
          consent.mailboxes = []
          mailVersion += 1
        }
        return nil
      }, work: work)
  }
}
