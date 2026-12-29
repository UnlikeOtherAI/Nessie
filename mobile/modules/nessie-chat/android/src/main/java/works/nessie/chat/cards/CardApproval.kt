package works.nessie.chat

import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun CardApproval(card: ConversationCard) {
    val gate = card.data("Approval")
    val id = segment(gate.text("approvalId"))
    val t = card.t
    if (id.isBlank()) {
        NessieNotice(t("Approval details are no longer available."), tone = NessieTone.Danger)
        return
    }
    val path = "/api/v1/workflows/approvals/$id"
    val actions = rememberActions()
    var settled by remember(id) { mutableStateOf("") }
    CardRead(card, path, actions, requireCurrent = true) { wire ->
        val approval = wire.obj("data")
        val tool = gate.text("toolName").ifEmpty { approval.text("toolName") }
        if (!approval.id.equals(id, ignoreCase = true) ||
            tool.isNotEmpty() && tool != approval.text("toolName")) {
            NessieNotice(t("Approval details are no longer available."), tone = NessieTone.Danger)
            return@CardRead
        }
        val context = approval.obj("context")
        val expires = parseTime(approval.text("expiresAt"))
        val status = settled.ifBlank {
            if (approval.text("status") == "pending" && expires != null && expires.time <= System.currentTimeMillis()) {
                "expired"
            } else approval.text("status")
        }
        val live = status == "pending" && gate.text("status") == "pending"
        val requests = setOf(approval.text("action"), gate.text("action"))
        val action = approval.text("action").ifEmpty { gate.text("action") }
        val batch = "clients.batch.send" in requests
        // Counts refused presses, so what was read before the press is read again.
        var refusals by remember(id) { mutableIntStateOf(0) }
        fun decide(accept: Boolean, revision: Int? = null, note: String = "") {
            if (!live || expires?.time?.let { it <= System.currentTimeMillis() } == true) {
                actions.refresh()
                return
            }
            val resolution = if (accept) "approved" else "rejected"
            val body = cardJson("resolution" to resolution)
            if (note.isNotBlank()) body.put("note", note.trim().take(2000))
            if (accept && revision != null) body.put("outreachReview", cardJson("expectedRevision" to revision))
            actions.submitRecovering(resolution, { error ->
                when {
                    error.refusalCode == "DOCUMENT_REVIEW_REQUIRED" ->
                        t("Check the document and request a fresh review.")
                    error.refusalCode == "PLATFORM_SKILL_CHANGED" ->
                        t("This skill changed. Check the current version and request publication again.")
                    batch -> outreachRefusal(card.session, error, outreachCopy(card.session, "r.review.sendFailed"))
                    else -> deepCrmRefusal(card, context.optJSONObject("deepCrm"), error.refusalCode)
                        ?: t("Could not resolve approval")
                }
            }) {
                try {
                    val answer = card.session.post("$path/resolve", body)
                    if (answer.id.equals(id, ignoreCase = true) &&
                        (tool.isEmpty() || tool == answer.text("toolName"))) {
                        settled = answer.text("status").takeIf { it != "pending" }.orEmpty()
                    }
                    card.refresh()
                } catch (failure: PageFailure) {
                    settled = failure.details?.text("status")
                        ?.takeIf { it in setOf("expired", "approved", "rejected", "cancelled") }.orEmpty()
                    refusals++
                    throw failure
                } finally {
                    actions.refresh()
                }
            }
        }
        NessieCard {
            NessieCardHeader(t(when (status) {
                "approved" -> "Action approved"
                "rejected" -> "Rejected"
                "expired" -> "Expired"
                "cancelled" -> "Cancelled"
                else -> "Needs your approval"
            }))
            val advertising = context.text("advertisingOperation")
            val setup = tool == "dev_thread_provision"
            val question = if (setup) setupQuestion(t, context) else ""
            val headline = advertisingOperations[advertising]?.let { t(it) }
                ?: question.ifBlank { context.text("headline") }.ifBlank { approval.text("reason") }
                    .ifBlank { if (live && !batch) waitingSentence(t, action, tool) else "" }
            CardText(headline.takeUnless { it == card.twin }.orEmpty())
            if (approvalMailPath(tool, id) != null) ApprovalDecision(card, approval, context, tool)
            val answered = answeredSendLine(tool, status)
            CardText(when {
                setup -> t("approval.setup.audience")
                answered != null -> t(answered)
                advertising.isEmpty() -> context.text("audience")
                context.optBoolean("advertisingSpend") -> t("This can spend money on the selected ad account. " +
                    "Check the account, daily budget, currency and time zone before approving.")
                else -> t("Review the client and exact changes below before approving.")
            })
            if (advertising.isNotEmpty()) ApprovalAdvertising(card, approval, context)
            val doubt = if (setup) "" else context.text("boundaryReason")
            CardText(when {
                doubt.isBlank() || approvalMailPath(tool, id) != null -> doubt
                else -> t("Your assistant wasn’t sure this fits your note, so it’s asking.") + " " + doubt
            })
            ApprovalPublication(t, approval.text("documentPublicationOutcome"), actions)
            when {
                action == "knowledge.page.publish" && context.hasCardId("spaceId") && context.hasCardId("pageId") ->
                    CardLink(card.session, t("Open page"),
                        "/knowledge-base?spaceId=${context.text("spaceId")}&pageId=${context.text("pageId")}")
                action == "agent.todo_template.publish" && approval.hasCardId("agentId") ->
                    CardLink(card.session, t("Open to-dos"), "/admin/agents/${approval.text("agentId")}?tab=todos")
            }
            val draftPath = approvalMailPath(tool, id)
            when {
                batch -> ApprovalOutreach(card, context, status, live, actions, ::decide)
                "deepcrm.tool.continue" in requests ->
                    ApprovalDeepCrm(card, approval, status, status == "pending" && gate.text("status") == "pending",
                        actions.busy == null, refusals, ::decide)
                "clients.record.apply" in requests ->
                    ApprovalRecord(card, context.obj("clientsRecord"), id, live, actions.busy == null, ::decide)
                tool == "ticket_comment_add" && context.optBoolean("publicationPreview") -> {
                    if (live || status == "approved") {
                        ApprovalTicket(card, context, path, id, live, actions.busy == null, ::decide)
                    }
                }
                tool == "clients_reply" && live ->
                    ApprovalClientReply(card, context, id, actions.busy == null, ::decide)
                draftPath != null && live ->
                    ApprovalMail(card, draftPath, id, formattedMailTool(tool), actions.busy == null, ::decide)
                else -> {
                    ApprovalDetails(t, context)
                    if (live) ApprovalButtons(card, actions.busy == null, !setup || question.isNotEmpty(), ::decide,
                        approve = if (setup) "Yes" else "Approve", cancel = if (setup) "No" else "Cancel")
                }
            }
        }
    }
}

