import NessieUI
import SwiftUI

/// What needs a decision. Each row opens the page where it is decided.
struct OrgOverview: View {
  let session: AdminSession

  var body: some View {
    OrgScreen(session: session, title: adminText("dashboards.overview.title")) {
      if session.viewer.isOwnerOrAdmin {
        OrgDecisions(session: session)
      } else {
        OrgLoaded(session: session, path: "/api/v1/identity/organizations/current") { answer, _ in
          if answer["data"]["administration"]["status"].text == "allowed" {
            OrgDecisions(session: session)
          } else {
            NessieEmptyState(adminText("dashboards.overview.accessDenied"), icon: .lock)
          }
        }
      }
    }
  }
}

/// UnlikeOtherAI's word on the credit balance, which the server's own list does not carry.
private struct OrgCreditAttention {
  var pending = true
  var unchecked = false
  var message: String?
  var kinds: [String] = []
}

private struct OrgDecision {
  let title: String
  let detail: String
  let href: String
  let stopped: Bool
}

private struct OrgDecisions: View {
  let session: AdminSession
  @State private var teams: [String: String] = [:]
  @State private var credits = OrgCreditAttention()

  var body: some View {
    OrgLoaded(
      session: session, path: "/api/v1/billing-platform/admin/overview",
      failure: adminText("dashboards.overview.loadFailed")
    ) { answer, _ in
      let unavailable = answer["data"]["unavailable"].items.map(\.text)
      let rows = answer["data"]["items"].items.map(decision) + creditRows
      if !unavailable.isEmpty { OrgNote(unchecked(unavailable), tone: .warning) }
      if session.viewer.isUOA && credits.unchecked {
        OrgNote(credits.message ?? adminText("billing.overview.attentionUnavailable"), tone: .warning)
        NessieSection {
          NessieListRow(
            adminText("billing.page.creditsAndBillingTitle"), leading: .icon(.pricing), accessory: .chevron
          ) { session.open("/admin/billing") }
        }
      }
      if !rows.isEmpty {
        NessieSection(adminText("dashboards.overview.needsDecision")) {
          ForEach(rows.filter(\.stopped) + rows.filter { !$0.stopped }, id: \.title) { row in
            NessieListRow(
              row.title, subtitle: row.detail, leading: .dot(row.stopped ? .danger : .warning),
              accessory: .chevron, titleLines: 3, subtitleLines: 4
            ) { session.open(row.href) }
          }
        }
      }
      if session.viewer.isUOA && credits.pending {
        NessieSpinner(adminText("dashboards.overview.loading"))
      } else if rows.isEmpty && !(session.viewer.isUOA && credits.unchecked) {
        NessieEmptyState(
          adminText("dashboards.overview.emptyTitle"), message: adminText("dashboards.overview.emptyDetail"),
          icon: .check
        )
      }
    }
    .task { await readTeams() }
    .task { await readCredits() }
  }

  private func unchecked(_ parts: [String]) -> String {
    if parts.count > 1 { return adminText("dashboards.overview.unchecked.multiple") }
    return parts.first == "invitations"
      ? adminText("dashboards.overview.unchecked.invitations")
      : adminText("dashboards.overview.unchecked.automaticAccess")
  }

  @MainActor private func readTeams() async {
    guard let answer = try? await session.get("/api/v1/identity/teams") else { return }
    teams = answer.items.reduce(into: [:]) { $0[$1.id] = $1["name"].text }
  }

  @MainActor private func readCredits() async {
    guard session.viewer.isUOA else { return }
    var read = OrgCreditAttention(pending: false)
    do {
      let locale = "?locale=" + orgBillingLocale()
      let capability = try await session.get("/api/v1/billing-platform/billing/capability" + locale)
      if capability["canManageBilling"].yes {
        let overview = try await session.get("/api/v1/billing-platform/billing/overview" + locale)
        let attention = overview["sections"]["attention"]
        if attention["state"].text == "confirmed" {
          read.kinds = attention["data"].items.map { $0["kind"].text }
        } else {
          read.unchecked = true
          read.message = attention["message"].text.isEmpty ? nil : attention["message"].text
        }
      }
    } catch is CancellationError {
      return
    } catch {
      read.unchecked = true
    }
    if !Task.isCancelled { credits = read }
  }

