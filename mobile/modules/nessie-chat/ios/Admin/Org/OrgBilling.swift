import NessieUI
import SwiftUI

/// What every billing read and write of the organisation shares.
enum OrgBillings {
  static let base = "/api/v1/billing-platform/billing"

  /// A billing route, asked in the person's language.
  static func path(_ tail: String) -> String {
    base + tail + (tail.contains("?") ? "&" : "?") + "locale=" + orgBillingLocale()
  }

  /// A refusal UnlikeOtherAI names is said in its own words.
  static func message(_ session: AdminSession, _ error: Error) -> String {
    let code = (error as? ChatFailure)?.code ?? ""
    let named = code.isEmpty ? nil : OrgWords.optional("billing.errors.\(code)", adminText("billing.errors.\(code)"))
    return named ?? session.errorMessage(error, fallback: adminText("billing.statement.actionError"))
  }

  /// The options on screen were made for a billing state that has moved on.
  static func isStale(_ failure: ChatFailure?) -> Bool {
    ["BILLING_CONTEXT_REQUIRED", "BILLING_CONTEXT_STALE", "BILLING_CONTEXT_INVALID"].contains(failure?.code ?? "")
  }

  /// The billing state an action was offered for, sent back with it.
  static func context(_ action: ChatValue) -> [String: Any] {
    let context = action["request"]["body"]["billing_context"].text
    return context.isEmpty ? [:] : ["billing_context": context]
  }

  static func asOf(_ raw: String) -> String {
    adminText("billing.overview.asOf", ["time": OrgFormat.moment(raw)])
  }

  /// "Live billing" or "Sandbox"; nil for a mode this app does not know.
  static func mode(_ mode: String) -> String? {
    switch mode {
    case "live": return adminText("billing.overview.live")
    case "sandbox": return adminText("billing.overview.sandbox")
    default: return nil
    }
  }

  /// What a billing history says about its mode. A family has one account, so only a trial is worth a line.
  static func historyMode(_ session: AdminSession, _ mode: String) -> String? {
    session.viewer.teamInterface == "family" && mode == "live" ? nil : self.mode(mode)
  }

  /// The sentence under a billing history, about an organisation's teams. A family has none.
  static func historyIntro(_ session: AdminSession, _ words: String) -> String? {
    session.viewer.teamInterface == "family" ? nil : words
  }
}

/// Mounts `content` only for somebody UnlikeOtherAI says manages this organisation's billing.
struct OrgBillingGate<Content: View>: View {
  let session: AdminSession
  let failure: String
  let denied: String
  @ViewBuilder let content: () -> Content

  var body: some View {
    OrgLoaded(session: session, path: OrgBillings.path("/capability"), failure: failure) { answer, _ in
      if answer["data"]["canManageBilling"].yes {
        content()
      } else {
        NessieEmptyState(denied, icon: .lock)
      }
    }
  }
}

/// One part of a billing answer. Parts fail on their own, and an unconfirmed one says why instead of a figure.
struct OrgBillingPart<Content: View>: View {
  let title: String
  let part: ChatValue
  let reload: () -> Void
  @ViewBuilder let content: (ChatValue) -> Content

  var body: some View {
    if part["state"].text == "confirmed" {
      content(part["data"])
    } else {
      let unavailable = part["state"].text == "unavailable"
      NessieNotice(part["message"].text, title: title, tone: unavailable ? .danger : .warning) {
        if unavailable {
          NessieButton(adminText("billing.cycles.retry"), variant: .plain, size: .compact, action: reload)
        }
      }
      .nessiePageMargin()
    }
  }
}

/// Credits and billing: the organisation's for its managers, the team's usage for whoever may read it, and a
/// way to ask for credits for everybody else.
struct OrgBilling: View {
  let session: AdminSession
  @State private var teamOnly = false

