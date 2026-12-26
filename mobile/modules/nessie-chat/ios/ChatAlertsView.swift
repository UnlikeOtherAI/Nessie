import SwiftUI

/// Native `/alerts` inbox matching `AlertsPage.tsx` and `AlertRow.tsx` (including privacy-safe
/// alert copy, unread filter, cursor pagination, mark-all-read, inline invitation accept, and deep links).
@MainActor struct ChatAlertsView: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  let action: ChatAction

  @State private var alerts: [ChatValue] = []
  @State private var unreadOnly = false
  @State private var unreadCount = 0
  @State private var nextCursor: String?
  @State private var hasMore = false
  @State private var loaded = false
  @State private var loadingMore = false
  @State private var markingAll = false
  @State private var acceptingInviteID: String?
  @State private var inviteErrors: [String: String] = [:]
  @State private var problem: String?
  /// Later pages are loaded; a live read of the first keeps them.
  @State private var paged = false

  @MainActor private func load(append: Bool = false, live: Bool = false) async {
    if append && (loadingMore || nextCursor == nil) { return }
    if append { loadingMore = true }
    defer { if append { loadingMore = false } }
    let filterUnread = unreadOnly
    var path = "/api/v1/messaging/alerts?includeTotal=true&limit=25"
    if filterUnread { path += "&unread=true" }
    if append, let cursor = nextCursor { path += "&cursor=" + cursor }
    let requestPath = path
    do {
      async let alertsTask = api.page(requestPath, forceNetwork: true)
      async let summaryTask = try? api.get("/api/v1/messaging/alerts/summary", forceNetwork: true)
      let page = try await alertsTask
      if let summary = await summaryTask, summary != .null {
        unreadCount = summary["unreadCount"].count
      }
      try Task.checkCancellation()
      guard filterUnread == unreadOnly else { return }
      var seen = Set<String>()
      let keeps = live && paged
      let ordered = keeps ? page["data"].items + alerts : (append ? alerts : []) + page["data"].items
      alerts = ordered.filter { seen.insert($0.id).inserted }
      if !keeps {
        let meta = page["meta"]
        hasMore = meta["hasMore"].yes
        nextCursor = hasMore && !meta["nextCursor"].text.isEmpty ? meta["nextCursor"].text : nil
        paged = append
      }
      loaded = true
      problem = nil
    } catch where !Task.isCancelled && filterUnread == unreadOnly && !live {
      problem = L("Alerts could not be loaded.")
      loaded = true
    } catch {}
  }

  @MainActor private func markAllRead() {
    guard unreadCount > 0, !markingAll else { return }
    markingAll = true
    Task {
      defer { markingAll = false }
      do {
        let res = try await api.get("/api/v1/messaging/alerts/read", "POST", ["all": true])
        unreadCount = res["unreadCount"].count
        NotificationCenter.default.post(name: Notification.Name("NessieChannelsShouldReload"), object: nil)
        await load()
      } catch {
        problem = L("Could not mark alerts as read. Try again.")
      }
    }
  }

  @MainActor private func acceptInvitation(_ invite: ChatValue, alertID: String) {
    let inviteID = invite["inviteId"].text
    guard !inviteID.isEmpty, acceptingInviteID == nil else { return }
    acceptingInviteID = inviteID
    inviteErrors[alertID] = nil
    Task {
      defer { acceptingInviteID = nil }
      do {
        let joined = try await api.get(
          "/api/v1/identity/team/invitations/" + inviteID + "/accept", "POST",
          [
            "organizationId": invite["organizationId"].text,
            "teamId": invite["teamId"].text,
          ])
        NotificationCenter.default.post(name: Notification.Name("NessieChannelsShouldReload"), object: nil)
        // The address an accepted invitation has everywhere: the app opens the team.
        action(
          "navigate",
          "/login?uoa_invite_org=" + ClientsLink.segment(joined["organizationId"].text)
            + "&uoa_invite_team=" + ClientsLink.segment(joined["teamId"].text))
        await load()
      } catch {
        inviteErrors[alertID] = L("Could not accept this invitation. Try again.")
      }
    }
  }

  private func openAlert(_ alert: ChatValue) {
    if alert["readAt"] == .null {
      Task {
        _ = try? await api.page("/api/v1/messaging/alerts/read", "POST", ["ids": [alert.id]])
        NotificationCenter.default.post(name: Notification.Name("NessieChannelsShouldReload"), object: nil)
      }
      unreadCount = max(0, unreadCount - 1)
    }
    if let destination = ChatAlertRoute.destination(alert) {
      action("navigate", destination)
    }
  }

  private var reminder: BillingNotice? {
    BillingNotice(palette.values["billingReminder"], locale: palette.contentLocale)
  }

  var body: some View {
    let reminder = self.reminder
    // The reminder says these already, and with what to do about them.
    let shown = alerts.filter {
      $0["kind"].text != "billing_attention" || reminder?.covers.contains($0["billingAttention"].text) != true
    }
    VStack(spacing: 0) {
      HStack(spacing: 8) {
        Button {
          unreadOnly.toggle()
        } label: {
          let label = unreadOnly
            ? L("Show all")
            : (unreadCount > 0 ? String(format: L("Unread only (%lld)"), Int64(unreadCount)) : L("Unread only"))
          Text(label)
            .font(.subheadline.weight(unreadOnly ? .semibold : .regular))
            .padding(.horizontal, 12).padding(.vertical, 6)
            .background(unreadOnly ? palette.selection : palette.surface, in: Capsule())
        }
        .buttonStyle(.plain)
        .foregroundStyle(unreadOnly ? palette.text : palette.textMuted)

        Spacer(minLength: 8)

        Button(L("Mark all read")) { markAllRead() }
          .font(.subheadline.weight(.medium))
          .foregroundStyle(palette.link)
          .disabled(unreadCount == 0 || markingAll)
      }
      .padding(.horizontal, 16).padding(.vertical, 8)
      .background(palette.controlSurface)
      Divider().overlay(palette.divider)

      List {
        if let reminder {
          BillingReminder(notice: reminder, action: action)
            .listRowBackground(palette.surface).listRowSeparator(.hidden)
        }
        if let problem {
          Button(problem + " · " + L("Try again")) { Task { await load() } }
            .foregroundStyle(palette.danger)
            .listRowBackground(palette.surface)
        } else if !loaded {
          ProgressView().tint(palette.link).frame(maxWidth: .infinity)
            .listRowBackground(palette.surface)
        } else if shown.isEmpty, reminder == nil {
          Text(L(unreadOnly ? "No unread alerts" : "No alerts yet"))
            .foregroundStyle(palette.textMuted)
            .listRowBackground(palette.surface)
        }

        ForEach(shown, id: \.id) { alert in
          let unread = alert["readAt"] == .null
          let invite = alert["kind"].text == "team_invitation" ? alert["metadata"] : .null
          VStack(alignment: .leading, spacing: 6) {
            Button { openAlert(alert) } label: {
              HStack(alignment: .top, spacing: 10) {
                Circle()
                  .fill(unread ? palette.contentAccent : Color.clear)
                  .frame(width: 8, height: 8)
                  .padding(.top, 6)
                VStack(alignment: .leading, spacing: 4) {
                  Text(Self.describe(alert))
                    .font(.subheadline.weight(unread ? .semibold : .regular))
                    .foregroundStyle(unread ? palette.text : palette.textMuted)
                    .multilineTextAlignment(.leading)
                  Text(palette.relative(alert["createdAt"].text))
                    .font(.caption)
                    .foregroundStyle(palette.textMuted)
                }
                Spacer(minLength: 8)
              }
              .frame(minHeight: 44)
              .contentShape(Rectangle())
            }
            .buttonStyle(.plain)

            if invite != .null && !invite["inviteId"].text.isEmpty {
              let inviteID = invite["inviteId"].text
              HStack {
                Spacer().frame(width: 18)
                Button(acceptingInviteID == inviteID ? L("Accepting…") : L("Accept")) {
                  acceptInvitation(invite, alertID: alert.id)
                }
                .font(.caption.weight(.semibold))
                .foregroundStyle(palette.contentOnAccent)
                .padding(.horizontal, 12).padding(.vertical, 6)
                .background(palette.contentAccent, in: Capsule())
                .buttonStyle(.plain)
                .disabled(acceptingInviteID != nil)
              }
            }
            if let err = inviteErrors[alert.id] {
              Text(err).font(.caption).foregroundStyle(palette.danger).padding(.leading, 18)
            }
          }
          .listRowBackground(palette.surface)
        }

        if hasMore && nextCursor != nil {
          Button(L("Load more")) { Task { await load(append: true) } }
            .disabled(loadingMore)
            .listRowBackground(palette.surface)
        }
      }
      .listStyle(.plain)
      .listRowSeparatorTint(palette.divider)
      .scrollContentBackground(.hidden)
      .background(palette.surface)
    }
    .background { palette.surface.ignoresSafeArea(edges: .bottom) }
    .task(id: [api.owner, String(unreadOnly)]) { await load() }
    .refreshable { await load() }
    .followsPersonEvents(api, PersonEventNames.alerts) { await load(live: true) }
  }
}