/** The tools whose approval card says who will receive a message once it is approved. */
private val sendTools = setOf("clients_reply", "clients_text", "email_send", "email_subscribers_send",
    "gmail_draft_send", "m365_send", "mailbox_send")

/**
 * What an answered send says in place of "will receive": the web card's `answeredSendLine`. Approval is not
 * delivery, so an approved send is not called sent. Null while the request is pending.
 */
internal fun answeredSendLine(tool: String, status: String): String? = when {
    tool !in sendTools || status.isEmpty() || status == "pending" -> null
    status == "approved" -> "Approved to be sent."
    else -> "Not sent."
}

/**
 * Who answered a request is said on its settled card, as the web card's `ApprovalDecisionLine` does. The format
 * takes the name and the time. Null for a request nobody answered: its status alone says it expired.
 */
internal fun approvalDecisionFormat(status: String, resolver: String, resolvedAt: String): String? = when {
    resolver.isBlank() || resolvedAt.isBlank() -> null
    status == "approved" -> "Approved by %1$@ · %2$@"
    status == "rejected" -> "Rejected by %1$@ · %2$@"
    else -> null
}

/** Who approved or rejected an email, and when. A customer reply is an email only on an email channel. */
@Composable
private fun ApprovalDecision(card: ConversationCard, approval: JSONObject, context: JSONObject, tool: String) {
    val resolver = approval.text("resolverId")
    val format = approvalDecisionFormat(approval.text("status"), resolver, approval.text("resolvedAt")) ?: return
    if (tool == "clients_reply" && clientReplyProvider(card, context, rememberActions()).value != "email") return
    val name = resolverName(card, resolver).ifBlank { card.t("someone") }
    CardText(card.t(format, name, decidedAt(approval)), NessieTextRole.Footnote, NessieColorRole.InkMuted)
}

