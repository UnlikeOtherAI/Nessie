package works.nessie.chat

import java.util.Locale
import org.json.JSONObject
import kotlin.math.roundToInt

/** Build destinations from structural fields only. No server-supplied URL or message body is used. */
internal fun alertDestination(alert: JSONObject): String? {
    fun id(key: String) = segment(alert.text(key))
    fun nested(key: String, field: String) = segment(alert.obj(key).text(field))
    val channel = id("channelId")
    val thread = id("threadId")
    val message = id("messageId")
    val root = id("rootMessageId")
    val project = id("projectId")
    val task = id("taskId")
    val computer = id("executorId")
    val trigger = id("triggerId")
    return when (alert.text("kind")) {
        "supervisor_concern" -> {
            val user = nested("supervisorConcern", "memberUserId")
            val conversation = nested("supervisorConcern", "threadId")
            if (user.isEmpty() || conversation.isEmpty()) "/admin/people"
            else "/admin/people/$user/conversations?conversation=$conversation"
        }
        "safeguarding_case" -> "/admin/advanced/safeguarding" +
            nested("safeguardingCase", "caseId").suffix("/")
        "local_inference_health" -> "/settings/accounts?tab=ai" + id("localInferenceHostId").suffix("#local-inference-host-")
        "connection_health" -> "/settings/accounts?tab=mail"
        // The customer's conversation for a reply to one, otherwise the mailbox it left from.
        "mail_delivery" -> {
            val source = nested("mailDelivery", "source")
            val account = nested("mailDelivery", "accountId")
            when {
                id("commsConversationId").isNotEmpty() -> "/comms/conversations/" + id("commsConversationId")
                source.isEmpty() || account.isEmpty() -> "/channels/inbox"
                else -> "/channels/inbox/mail/$source/$account"
            }
        }
        "agent_model_health" -> "/admin/agents" + id("actorAgentId").suffix("/")
        // The shift itself; one that was removed opens the person's own calendar.
        "calendar_shift" -> "/calendar" + nested("calendarShift", "eventId").suffix("/events/")
        "executor_folder_sync" -> if (computer.isEmpty()) "/admin/computers" else "/admin/computers/$computer?tab=sync"
        "executor_session" -> {
            val session = nested("executorSession", "sessionId")
            if (computer.isEmpty() || session.isEmpty()) "/dev" else "/dev/$computer/$session"
        }
        "trigger_health" -> trigger.takeIf { it.isNotEmpty() }?.let { "/admin/automations/triggers/$it" }
        "automatic_membership_health" -> "/admin/people?tab=automatic" +
            id("automaticMembershipRuleId").suffix("&automaticMembershipRule=")
        "board_source_health" -> id("boardSourceId").takeIf { it.isNotEmpty() && project.isNotEmpty() }
            ?.let { "/projects/$project/settings?section=sources&source=$it" }
        "clients_attention" -> {
            val account = alert.obj("clientsAttention").text("reason") in
                setOf("channel_needs_reconnecting", "service_paused", "website_chat_busy")
            "/comms" + if (account) id("commsEndpointId").suffix("/accounts/")
                else id("commsConversationId").suffix("/conversations/")
        }
        "deep_crm_tools_changed" -> "/admin/apps/deep-crm?tab=agents"
        "deep_crm_sync_health" -> "/admin/apps/deep-crm"
        "sms_application_decision" -> nested("smsApplicationDecision", "applicationId").let {
            if (it.isEmpty()) "/admin/phone-numbers?tab=applications" else "/admin/phone-numbers/applications/$it"
        }
        "budget_alert" -> "/admin/usage"
        "billing_attention", "billing_funding_request" -> "/admin/billing"
        "workflow_run_failed" -> "/admin/automations?tab=workflows" + id("workflowRunId").suffix("&failedRuns=1&run=")
        "task_set_health" -> "/admin/automations" + id("taskSetId").suffix("/batch-jobs/")
        "task_due" -> {
            val entityId = nested("financeCompliance", "entityId")
            if (task.isEmpty() && entityId.isNotEmpty()) "/finance/live/compliance?entityId=$entityId"
            else "/comms/tasks" + task.suffix("/")
        }
        "task_assigned", "board_ticket_changed" -> if (project.isEmpty()) null else "/projects/$project/board" + task.suffix("?task=")
        "knowledge_published" -> id("knowledgePageId").takeIf { it.isNotEmpty() && project.isNotEmpty() }
            ?.let { "/projects/$project/docs?pageId=$it" }
        "knowledge_shared" -> "/knowledge-base/shared-with-me" + id("knowledgePageId").suffix("?pageId=")
        "approval_requested" -> if (channel.isEmpty()) null else "/channels/$channel"
        "call_missed" -> if (channel.isEmpty()) null else "/channels/$channel" + message.suffix("?message=")
        else -> {
            if (channel.isEmpty()) return null
            val target = "/channels/$channel"
            val conversation = if (thread.isNotEmpty() && (message.isNotEmpty() || root.isNotEmpty()))
                "/threads/$thread" + if (root != message) root.suffix("/replies/") else ""
            else ""
            target + conversation + message.suffix("?message=")
        }
    }
}