extension ChatAlertsView {
  private static func provider(_ code: String) -> String {
    switch code {
    case "whatsapp": "WhatsApp"
    case "email": L("Email")
    default: code.capitalized
    }
  }

  /// The sentence an alert is shown as, here and on the family's Home.
  static func describe(_ alert: ChatValue) -> String {
    let kind = alert["kind"].text
    let actor = alert["actorDisplayName"].text.isEmpty ? L("Someone") : alert["actorDisplayName"].text
    switch kind {
    case "supervisor_concern":
      let reason = alert["supervisorConcern"]["reason"].text
      return reason.isEmpty
        ? String(format: L("Something to know about a conversation of %@"), actor)
        : String(format: L("Something to know about %@: %@"), actor, reason)
    case "calendar_shift":
      return CalendarAlert.sentence(alert["calendarShift"], actor: actor)
    case "safeguarding_case":
      return L("A safeguarding case is waiting for review")
    case "sms_application_decision":
      let status = alert["smsApplicationDecision"]["status"].text
      let code = alert["smsApplicationDecision"]["country"].text
      let country = chatLocale().localizedString(forRegionCode: code) ?? code
      switch status {
      case "approved": return String(format: L("Your %@ SMS number application was approved — choose a number"), country)
      case "rejected": return String(format: L("Your %@ SMS number application was rejected — see why"), country)
      case "expired": return String(format: L("Your %@ SMS number application has expired"), country)
      default: return L("An SMS number application was decided")
      }
    case "billing_attention":
      switch alert["billingAttention"].text {
      case "low_credits": return L("Team credits are running low")
      case "credits_exhausted": return L("The team has run out of credits")
      case "payment_action_required": return L("A billing payment needs attention")
      case "card_expired": return L("The team's payment card has expired")
      case "auto_top_up_paused": return L("Automatic top-up has stopped")
      default: return L("Team billing needs attention")
      }
    case "billing_funding_request":
      return L("A team member asked the billing manager to review billing")
    case "budget_alert":
      let budget = alert["budgetAlert"]
      guard budget != .null else { return L("A budget needs your attention") }
      let scopeType = budget["scopeType"].text
      let scopeName = budget["scopeName"].text
      let scopeKind = L(scopeType == "organization" ? "The organisation" : (scopeType == "project" ? "project" : "team"))
      let scope: String = scopeType == "organization"
        ? (scopeName.isEmpty ? scopeKind : scopeName)
        : (scopeName.isEmpty ? scopeKind : scopeKind + ": " + scopeName)
      let period: String = switch budget["period"].text {
      case "weekly": L("this week")
      case "yearly": L("this year")
      default: L("this month")
      }
      if budget["kind"].text == "blocked" {
        return String(format: L("%@ is over its budget %@, so its automations have stopped"), scope, period)
      }
      if case .number(let pct) = budget["percentUsed"] {
        return String(format: L("%@ has used %lld%% of its budget %@"), scope, Int64(pct.rounded()), period)
      }
      return String(format: L("%@ reached its budget’s warning level %@"), scope, period)
    case "team_invitation":
      let meta = alert["metadata"]
      guard meta != .null else { return L("You’ve been invited to a team") }
      let org = meta["orgName"].text
      let team = meta["teamName"].text
      let target = [org, team].filter { !$0.isEmpty }.joined(separator: " · ")
      guard !target.isEmpty else { return L("You’ve been invited to a team") }
      let invitedBy = meta["invitedBy"].text
      return invitedBy.isEmpty
        ? String(format: L("You’re invited to %@"), target)
        : String(format: L("%@ invited you to %@"), invitedBy, target)
    case "trigger_health":
      let failure: String? = switch alert["scheduledTriggerFailure"].text {
      case "agent_run_failed": L("The scheduled agent run failed.")
      case "workflow_run_failed": L("The scheduled workflow run failed.")
      case "delivery_failed": L("The schedule could not start after its final delivery attempt.")
      default: nil
      }
      guard let failure else { return L("A scheduled task stopped running") }
      return failure + " " + L("Fix the error, then select Resume.")
    case "deep_crm_tools_changed":
      let team = alert["deepCrmTeamName"].text
      return team.isEmpty
        ? L("DeepCRM added or changed tools that need a grant")
        : String(format: L("DeepCRM added or changed tools for %@ that need a grant"), team)
    case "deep_crm_sync_health":
      let team = alert["deepCrmTeamName"].text
      return team.isEmpty
        ? L("DeepCRM sync needs you to sign in again")
        : String(format: L("DeepCRM sync for %@ needs you to sign in again"), team)
    case "trigger_machine_access":
      let trigger = alert["triggerName"].text.isEmpty ? L("A ticket trigger") : alert["triggerName"].text
      return String(format: L("%@ needs machine access: set it up from its Machine access section, or with the Agent Designer"), trigger)
    case "automatic_membership_health":
      let team = alert["automaticMembershipRuleTeamName"].text
      return team.isEmpty
        ? L("Automatic access needs reauthorization")
        : String(format: L("Automatic access to %@ needs reauthorization"), team)
    case "board_source_health":
      return L("A board source stopped syncing")
    case "clients_attention":
      let s = alert["clientsAttention"]
      guard s != .null else { return L("A Clients channel needs attention") }
      let channel = s["channelLabel"].text
      let agent = s["agentName"].text.isEmpty ? L("An agent") : s["agentName"].text
      let customer = s["customerLabel"].text
      switch s["reason"].text {
      case "channel_needs_reconnecting":
        return String(format: L("%@ on %@ needs reconnecting"), channel, provider(s["provider"].text))
      case "service_paused":
        return String(format: L("A service on %@ stopped: whoever saved it no longer manages the channel. A manager saves it again to resume it"), channel)
      case "website_chat_busy":
        return String(
          format: L("%@: today’s automatic replies reached your alert number. The agent keeps answering"), channel)
      case "nessie_support_report":
        return String(
          format: L("%@ reported a problem to Nessie Support"), customer.isEmpty ? L("a customer") : customer)
      case "agent_needs_help":
        return customer.isEmpty
          ? String(format: L("%@ needs help with a customer"), agent)
          : String(format: L("%@ needs help with %@"), agent, customer)
      case "customer_hot_lead":
        return String(format: L("%@ marked %@ as a hot lead"), agent, customer.isEmpty ? L("a customer") : customer)
      case "customer_complaint":
        return String(format: L("%@ flagged a complaint from %@"), agent, customer.isEmpty ? L("a customer") : customer)
      case "customer_needs_review":
        return String(format: L("%@ asks you to look at the conversation with %@"), agent, customer.isEmpty ? L("a customer") : customer)
      case "customer_message_flagged":
        return String(format: L("A message from %@ did not read as an ordinary customer message"), customer.isEmpty ? L("a customer") : customer)
      case "customer_screening_limit":
        return String(format: L("%@: today’s message checks on this channel are used up, so the agent’s replies wait for a person until tomorrow"), customer.isEmpty ? L("a customer") : customer)
      default:
        return customer.isEmpty
          ? L("Automatic replies to a customer are paused")
          : String(format: L("Automatic replies to %@ are paused"), customer)
      }
    case "executor_folder_sync":
      let sync = alert["executorFolderSync"]
      if sync["type"].text == "conflict" {
        return L("A synced file changed in two places and needs your decision.")
      }
      switch sync["reason"].text {
      case "needs_reauthorization": return L("Document sync on one of your computers stopped. Allow it again.")
      case "root_missing": return L("One of your computers can no longer find its sync folder.")
      case "disk_full": return L("One of your computers ran out of disk space for synced documents.")
      case "held_deletes": return L("One of your computers is holding deletions until you decide.")
      case "engine_error": return L("Document sync on one of your computers hit a problem.")
      default: return L("Document sync on one of your computers needs a look.")
      }
    case "connection_health":
      let health = alert["connectionHealth"]
      guard health != .null else {
        return L("One of your email or calendar accounts stopped working. Open it to reconnect.")
      }
      let account = health["account"].text
      if health["provider"].text == "mailbox" {
        return String(format: L("Your mailbox %@ stopped signing in. Connect it again with its current password."), account)
      }
      let provider = health["provider"].text == "microsoft" ? "Microsoft" : "Google"
      if health["reason"].text == "calendar_not_allowed" {
        return String(format: L("%@ no longer lets Nessie read the calendar of %@. Allow the calendar again."), provider, account)
      }
      return String(format: L("Your %@ account %@ stopped working. Sign in again to reconnect it."), provider, account)
    case "agent_model_health":
      let agent = alert["actorDisplayName"].text
      return agent.isEmpty
        ? L("One of your agents can’t work: its AI model isn’t answering")
        : String(format: L("%@ can’t work: its AI model isn’t answering"), agent)
    case "executor_session":
      let s = alert["executorSession"]
      guard s != .null else { return L("A coding session needs your attention") }
      let rawReason = s["reason"].text == "waiting" ? (s["pendingKind"].text.isEmpty ? "waiting" : s["pendingKind"].text) : s["reason"].text
      let reason: String = switch rawReason {
      case "approval": L("Needs your approval")
      case "question": L("Has a question")
      case "secret": L("Asks for a secret")
      case "turn_finished": L("Finished its turn")
      case "failed": L("Failed")
      case "closed": L("Closed")
      default: L("Needs your answer")
      }
      let title = s["title"].text
      let computer = s["executorLabel"].text
      if !title.isEmpty && !computer.isEmpty {
        return String(format: L("%@: %@ on %@"), reason, title, computer)
      } else if !title.isEmpty {
        return reason + ": " + title
      } else if !computer.isEmpty {
        return String(format: L("%@: a coding session on %@"), reason, computer)
      }
      return String(format: L("%@: a coding session"), reason)
    case "local_inference_health":
      return L("Your local Ollama connection needs attention")
    case "board_ticket_changed":
      return L("A ticket you watch changed")
    case "workflow_run_failed":
      return L("A workflow run failed")
    case "task_set_health":
      return L("A task set needs attention")
    case "approval_requested":
      return alert["actorDisplayName"].text.isEmpty
        ? L("An agent needs your approval")
        : String(format: L("%@ needs your approval"), actor)
    case "task_due":
      if alert["taskId"].text.isEmpty {
        let title = alert["financeCompliance"]["title"].text
        if !title.isEmpty {
          let due = alert["financeCompliance"]["dueDate"].text
          return due.isEmpty ? title : "\(title) (\(due))"
        }
      }
      return L("A task reminder is due")
    case "task_assigned":
      return String(format: L("%@ assigned work to you"), actor)
    case "knowledge_published":
      return String(format: L("%@ published knowledge for you"), actor)
    case "knowledge_shared":
      return String(format: L("%@ shared a document with you"), actor)
    case "call_missed":
      let ch = alert["channelLabel"].text
      return ch.isEmpty
        ? String(format: L("Missed call from %@"), actor)
        : String(format: L("Missed call from %@ in %@"), actor, ch)
    default:
      let ch = alert["channelLabel"].text
      if alert["isAnnouncement"].yes {
        return ch.isEmpty ? L("Posted an announcement") : String(format: L("%@ posted an announcement in %@"), actor, ch)
      }
      return ch.isEmpty ? String(format: L("%@ mentioned you"), actor) : String(format: L("%@ mentioned you in %@"), actor, ch)
    }
  }
}
