import Foundation

/// A run the server stopped, paused or gated stores why as a versioned notice (`AgentRunNoticeSchema` in
/// `@nessie/schemas`) beside its English content. The viewer reads the web's `runNotice.*` words instead,
/// as `admin/src/i18n/agent-failure-notice.ts` draws them.
enum ChatRunNotice {
  /// The notice the viewer reads, or nil when the message's content is what there is to read.
  static func text(_ message: ChatValue) -> String? {
    let metadata = message["metadata"]
    guard metadata["authorship"].text != "person", metadata["agentFailureNotice"] == .null else { return nil }
    let delegated = !metadata["delegatedByAgentId"].text.isEmpty && !metadata["delegatedFromRunId"].text.isEmpty
    let role = message["role"].text
    guard role == "assistant" || (role == "user" && delegated) else { return nil }
    let notice = [metadata["agentPresentationNotice"], metadata["runStop"]["notice"],
      metadata["approvalGate"]["notice"], metadata["accessNotice"]["notice"]]
      .first { $0["version"].count == 1 }
    guard let notice, let body = words(notice) else { return nil }
    return notice["partial"].yes ? message["content"].text + "\n\n_" + body + "_" : body
  }

  private static func say(_ key: String, _ arguments: CVarArg...) -> String {
    String(format: L("runNotice." + key), arguments: arguments)
  }

  private static func words(_ notice: ChatValue) -> String? {
    let tool = notice["toolName"].text
    switch notice["key"].text {
    case "cancelled": return say(notice["partial"].yes ? "cancelPartial" : "cancelEmpty")
    case "provider_wait": return say("providerWait")
    case "paused":
      let next = say(notice["continuable"].yes ? "pauseContinue" : "pauseRestart")
      if notice["reason"].text == "no_progress" { return say("pauseNoProgress", next) }
      return say(notice["partial"].yes ? "pausePartial" : "pauseEmpty", next)
    case "approval_tool":
      return ["email_send", "email_subscribers_send"].contains(tool)
        ? say("approvalEmail") : say("approvalTool", tool)
    case "email_review_closed": return say("emailExpired")
    case "approval_review": return say("approvalReview", tool, notice["reason"].text)
    case "approval_review_unavailable": return say("approvalReviewUnavailable", tool)
    case "approval_review_unreliable": return say("approvalReviewUnreliable", tool)
    case "approval_ticket": return say("approvalTicket")
    case "deepcrm_approval": return say("deepcrmApproval", tool)
    case "deepcrm_confirm": return say("deepcrmConfirm", tool)
    case "access": return say("access", notice["resourceRef"].text, notice["operation"].text)
    case "budget": return budget(notice)
    default: return nil
    }
  }

  private static func budget(_ notice: ChatValue) -> String? {
    let reason = notice["reason"].text
    let partial = notice["partial"].yes
    if reason == "root_allowance" {
      let key = notice["rootInputAllowanceDenied"].yes ? "root_input_allowance" : "root_allowance_exhausted"
      return ChatAgentFailureNotice.copy[key].map { "⚠️ " + L($0) }
    }
    let next: String
    switch notice["continuation"].text {
    case "auto": next = say("continueAuto", String(max(1, notice["part"].count)))
    case "reply": next = say("continueReply")
    default: next = say(partial ? "continuePartial" : "continueEmpty")
    }
    if reason == "org_budget_blocked" { return say(partial ? "orgPartial" : "orgEmpty", next) }
    let limit: String
    switch reason {
    case "iteration_limit": limit = say(reason, number(notice["iterations"]))
    case "tool_call_limit": limit = say(reason, number(notice["toolCalls"]))
    case "time_limit": limit = say(reason, number(notice["seconds"]))
    case "token_limit": limit = say(reason, number(notice["tokens"]))
    case "cost_limit", "repeated_tool_calls": limit = say(reason)
    default: return nil
    }
    return say(partial ? "budgetPartial" : "budgetEmpty", limit, next)
  }

  private static func number(_ value: ChatValue) -> String {
    value.count.formatted(.number.locale(chatLocale()))
  }
}