  private var creditRows: [OrgDecision] {
    if credits.kinds.contains("credits_exhausted") {
      return [
        OrgDecision(
          title: adminText("dashboards.overview.credits.zero"),
          detail: adminText("dashboards.overview.credits.zeroDetail"), href: "/admin/billing", stopped: true)
      ]
    }
    let topUp = ["payment_action_required", "card_expired", "auto_top_up_paused"]
    guard credits.kinds.contains(where: topUp.contains) else { return [] }
    return [
      OrgDecision(
        title: adminText("dashboards.overview.credits.topUp"),
        detail: adminText("dashboards.overview.credits.topUpDetail"), href: "/admin/billing", stopped: false)
    ]
  }

  private func label(_ value: Int) -> String { OrgFormat.number(Double(value)) }

  private func decision(_ item: ChatValue) -> OrgDecision {
    let count = item["count"].count
    let values = ["countLabel": label(count)]
    let teamID = item["teamId"].text
    let team = ["teamName": teams[teamID] ?? adminText("dashboards.overview.teamPlaceholder")]
    switch item["kind"].text {
    case "invitations_waiting":
      let awaiting = item["awaitingApproval"].count
      return OrgDecision(
        title: item["capped"].yes
          ? adminText("dashboards.overview.invitations.capped", values)
          : OrgWords.adminPlural("dashboards.overview.invitations.title", count, values),
        detail: awaiting > 0
          ? adminText("dashboards.overview.invitations.approvalWaiting", ["countLabel": label(awaiting)])
          : adminText("dashboards.overview.invitations.manage"),
        href: "/admin/people?tab=pending", stopped: false)
    case "schedules_stopped":
      return schedules(item, count: count, title: values)
    case "work_waiting_for_computer":
      let tickets = item["tickets"].count
      let trigger = ["countLabel": label(tickets), "triggerName": item["triggerName"].text]
      return OrgDecision(
        title: OrgWords.adminPlural("dashboards.overview.computer.title", tickets, trigger),
        detail: adminText("dashboards.overview.computer.detail"),
        href: "/admin/automations/triggers/\(adminSegment(item["triggerId"].text))#machine-access", stopped: true)
    case "accounts_need_attention":
      return OrgDecision(
        title: teamID.isEmpty
          ? OrgWords.adminPlural("dashboards.overview.accounts.companyTitle", count, values)
          : OrgWords.adminPlural("dashboards.overview.accounts.teamTitle", count, values.merging(team) { $1 }),
        detail: OrgWords.adminPlural("dashboards.overview.accounts.detail", count, values),
        href: "/admin/connections", stopped: true)
    case "automatic_access_needs_reauthorization":
      let rule = item["ruleId"].text
      return OrgDecision(
        title: OrgWords.adminPlural("dashboards.overview.automaticAccess.title", count, values),
        detail: adminText("dashboards.overview.automaticAccess.detail"),
        href: "/admin/people?tab=automatic"
          + (rule.isEmpty ? "" : "&automaticMembershipRule=" + orgQuery(rule)), stopped: true)
    case "deep_crm_sync_needs_reauthorization":
      return OrgDecision(
        title: teamID.isEmpty
          ? OrgWords.adminPlural("dashboards.overview.deepCrm.title", count, values)
          : adminText("dashboards.overview.deepCrm.teamTitle", team),
        detail: adminText("dashboards.overview.deepCrm.detail"), href: "/admin/apps/deep-crm", stopped: true)
    default:
      let agents = item["agents"].count
      let words = team.merging([
        "countLabel": label(agents), "agentCountLabel": label(agents), "modelCountLabel": label(item["models"].count),
      ]) { $1 }
      return OrgDecision(
        title: teamID.isEmpty
          ? OrgWords.adminPlural("dashboards.overview.models.title", agents, words)
          : OrgWords.adminPlural("dashboards.overview.models.teamTitle", agents, words),
        detail: adminText("dashboards.overview.models.detail"), href: "/admin/models", stopped: false)
    }
  }

  private func schedules(_ item: ChatValue, count: Int, title: [String: String]) -> OrgDecision {
    let signIn = item["needsSignIn"].count
    let trigger = item["triggerId"].text
    let list = signIn == 0 ? "/admin/automations?status=error" : "/admin/automations"
    return OrgDecision(
      title: OrgWords.adminPlural("dashboards.overview.schedules.title", count, title),
      detail: signIn == 0
        ? OrgWords.adminPlural("dashboards.overview.schedules.runAgain", count, title)
        : OrgWords.adminPlural("dashboards.overview.schedules.signIn", signIn, ["countLabel": label(signIn)]),
      href: trigger.isEmpty ? list : "/admin/automations/triggers/" + adminSegment(trigger), stopped: true)
  }
}