private fun String.suffix(prefix: String) = if (isEmpty()) "" else prefix + this

internal fun alertTitle(a: JSONObject, t: PageCopy): String {
    val name = a.text("actorDisplayName")
    val actor = name.ifEmpty { t("Someone") }
    val channel = a.text("channelLabel")
    return when (a.text("kind")) {
        "supervisor_concern" -> a.obj("supervisorConcern").text("reason").let {
            if (it.isEmpty()) t("Something to know about a conversation of %@", actor) else t("Something to know about %@: %@", actor, it)
        }
        "safeguarding_case" -> t("A safeguarding case is waiting for review")
        "sms_application_decision" -> a.obj("smsApplicationDecision").let {
            val code = it.text("country")
            val country = if (code.isEmpty()) "" else
                Locale.Builder().setRegion(code).build().getDisplayCountry(t.locale).ifEmpty { code }
            when (it.text("status")) {
                "approved" -> t("Your %@ SMS number application was approved — choose a number", country)
                "rejected" -> t("Your %@ SMS number application was rejected — see why", country)
                "expired" -> t("Your %@ SMS number application has expired", country)
                else -> t("An SMS number application was decided")
            }
        }
        "billing_attention" -> t(when (a.text("billingAttention")) {
            "low_credits" -> "Team credits are running low"
            "credits_exhausted" -> "The team has run out of credits"
            "payment_action_required" -> "A billing payment needs attention"
            "card_expired" -> "The team's payment card has expired"
            "auto_top_up_paused" -> "Automatic top-up has stopped"
            else -> "Team billing needs attention"
        })
        "billing_funding_request" -> t("A team member asked the billing manager to review billing")
        "budget_alert" -> {
            val budget = a.optJSONObject("budgetAlert") ?: return t("A budget needs your attention")
            val type = budget.text("scopeType")
            val scopeName = budget.text("scopeName")
            val scope = if (type == "organization") scopeName.ifEmpty { t("The organisation") }
                else t(if (type == "project") "project" else "team") + scopeName.suffix(": ")
            val period = t(when (budget.text("period")) { "weekly" -> "this week"; "yearly" -> "this year"; else -> "this month" })
            val used = budget.opt("percentUsed") as? Number
            when {
                budget.text("kind") == "blocked" -> t("%@ went over its budget %@", scope, period)
                used != null -> t("%@ has used %lld%% of its budget %@", scope, used.toDouble().roundToInt(), period)
                else -> t("%@ reached its budget’s warning level %@", scope, period)
            }
        }
        "team_invitation" -> {
            val invite = a.obj("metadata")
            val target = listOf(invite.text("orgName"), invite.text("teamName")).filter(String::isNotEmpty).joinToString(" · ")
            val sender = invite.text("invitedBy")
            when {
                target.isEmpty() -> t("You’ve been invited to a team")
                sender.isEmpty() -> t("You’re invited to %@", target)
                else -> t("%@ invited you to %@", sender, target)
            }
        }
        "trigger_health" -> scheduleStopped(a.text("scheduledTriggerFailure"), t)
        "deep_crm_tools_changed" -> a.text("deepCrmTeamName").let {
            if (it.isEmpty()) t("DeepCRM added or changed tools that need a grant")
            else t("DeepCRM added or changed tools for %@ that need a grant", it)
        }
        "deep_crm_sync_health" -> a.text("deepCrmTeamName").let {
            if (it.isEmpty()) t("DeepCRM sync needs you to sign in again")
            else t("DeepCRM sync for %@ needs you to sign in again", it)
        }
        "automatic_membership_health" -> a.text("automaticMembershipRuleTeamName").let {
            if (it.isEmpty()) t("Automatic access needs reauthorization") else t("Automatic access to %@ needs reauthorization", it)
        }
        "board_source_health" -> t("A board source stopped syncing")
        "clients_attention" -> clientsAttention(a.optJSONObject("clientsAttention"), t)
        "executor_folder_sync" -> {
            val sync = a.obj("executorFolderSync")
            if (sync.text("type") == "conflict") return t("A synced file changed in two places and needs your decision.")
            t(when (sync.text("reason")) {
                "needs_reauthorization" -> "Document sync on one of your computers stopped. Allow it again."
                "root_missing" -> "One of your computers can no longer find its sync folder."
                "disk_full" -> "One of your computers ran out of disk space for synced documents."
                "held_deletes" -> "One of your computers is holding deletions until you decide."
                "engine_error" -> "Document sync on one of your computers hit a problem."
                else -> "Document sync on one of your computers needs a look."
            })
        }
        "connection_health" -> {
            val health = a.optJSONObject("connectionHealth")
                ?: return t("One of your email or calendar accounts stopped working. Open it to reconnect.")
            val account = health.text("account")
            val provider = if (health.text("provider") == "microsoft") "Microsoft" else "Google"
            when {
                health.text("provider") == "mailbox" -> t("Your mailbox %@ stopped signing in. Connect it again with its current password.", account)
                health.text("reason") == "calendar_not_allowed" -> t("%@ no longer lets Nessie read the calendar of %@. Allow the calendar again.", provider, account)
                else -> t("Your %@ account %@ stopped working. Sign in again to reconnect it.", provider, account)
            }
        }
        "mail_delivery" -> mailDelivery(a.optJSONObject("mailDelivery"), t)
        "agent_model_health" -> if (name.isEmpty()) t("One of your agents can’t work: its AI model isn’t answering")
            else t("%@ can’t work: its AI model isn’t answering", name)
        "executor_session" -> {
            val session = a.optJSONObject("executorSession") ?: return t("A coding session needs your attention")
            val reason = t(when (session.text("reason").let { if (it == "waiting") session.text("pendingKind") else it }) {
                "approval" -> "Needs your approval"
                "question" -> "Has a question"
                "secret" -> "Asks for a secret"
                "turn_finished" -> "Finished its turn"
                "failed" -> "Failed"
                "closed" -> "Closed"
                else -> "Needs your answer"
            })
            val title = session.text("title")
            val computer = session.text("executorLabel")
            when {
                title.isNotEmpty() && computer.isNotEmpty() -> t("%@: %@ on %@", reason, title, computer)
                title.isNotEmpty() -> "$reason: $title"
                computer.isNotEmpty() -> t("%@: a coding session on %@", reason, computer)
                else -> t("%@: a coding session", reason)
            }
        }
        "local_inference_health" -> t("Your local Ollama connection needs attention")
        "board_ticket_changed" -> t("A ticket you watch changed")
        "workflow_run_failed" -> t("A workflow run failed")
        "task_set_health" -> t("A batch job needs attention")
        "approval_requested" -> if (name.isEmpty()) t("An agent needs your approval") else t("%@ needs your approval", actor)
        "task_due" -> {
            val compliance = a.optJSONObject("financeCompliance")
            val title = compliance?.text("title").orEmpty()
            val dueDate = compliance?.text("dueDate").orEmpty()
            when {
                a.text("taskId").isEmpty() && title.isNotEmpty() && dueDate.isNotEmpty() -> "$title ($dueDate)"
                a.text("taskId").isEmpty() && title.isNotEmpty() -> title
                else -> t("A task reminder is due")
            }
        }
        "calendar_shift" -> calendarShift(a.optJSONObject("calendarShift"), actor, t)
        "task_assigned" -> t("%@ assigned work to you", actor)
        "knowledge_published" -> t("%@ published knowledge for you", actor)
        "knowledge_shared" -> t("%@ shared a document with you", actor)
        "call_missed" -> if (channel.isEmpty()) t("Missed call from %@", actor) else t("Missed call from %@ in %@", actor, channel)
        else -> when {
            !a.optBoolean("isAnnouncement") && channel.isEmpty() -> t("%@ mentioned you", actor)
            !a.optBoolean("isAnnouncement") -> t("%@ mentioned you in %@", actor, channel)
            channel.isEmpty() -> t("Posted an announcement")
            else -> t("%@ posted an announcement in %@", actor, channel)
        }
    }
}