  var body: some View {
    OrgScreen(
      session: session,
      title: teamOnly ? adminText("billing.teamUsage.title") : adminText("billing.page.creditsAndBillingTitle")
    ) {
      OrgLoaded(
        session: session, path: OrgBillings.path("/capability"), failure: adminText("billing.recovery.unavailable")
      ) { answer, _ in
        let reads = answer["data"]["canReadTeamUsage"].yes
        VStack(alignment: .leading, spacing: NessieSpace.s16) {
          if answer["data"]["canManageBilling"].yes {
            OrgBillingManager(session: session)
          } else if reads {
            OrgTeamUsage(session: session)
          } else {
            OrgAskForCredits(session: session)
          }
        }
        .onAppear { teamOnly = reads }
      }
    }
  }
}

private struct OrgAskForCredits: View {
  let session: AdminSession
  @StateObject private var action = OrgAction()
  @State private var delivered: Bool?

  var body: some View {
    OrgNote(adminText("billing.overview.managerOnly"))
    if delivered == true {
      OrgNote(adminText("billing.credits.fundingRequestDelivered"), tone: .success)
    } else {
      OrgButton(
        title: action.busy
          ? adminText("billing.credits.fundingRequestSending") : adminText("billing.credits.askForCredits"),
        primary: true, loading: action.busy, run: ask)
      if delivered == false { OrgNote(adminText("billing.credits.fundingRequestNotDelivered"), tone: .warning) }
      OrgProblem(action: action)
    }
  }

  private func ask() {
    delivered = nil
    action.run(message: { OrgBillings.message(session, $0) }) {
      delivered = try await session.post(OrgBillings.path("/credits/funding-request"))["delivered"].yes
    }
  }
}

/// What the selected team used, from UnlikeOtherAI's records.
private struct OrgTeamUsage: View {
  let session: AdminSession

  var body: some View {
    OrgLoaded(
      session: session, path: OrgBillings.path("/team-overview"), failure: adminText("billing.teamUsage.unavailable")
    ) { answer, reload in
      let data = answer["data"]
      let parts = data["sections"]
      NessieSection {
        NessieListRow(
          data["team"]["name"].text, subtitle: data["description"].text, meta: data["period"]["month"].text,
          leading: .icon(.team), subtitleLines: 6)
      }
      OrgBillingPart(
        title: adminText("billing.teamUsage.activity"), part: parts["activity"], reload: reload
      ) { activity in
        NessieSection(
          adminText("billing.teamUsage.activity"),
          footer: parts["activity"]["message"].text + " " + OrgBillings.asOf(activity["as_of"].text)
        ) {
          NessieValueRow(
            activity["recorded_calls"]["label"].text, value: activity["recorded_calls"]["display"].text)
        }
      }
      OrgBillingPart(
        title: adminText("billing.teamUsage.recorded"), part: parts["recorded_credit_usage"], reload: reload
      ) { usage in
        recorded(usage, message: parts["recorded_credit_usage"]["message"].text)
      }
      OrgBillingPart(
        title: adminText("billing.teamUsage.retained"), part: parts["retained_credits"], reload: reload
      ) { history in
        retained(history, message: parts["retained_credits"]["message"].text)
      }
    }
  }

  private func recorded(_ usage: ChatValue, message: String) -> some View {
    let sources = usage["sources"].items
    return NessieSection(
      adminText("billing.teamUsage.recorded"), footer: message + " " + OrgBillings.asOf(usage["as_of"].text)
    ) {
      if sources.isEmpty { NessieListRow(adminText("billing.teamUsage.empty")) }
      ForEach(sources, id: \.self) { source in
        let waived = source["waived_usage"]
        NessieListRow(
          source["label"].text,
          subtitle: waived["credits"].text == "0"
            ? nil : adminText("billing.teamUsage.waived") + " · " + waived["display"].text,
          accessory: .value(source["recorded_usage"]["display"].text))
      }
    }
  }

  private func retained(_ history: ChatValue, message: String) -> some View {
    let records = history["records"].items
    return NessieSection(adminText("billing.teamUsage.retained"), footer: message) {
      if records.isEmpty { NessieListRow(adminText("billing.teamUsage.empty")) }
      ForEach(records, id: \.self) { record in
        NessieListRow(
          record["label"].text, subtitle: OrgFormat.moment(record["recorded_at"].text),
          accessory: .value(record["recorded_balance"]["display"].text))
      }
    }
  }
}
