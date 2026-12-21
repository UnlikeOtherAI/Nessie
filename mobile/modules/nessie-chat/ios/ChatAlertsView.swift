import SwiftUI

/// Native `/alerts` inbox matching `AlertsPage.tsx` and `AlertRow.tsx` (including privacy-safe
/// alert copy, unread filter, cursor pagination, mark-all-read, inline invitation accept, and deep links).
@MainActor struct ChatAlertsView: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  let navigate: (String) -> Void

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

  @MainActor private func load(append: Bool = false) async {
    if append && (loadingMore || nextCursor == nil) { return }
    if append { loadingMore = true }
    defer { if append { loadingMore = false } }
    let filterUnread = unreadOnly
    var path = "/api/v1/messaging/alerts?includeTotal=true&limit=25"
    if filterUnread { path += "&unread=true" }
    if append, let cursor = nextCursor { path += "&cursor=" + cursor }
    let requestPath = path
    do {
      async let alertsTask = api.page(requestPath)
      async let summaryTask = try? api.get("/api/v1/messaging/alerts/summary")
      let page = try await alertsTask
      if let summary = await summaryTask, summary != .null {
        unreadCount = summary["unreadCount"].count
      }
      try Task.checkCancellation()
      guard filterUnread == unreadOnly else { return }
      var seen = Set<String>()
      alerts = ((append ? alerts : []) + page["data"].items).filter { seen.insert($0.id).inserted }
      let meta = page["meta"]
      hasMore = meta["hasMore"].yes
      nextCursor = hasMore && !meta["nextCursor"].text.isEmpty ? meta["nextCursor"].text : nil
      loaded = true
      problem = nil
    } catch where !Task.isCancelled && filterUnread == unreadOnly {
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
        _ = try await api.get(
          "/api/v1/identity/team/invitations/" + inviteID + "/accept", "POST",
          [
            "organizationId": invite["organizationId"].text,
            "teamId": invite["teamId"].text,
          ])
        NotificationCenter.default.post(name: Notification.Name("NessieChannelsShouldReload"), object: nil)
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
    if let destination = alertLink(alert) {
      navigate(destination)
    }
  }

  private func alertLink(_ alert: ChatValue) -> String? {
    let kind = alert["kind"].text
    switch kind {
    case "supervisor_concern":
      let concern = alert["supervisorConcern"]
      let uid = concern["memberUserId"].text
      let tid = concern["threadId"].text
      return !uid.isEmpty && !tid.isEmpty ? "/admin/people/" + uid + "/conversations/" + tid : "/admin/people"
    case "safeguarding_case":
      let cid = alert["safeguardingCase"]["caseId"].text
      return cid.isEmpty ? "/admin/advanced/safeguarding" : "/admin/advanced/safeguarding/" + cid
    case "local_inference_health":
      let hid = alert["localInferenceHostId"].text
      return hid.isEmpty ? "/settings/accounts?tab=ai" : "/settings/accounts?tab=ai#local-inference-host-" + hid
    case "connection_health":
      return "/settings/accounts?tab=mail"
    case "executor_folder_sync":
      let eid = alert["executorId"].text
      return eid.isEmpty ? "/admin/computers" : "/admin/computers/" + eid + "?tab=sync"
    case "executor_session":
      let eid = alert["executorId"].text
      let sid = alert["executorSession"]["sessionId"].text
      return !eid.isEmpty && !sid.isEmpty ? "/dev/" + ClientsLink.segment(eid) + "/" + ClientsLink.segment(sid) : "/dev"
    case "trigger_machine_access":
      let tid = alert["triggerId"].text
      return tid.isEmpty ? nil : "/admin/automations/triggers/" + tid + "#machine-access"
    case "trigger_health":
      let tid = alert["triggerId"].text
      return tid.isEmpty ? nil : "/admin/automations/triggers/" + tid
    case "automatic_membership_health":
      let rid = alert["automaticMembershipRuleId"].text
      return rid.isEmpty ? "/admin/people?tab=automatic" : "/admin/people?tab=automatic&automaticMembershipRule=" + rid
    case "board_source_health":
      let pid = alert["projectId"].text
      let bid = alert["boardSourceId"].text
      return !pid.isEmpty && !bid.isEmpty ? "/projects/" + pid + "/settings?section=sources&source=" + bid : nil
    case "clients_attention":
      let reason = alert["clientsAttention"]["reason"].text
      let endpointID = alert["commsEndpointId"].text
      let convoID = alert["commsConversationId"].text
      if ["channel_needs_reconnecting", "service_paused"].contains(reason), !endpointID.isEmpty {
        return "/comms/accounts/" + endpointID
      }
      if !convoID.isEmpty, reason != "channel_needs_reconnecting", reason != "service_paused" {
        return "/comms/conversations/" + convoID
      }
      return "/comms"
    case "deep_crm_tools_changed":
      return "/admin/apps/deep-crm?tab=agents"
    case "deep_crm_sync_health":
      return "/admin/apps/deep-crm"
    case "sms_application_decision":
      let appID = alert["smsApplicationDecision"]["applicationId"].text
      return appID.isEmpty ? "/admin/phone-numbers?tab=applications" : "/admin/phone-numbers/applications/" + appID
    case "budget_alert":
      return "/admin/usage"
    case "billing_attention", "billing_funding_request":
      return "/admin/billing"
    case "workflow_run_failed":
      let runID = alert["workflowRunId"].text
      return runID.isEmpty ? "/admin/automations?tab=workflows" : "/admin/automations?tab=workflows&failedRuns=1&run=" + runID
    case "task_set_health":
      let setID = alert["taskSetId"].text
      return setID.isEmpty ? "/admin/automations" : "/admin/automations/batch-jobs/" + setID
    case "task_due":
      let tid = alert["taskId"].text
      if tid.isEmpty {
        let entityID = alert["financeCompliance"]["entityId"].text
        return entityID.isEmpty ? "/comms/tasks" : "/finance/live/compliance?entityId=" + entityID
      }
      return "/comms/tasks/" + tid
    case "task_assigned", "board_ticket_changed":
      let pid = alert["projectId"].text
      guard !pid.isEmpty else { return nil }
      let tid = alert["taskId"].text
      return tid.isEmpty ? "/projects/" + pid + "/board" : "/projects/" + pid + "/board?task=" + tid
    case "knowledge_published":
      let pid = alert["projectId"].text
      let pageID = alert["knowledgePageId"].text
      return !pid.isEmpty && !pageID.isEmpty ? "/projects/" + pid + "/docs?pageId=" + pageID : nil
    case "knowledge_shared":
      return "/knowledge-base/shared-with-me"
    case "approval_requested":
      let cid = alert["channelId"].text
      return cid.isEmpty ? nil : "/channels/" + cid
    case "call_missed":
      let cid = alert["channelId"].text
      guard !cid.isEmpty else { return nil }
      let mid = alert["messageId"].text
      return mid.isEmpty ? "/channels/" + cid : "/channels/" + cid + "?message=" + mid
    default:
      let cid = alert["channelId"].text
      guard !cid.isEmpty else { return nil }
      let tid = alert["threadId"].text
      let mid = alert["messageId"].text
      let rid = alert["rootMessageId"].text
      if !tid.isEmpty, !mid.isEmpty {
        let base = "/channels/" + cid + "/threads/" + tid
        let route = (!rid.isEmpty && rid != mid) ? (base + "/replies/" + rid) : base
        return route + "?message=" + mid
      }
      if !tid.isEmpty, !rid.isEmpty {
        return "/channels/" + cid + "/threads/" + tid + "/replies/" + rid
      }
      return mid.isEmpty ? "/channels/" + cid : "/channels/" + cid + "?message=" + mid
    }
  }

  private func describe(_ alert: ChatValue) -> String {
    let kind = alert["kind"].text
    let actor = alert["actorDisplayName"].text.isEmpty ? L("Someone") : alert["actorDisplayName"].text
    switch kind {
    case "supervisor_concern":
      let reason = alert["supervisorConcern"]["reason"].text
      return reason.isEmpty
        ? String(format: L("Something to know about a conversation of %@"), actor)
        : String(format: L("Something to know about %@: %@"), actor, reason)
    case "safeguarding_case":
      return L("A safeguarding case is waiting for review")
    case "sms_application_decision":
      let status = alert["smsApplicationDecision"]["status"].text
      let country = alert["smsApplicationDecision"]["country"].text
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
      return L("A scheduled task stopped running")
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
        return String(format: L("%@ on %@ needs reconnecting"), channel, s["provider"].text.capitalized)
      case "service_paused":
        return String(format: L("A service on %@ stopped: whoever saved it no longer manages the channel. A manager saves it again to resume it"), channel)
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

  var body: some View {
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
        if let problem {
          Button(problem + " · " + L("Try again")) { Task { await load() } }
            .foregroundStyle(palette.danger)
            .listRowBackground(palette.surface)
        } else if !loaded {
          ProgressView().tint(palette.link).frame(maxWidth: .infinity)
            .listRowBackground(palette.surface)
        } else if alerts.isEmpty {
          Text(L(unreadOnly ? "No unread alerts" : "No alerts yet"))
            .foregroundStyle(palette.textMuted)
            .listRowBackground(palette.surface)
        }

        ForEach(alerts, id: \.id) { alert in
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
                  Text(describe(alert))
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
  }
}
