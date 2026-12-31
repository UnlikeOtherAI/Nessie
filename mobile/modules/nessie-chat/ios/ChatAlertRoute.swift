import Foundation

/// Map each alert to the route understood by the installed stack and the web app.
enum ChatAlertRoute {
  static func destination(_ alert: ChatValue) -> String? {
    let kind = alert["kind"].text
    switch kind {
    case "supervisor_concern":
      let concern = alert["supervisorConcern"]
      let uid = concern["memberUserId"].text
      let tid = concern["threadId"].text
      return !uid.isEmpty && !tid.isEmpty
        ? "/admin/people/" + uid + "/conversations?conversation=" + tid : "/admin/people"
    case "safeguarding_case":
      let cid = alert["safeguardingCase"]["caseId"].text
      return cid.isEmpty ? "/admin/advanced/safeguarding" : "/admin/advanced/safeguarding/" + cid
    case "local_inference_health":
      let hid = alert["localInferenceHostId"].text
      return hid.isEmpty ? "/settings/accounts?tab=ai" : "/settings/accounts?tab=ai#local-inference-host-" + hid
    case "connection_health":
      return "/settings/accounts?tab=mail"
    case "mail_delivery":
      // The customer's conversation for a reply to one, otherwise the mailbox it left from.
      let conversation = alert["commsConversationId"].text
      let source = alert["mailDelivery"]["source"].text
      let account = alert["mailDelivery"]["accountId"].text
      if !conversation.isEmpty { return "/comms/conversations/" + conversation }
      return source.isEmpty || account.isEmpty ? "/channels/inbox"
        : "/channels/inbox/mail/" + ClientsLink.segment(source) + "/" + ClientsLink.segment(account)
    case "agent_model_health":
      let aid = alert["actorAgentId"].text
      return aid.isEmpty ? "/admin/agents" : "/admin/agents/" + aid
    case "executor_folder_sync":
      let eid = alert["executorId"].text
      return eid.isEmpty ? "/admin/computers" : "/admin/computers/" + eid + "?tab=sync"
    case "executor_session":
      let eid = alert["executorId"].text
      let sid = alert["executorSession"]["sessionId"].text
      return !eid.isEmpty && !sid.isEmpty ? "/dev/" + ClientsLink.segment(eid) + "/" + ClientsLink.segment(sid) : "/dev"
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
    default: return workDestination(alert, kind: kind)
    }
  }

  private static func workDestination(_ alert: ChatValue, kind: String) -> String? {
    switch kind {
    case "clients_attention":
      let reason = alert["clientsAttention"]["reason"].text
      let aboutChannel = ["channel_needs_reconnecting", "service_paused", "website_chat_busy"].contains(reason)
      let endpointID = alert["commsEndpointId"].text
      let convoID = alert["commsConversationId"].text
      if aboutChannel, !endpointID.isEmpty {
        return "/comms/accounts/" + endpointID
      }
      if !convoID.isEmpty, !aboutChannel {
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
      return runID.isEmpty ? "/admin/automations?tab=workflows"
        : "/admin/automations?tab=workflows&failedRuns=1&run=" + runID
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
    case "calendar_shift":
      let event = alert["calendarShift"]["eventId"].text
      return event.isEmpty ? "/calendar" : "/calendar/events/" + event
    case "knowledge_shared":
      let page = alert["knowledgePageId"].text
      return "/knowledge-base/shared-with-me" + (page.isEmpty ? "" : "?pageId=" + ClientsLink.segment(page))
    default: return conversationDestination(alert, kind: kind)
    }
  }

  private static func conversationDestination(_ alert: ChatValue, kind: String) -> String? {
    switch kind {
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
}