/** Why an email came back or did not leave, as a clause: the composer says it too. */
internal fun mailDeliveryReason(code: String, t: PageCopy): String = t(when (code) {
    "address_not_found" -> "the address doesn’t exist"
    "domain_not_found" -> "the domain can’t receive email"
    "mailbox_full" -> "the recipient’s mailbox is full"
    "message_too_large" -> "the email is too large"
    "blocked" -> "a mail server blocked it"
    "gave_up" -> "the recipient’s mail server couldn’t be reached"
    "draft_changed" -> "its draft was changed or deleted before it left"
    "sign_in" -> "the mailbox couldn’t sign in"
    "server_unreachable" -> "the mail server didn’t respond"
    "access_ended" -> "you can no longer send from this mailbox"
    else -> "the mail server refused it"
})

/** The sender's own bell, so it names the address that failed and says why. */
private fun mailDelivery(mail: JSONObject?, t: PageCopy): String {
    if (mail == null) return t("An email you sent needs your attention")
    val account = mail.text("account")
    val recipient = mail.text("recipient")
    val reason = mailDeliveryReason(mail.text("reason"), t)
    val named = recipient.isNotEmpty()
    return when (mail.text("outcome")) {
        "unknown" -> if (named) t("We can’t tell whether an email from %@ to %@ was sent. Check the Sent folder before sending it again.", account, recipient)
            else t("We can’t tell whether an email from %@ was sent. Check the Sent folder before sending it again.", account)
        "not_sent" -> if (named) t("An email from %@ to %@ wasn’t sent: %@.", account, recipient, reason)
            else t("An email from %@ wasn’t sent: %@.", account, reason)
        else -> if (named) t("An email from %@ to %@ came back: %@.", account, recipient, reason)
            else t("An email from %@ came back: %@.", account, reason)
    }
}