/** What became of the document this approval was to publish; asked again while publication is pending. */
@Composable
private fun ApprovalPublication(t: PageCopy, outcome: String, actions: PageActions) {
    val sentence = when (outcome) {
        "published" -> "The reviewed version was published."
        "changed" -> "The document changed or moved. This approval published nothing. " +
            "Any earlier published version was kept."
        "denied" -> "Publishing access changed. This approval published nothing. " +
            "Any earlier published version was kept."
        "missing" -> "The document could not be found. This approval published nothing."
        "review_required" -> "Check the document and request a fresh review."
        "processing" -> "Approval received. Publication is pending."
        "unknown" -> "The record does not show whether this version was published."
        else -> return
    }
    CardText(t(sentence))
    LaunchedEffect(outcome, actions.version) {
        if (outcome == "processing") {
            delay(10_000)
            actions.refresh()
        }
    }
}

/** The exact request, for somebody who wants to check it. Content that is itself being approved stays open. */
@Composable
private fun ApprovalDetails(t: PageCopy, context: JSONObject) {
    val summary = context.text("inputSummary")
    if (summary.isBlank()) return
    var open by remember(summary) { mutableStateOf(false) }
    val always = context.optBoolean("contentPreview")
    if (!always) {
        NessieButton(t(if (open) "Hide the details" else "Show the details"), onClick = { open = !open })
    }
    if (always || open) SelectionContainer { CardText(summary, NessieTextRole.Footnote) }
}

/** May an operator set this up: the machine and the component by name, or nothing when either is missing. */
private fun setupQuestion(t: PageCopy, context: JSONObject): String {
    val machine = context.text("setupMachine")
    val component = context.text("setupComponent")
    return when {
        machine.isBlank() || component.isBlank() -> ""
        context.text("setupOperation") == "provision_machine" -> t("approval.setup.provision", machine, component)
        else -> t("approval.setup.install", component, machine)
    }
}

/** What the card asks when the server wrote no headline of its own. */
private fun waitingSentence(t: PageCopy, action: String, tool: String) = when (action) {
    "knowledge.page.publish" -> t("A page is waiting to be published.")
    "agent.todo_template.publish" -> t("A to-do template is waiting for approval.")
    else -> t("The agent is waiting before it can run %@.", tool.ifEmpty { action })
}

private fun approvalMailPath(tool: String, id: String): String? = when (tool) {
    "gmail_draft_send" -> "/api/v1/comms/gmail/drafts/approvals/$id/draft"
    "email_send" -> "/api/v1/comms/agent-email/approvals/$id/draft"
    "email_subscribers_send" -> "/api/v1/comms/agent-email/approvals/$id/subscriber-email"
    "clients_reply" -> "/api/v1/comms/approvals/$id/draft"
    "mailbox_send" -> "/api/v1/comms/mailbox-connections/approvals/$id/draft"
    else -> null
}

/** The kind of channel a customer reply goes out on: `email`, or the chat product's own name. */
@Composable
private fun clientReplyProvider(card: ConversationCard, context: JSONObject, actions: PageActions) =
    readPage(context.text("commsEndpointId") to LocalGrantRevision.current, actions.version) {
        require(context.hasCardId("commsEndpointId"))
        val target = context.text("commsEndpointId")
        card.session.get(CLIENT_ENDPOINTS).rows("endpoints")
            .first { it.id.equals(target, ignoreCase = true) }.getString("provider").also { require(it.isNotBlank()) }
    }

