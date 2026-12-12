import Foundation

/// A run that fails stores its notice as a key (`metadata.agentFailureNotice`, `AgentFailureNoticeSchema`
/// in `@nessie/schemas`), and the message's own content is that bare key. The viewer reads the web's
/// `agentFailure.*` copy in their language, as `admin/src/i18n/agent-failure-notice.ts` draws it. Only an
/// assistant message the server wrote opts in: prose a person or a model wrote is never replaced, even
/// when it says `local_pickup_deadline`.
enum ChatAgentFailureNotice {
  /// The English catalogue key (NativeChat.xcstrings) for each notice key, copied from the web's en-GB copy.
  /// Arguments are positional: provider and model details; the agent and subject; the subject, computer
  /// and sign-in command.
  static let copy: [String: String] = [
    "skill_unavailable": "A required skill is unavailable or was withdrawn. Repair this agent’s selection in Skills, then retry.",
    "skill_context_limit": "Always loaded skills exceed this task’s context limit. Choose fewer in this agent’s Skills tab, then retry.",
    "skill_parent_policy": "This delegate requires a skill its parent run does not allow. Review both agents’ Skills selections before retrying.",
    "credentials_missing": "No API key is configured for the model provider. Ask a team owner or admin to add the provider credential, then try again.",
    "credentials_scope": "The team AI service credential is not permitted to use the configured model. Ask a team owner or admin to update its allowed model scope, then try again.",
    "auth_permanent": "The model provider rejected its API key. Ask a team owner or admin to update the provider credential, then try again.",
    "auth": "The model provider could not authenticate this request. Ask a team owner or admin to verify the provider credential, then try again.",
    "provider_forbidden": "The model provider refused this request: the deployment's credential is not permitted to use the configured model. Ask a team owner or admin to check the configured model against what the credential allows, then try again.",
    "rate_limit": "The model provider is rate limited. Please try again shortly.",
    "root_usage_unknown": "I stopped because I could not confirm how much this work had already used, so I did not risk repeating any of it. Send your request again and I will start it afresh.",
    "requester_identity": "I can't act for you right now because your sign-in has changed. Sign in again, then ask me again.",
    "identity_authority_unavailable": "I couldn't confirm your access right now. Please try again shortly.",
    "billing": "The model provider reported a billing or quota problem. Ask a team owner or admin to review the provider account, then try again.",
    "billing_configuration": "The AI service cannot authorize usage because its billing configuration needs repair. Ask the service administrator to repair it, then try again.",
    "provider_connection_unavailable": "The configured model service has no usable provider connection. Ask a service administrator to check the provider connection and account, then try again.",
    "context_overflow": "This conversation is too long for the configured model. Start a new conversation or ask a shorter follow-up.",
    "transient": "The model provider is temporarily unavailable. Please try again shortly.",
    "overloaded": "The model provider is overloaded. Please try again in a few minutes.",
    "model_not_found": "The configured model was not found. Ask a team owner or admin to check the model configuration.",
    "content_filter": "The model provider blocked this request under its content policy. Try rephrasing it.",
    "private_agent_placement": "This private agent can only run in its private home conversation.",
    "global_agent_placement": "This built-in agent can only run in your private conversation with it.",
    "format": "The model provider returned an invalid response. Please try again.",
    "empty_response": "The model provider returned no final answer. Please try again.",
    "provider_output_limit": "The model provider reached its response limit before finishing. Please try again with a narrower request.",
    "unknown": "I could not complete that request because the assistant service encountered an unexpected error. Please try again; if it keeps happening, ask a team owner or admin to check the worker logs.",
    "provider_rejected": "The model provider%1$@ rejected this request for the configured model%2$@. Ask a team owner or admin to check the model configuration.",
    "image_rejected": "The model provider%1$@ rejected the images in this request for the configured model%2$@. Ask a team owner or admin to check the model configuration.",
    "timeout": "The model provider is temporarily unavailable. Please try again shortly.",
    "credits_exhausted": "Your team has no AI credits remaining. Ask a billing manager to add credits or update billing in Credits and billing (/admin/billing), then try again.",
    "root_allowance_exhausted": "This task's execution allowance is exhausted. I stopped before finishing; retrying will not increase the allowance.",
    "root_input_allowance": "The next request cannot fit within this task's remaining token allowance. I stopped before finishing. Retrying will not increase the allowance.",
    "local_inference": "The local model on your computer could not answer this request. Try again; if it keeps happening, open that computer under Computers and check the AI that runs on it.",
    "local_source_permission": "This request includes sources your computer is not currently allowed to receive. Review the source permissions or use an authorized computer. No request was sent to the local model.",
    "local_configuration": "The local model's configuration on your computer changed. Select the model again in this agent's Model and limits.",
    "local_endpoint_unavailable": "The local model server on your computer did not answer. Check that it is running, then try again.",
    "local_endpoint_protocol": "The local model server on your computer answered in a form Nessie could not read. Try again; if it keeps happening, check that server's version.",
    "local_response_too_large": "The local model server on your computer answered with more than Nessie reads. Try a narrower request.",
    "local_context_overflow": "This conversation is longer than the local model on your computer serves. Start a new conversation or ask a shorter follow-up.",
    "local_receipt_missing": "Your computer did not confirm receipt of this local model request. Check that Nessie Computer is running and connected, then try again.",
    "local_connection_lost": "Your computer stopped confirming this local model request. Check that Nessie Computer is running and connected, then try again.",
    "local_pickup_deadline": "Your computer did not pick up this request before its deadline. Check that Nessie Computer is running there and that its AI shows as online under Computers, then try again.",
    "local_generation_deadline": "The local model on your computer did not finish before this request’s deadline. Try a shorter request, or lower this agent’s effort.",
    "local_cli_signed_out": "%1$@ on %2$@ is signed out. Run `%3$@` on that computer to sign in, then try again.",
    "local_cli_not_installed": "%1$@ is no longer on %2$@. Install it there and sign in, or choose another model in this agent's Model and limits.",
    "local_cli_unsupported": "%1$@ on %2$@ is missing a setting Nessie needs. Update %1$@ there, then try again.",
    "local_cli_stopped": "This request was stopped on %@. Send your message again to continue.",
    "local_cli_incomplete": "%1$@ on %2$@ ended without a complete answer. Try again.",
    "local_cli_changed": "%1$@ on %2$@ was updated or switched account during this request. Try again.",
    // The web adds the idle limit in minutes as a plural; the phone keeps its form without the count.
    "work_idle": "%1$@ stopped waiting: %2$@ showed no sign of life.",
    "context_evidence_capacity": "I stopped: this task kept more tool results than its 32 MB working archive holds, even after clearing the oldest ones. The work saved so far is intact. Ask me to continue in a new message; a new run starts with a fresh archive.",
  ]