private fun scheduleStopped(failure: String, t: PageCopy): String {
    val cause = when (failure) {
        "agent_run_failed" -> "The scheduled agent run failed."
        "workflow_run_failed" -> "The scheduled workflow run failed."
        "delivery_failed" -> "The schedule could not start after its final delivery attempt."
        else -> return t("A scheduled task stopped running")
    }
    return t(cause) + " " + t("Fix the error, then select Resume.")
}

/** The title and time are what they were when it happened: a removed shift has nothing left to read. */
private fun calendarShift(shift: JSONObject?, actor: String, t: PageCopy): String {
    if (shift == null) return t("Something changed on your calendar")
    val day = if (shift.optBoolean("allDay")) calendarEventInterval(shift)?.let {
        java.text.DateFormat.getDateInstance(java.text.DateFormat.MEDIUM, t.locale).format(it.start)
    }.orEmpty() else t.date(shift.text("start"))
    val what = listOf(shift.text("title"), day, shift.text("where")).filter(String::isNotEmpty).joinToString(" · ")
    val count = shift.optInt("count", 1)
    val said = (if (count > 1) t("%@, and %lld more", what, count - 1) else what) +
        shift.text("note").let { if (it.isEmpty()) "" else " ($it)" }
    return when (shift.text("reason")) {
        "published" -> t("New on your calendar: %@", said)
        "changed" -> t("Changed on your calendar: %@", said)
        "removed" -> t("Taken off your calendar: %@", said)
        "declined" -> t("%@ can't make it: %@", actor, said)
        "taken" -> t("%@ took a place: %@", actor, said)
        else -> t("Something changed on your calendar")
    }
}

private fun provider(code: String, t: PageCopy): String = when (code) {
    "whatsapp" -> "WhatsApp"
    "email" -> t("Email")
    else -> code.replaceFirstChar { it.uppercase() }
}

private fun clientsAttention(value: JSONObject?, t: PageCopy): String {
    if (value == null) return t("A Clients channel needs attention")
    val channel = value.text("channelLabel")
    val agent = value.text("agentName").ifEmpty { t("An agent") }
    val name = value.text("customerLabel")
    val customer = name.ifEmpty { t("a customer") }
    return when (value.text("reason")) {
        "channel_needs_reconnecting" -> t("%@ on %@ needs reconnecting", channel, provider(value.text("provider"), t))
        "website_chat_busy" ->
            t("%@: today’s automatic replies reached your alert number. The agent keeps answering", channel)
        "nessie_support_report" -> t("%@ reported a problem to Nessie Support", customer)
        "service_paused" -> t("A service on %@ stopped: whoever saved it no longer manages the channel. A manager saves it again to resume it", channel)
        "agent_needs_help" -> if (name.isEmpty()) t("%@ needs help with a customer", agent) else t("%@ needs help with %@", agent, name)
        "customer_hot_lead" -> t("%@ marked %@ as a hot lead", agent, customer)
        "customer_complaint" -> t("%@ flagged a complaint from %@", agent, customer)
        "customer_needs_review" -> t("%@ asks you to look at the conversation with %@", agent, customer)
        "customer_message_flagged" -> t("A message from %@ did not read as an ordinary customer message", customer)
        "customer_screening_limit" -> t("%@: today’s message checks on this channel are used up, so the agent’s replies wait for a person until tomorrow", customer)
        else -> if (name.isEmpty()) t("Automatic replies to a customer are paused") else t("Automatic replies to %@ are paused", name)
    }
}