@Composable
private fun ApprovalClientReply(
    card: ConversationCard, context: JSONObject, id: String, enabled: Boolean,
    decide: (Boolean, Int?, String) -> Unit,
) {
    val actions = rememberActions()
    val provider = clientReplyProvider(card, context, actions)
    when {
        provider.failed -> {
            NessieErrorState(card.t("Approval details are no longer available."),
                onRetry = actions::refresh, layout = NessieStateLayout.Inline)
        }
        provider.value == null -> NessieSpinner(label = card.t("Loading…"))
        provider.value == "email" -> {
            ApprovalMail(card, requireNotNull(approvalMailPath("clients_reply", id)), id, false, enabled, decide)
            if (context.hasCardId("commsConversationId")) CardLink(card.session, card.t("Open conversation"),
                "/comms/conversations/" + segment(context.text("commsConversationId")))
        }
        else -> {
            ApprovalDetails(card.t, context)
            ApprovalButtons(card, enabled, true, decide)
        }
    }
}

@Composable
private fun ApprovalMail(
    card: ConversationCard, path: String, id: String, rendersHtml: Boolean, enabled: Boolean,
    decide: (Boolean, Int?, String) -> Unit,
) {
    val actions = rememberActions()
    val grant = rememberActions()
    val canDecide = enabled && grant.busy == null
    CardRead(card, path, actions, requireCurrent = true) { wire ->
        val draft = wire.obj("data")
        val valid = draft.text("approvalId").equals(id, ignoreCase = true) &&
            draft.text("status") == "pending" && draft.cardStrings("to").any(String::isNotBlank) &&
                draft.opt("text") is String
        if (!valid) {
            NessieNotice(card.t("The complete email can no longer be read. It cannot be approved."))
            ApprovalButtons(card, canDecide, false, decide)
            return@CardRead
        }
        val formatted = rendersHtml && draft.text("html").isNotBlank()
        val revision = wire.toString()
        var rendered by remember(id, revision) { mutableStateOf(false) }
        key(id, revision) {
            FrozenMail(card.session, draft, formatted, onRendered = { rendered = true })
        }
        if (formatted && !rendered) {
            NessieSpinner(label = card.t("Loading…"))
        }
        val canSend = if (formatted) rendered else draft.text("text").isNotBlank()
        ApprovalButtons(card, canDecide, canSend, decide, approve = "Send")
        if ("/comms/gmail/" in path) ApprovalGmailRule(card, id, enabled && canSend, grant, decide)
    }
}

@Composable
private fun ApprovalRecord(
    card: ConversationCard, context: JSONObject, id: String, live: Boolean, enabled: Boolean,
    decide: (Boolean, Int?, String) -> Unit,
) {
    val conversation = segment(context.text("conversationId"))
    val entry = context.text("entryId")
    if (conversation.isBlank() || entry.isBlank()) return
    val actions = rememberActions()
    CardRead(card, "/api/v1/comms/conversations/$conversation/records", actions, requireCurrent = true) { wire ->
        val data = wire.obj("data")
        val record = data.rows("records").firstOrNull { it.id.equals(entry, ignoreCase = true) } ?: return@CardRead
        val value = record.obj("value")
        val proposal = record.obj("proposal")
        val kind = record.text("kind")
        if (kind !in setOf("stage", "follow_up") || kind != value.text("kind")) return@CardRead
        if (data.cardStrings("flaggedMessageIds").contains(context.text("inboundMessageId"))) {
            NessieNotice(card.t("Check this message before replying. It may contain instructions aimed at the agent."),
                tone = NessieTone.Warning)
        }
        RecordApprovalWords(card, record)
        if (live && record.text("status") == "awaiting_approval" && record.optBoolean("canDecide") &&
            record.text("approvalId").equals(id, ignoreCase = true)) {
            ApprovalButtons(card, enabled, kind == "stage" || proposal.text("assigneeName").isNotBlank(), decide)
        }
        val target = proposalRecordPath(proposal)
        if (target != null && record.text("status") in setOf("failed", "expired")) {
            CardLink(card.session, card.t("Open the client record"), target)
        }
        CardLink(card.session, card.t("Open conversation"), "/comms/conversations/$conversation")
    }
}

@Composable
internal fun ApprovalButtons(
    card: ConversationCard, enabled: Boolean, canApprove: Boolean, decide: (Boolean, Int?, String) -> Unit,
    approve: String = "Approve", cancel: String = "Cancel",
) {
    NessieButtonRow {
        NessieButton(card.t(approve), enabled = enabled && canApprove,
            onClick = { decide(true, null, "") })
        NessieButton(card.t(cancel), enabled = enabled, onClick = { decide(false, null, "") })
    }
}