  /// The notice the viewer reads in place of the message's content, or nil when the content is the message.
  static func text(_ message: ChatValue, localize: (String) -> String) -> String? {
    let metadata = message["metadata"]
    guard message["role"].text == "assistant", case .object(let fields) = metadata,
      fields["agentFailureNotice"] != nil, metadata["authorship"].text != "person"
    else { return nil }
    let notice = metadata["agentFailureNotice"]
    // Like the web schema, a notice this build does not know reads as the unexpected-error copy.
    guard case .object(let values) = notice, case .string(let key) = values["key"], copy[key] != nil else {
      return copy["unknown"].map(localize)
    }
    for field in ["provider", "model", "agent", "subject", "computer", "command"] {
      if let value = values[field] {
        guard case .string = value else { return copy["unknown"].map(localize) }
      }
    }
    if let value = values["minutes"] {
      guard case .number(let minutes) = value, minutes.isFinite, minutes > 0,
        minutes.rounded(.towardZero) == minutes, minutes <= 9_007_199_254_740_991
      else { return copy["unknown"].map(localize) }
    }
    guard let format = copy[key] else { return nil }
    let arguments: [String]
    switch key {
    case "provider_rejected", "image_rejected":
      let provider = notice["provider"].text, model = notice["model"].text
      arguments = [provider.isEmpty ? "" : " (\(provider))", model.isEmpty ? "" : " `\(model)`"]
    case "work_idle": arguments = [notice["agent"].text, notice["subject"].text]
    case "local_cli_signed_out":
      arguments = [notice["subject"].text, notice["computer"].text, notice["command"].text]
    case "local_cli_stopped": arguments = [notice["computer"].text]
    case "local_cli_not_installed", "local_cli_unsupported", "local_cli_incomplete", "local_cli_changed":
      arguments = [notice["subject"].text, notice["computer"].text]
    default: return localize(format)
    }
    return String(format: localize(format), arguments: arguments.map { $0 as CVarArg })
  }
}
