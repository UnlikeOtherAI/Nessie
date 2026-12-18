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
    CardRead(card, path, actions) { wire ->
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
        val live = status == "pending" && gate.text("status") == "pending" &&
            approval.opt("canResolve") != false
        fun decide(accept: Boolean, revision: Int? = null, note: String = "") {
            if (!live || expires?.time?.let { it <= System.currentTimeMillis() } == true) {
                actions.refresh()
                return
            }
            val resolution = if (accept) "approved" else "rejected"
            val body = cardJson("resolution" to resolution)
            if (note.isNotBlank()) body.put("note", note.trim().take(2000))
            if (accept && revision != null) body.put("outreachReview", cardJson("expectedRevision" to revision))
            actions.submit(resolution, t("Could not resolve approval")) {
                try {
                    val answer = card.session.post("$path/resolve", body)
                    if (answer.id.equals(id, ignoreCase = true) && (tool.isEmpty() || tool == answer.text("toolName"))) {
                        settled = answer.text("status").takeIf { it != "pending" }.orEmpty()
                    }
                    card.refresh()
                } catch (failure: PageFailure) {
                    settled = failure.detail?.text("status")
                        ?.takeIf { it in setOf("expired", "approved", "rejected", "cancelled") }.orEmpty()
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
            CardText(context.text("headline").ifBlank { approval.text("reason") }.takeUnless { it == card.twin }.orEmpty())
            CardText(context.text("audience"))
            CardText(context.text("boundaryReason"))
            val requests = setOf(approval.text("action"), gate.text("action"))
            val draftPath = approvalMailPath(tool, id)
            when {
                "clients.batch.send" in requests && live ->
                    ApprovalOutreach(card, context.text("batchId"), actions.busy == null, ::decide)
                "deepcrm.tool.continue" in requests ->
                    ApprovalDeepCrm(card, context.obj("deepCrm"), live, actions.busy == null, ::decide)
                "clients.record.apply" in requests ->
                    ApprovalRecord(card, context.obj("clientsRecord"), id, live, actions.busy == null, ::decide)
                tool == "ticket_comment_add" && context.optBoolean("publicationPreview") ->
                    ApprovalTicket(card, path, id, live, actions.busy == null, ::decide)
                tool == "clients_reply" && live ->
                    ApprovalClientReply(card, context, id, actions.busy == null, ::decide)
                draftPath != null && live ->
                    ApprovalMail(card, draftPath, id, formattedMailTool(tool), actions.busy == null, ::decide)
                else -> {
                    SelectionContainer { CardText(context.text("inputSummary")) }
                    ApprovalValues(context.obj("arguments"))
                    if (live) ApprovalButtons(card, actions.busy == null, true, ::decide)
                }
            }
        }
    }
}

@Composable
private fun ApprovalValues(values: JSONObject) {
    values.keys().forEach { key ->
        val item = values.opt(key)
        if (item != null && item != JSONObject.NULL) NessieListRow(key, subtitle = item.toString())
    }
}

private fun approvalMailPath(tool: String, id: String): String? = when (tool) {
    "gmail_draft_send" -> "/api/v1/comms/gmail/drafts/approvals/$id/draft"
    "email_send" -> "/api/v1/comms/agent-email/approvals/$id/draft"
    "email_subscribers_send" -> "/api/v1/comms/agent-email/approvals/$id/subscriber-email"
    "clients_reply" -> "/api/v1/comms/approvals/$id/draft"
    "mailbox_send" -> "/api/v1/comms/mailbox-connections/approvals/$id/draft"
    else -> null
}

@Composable
private fun ApprovalClientReply(
    card: ConversationCard, context: JSONObject, id: String, enabled: Boolean,
    decide: (Boolean, Int?, String) -> Unit,
) {
    val actions = rememberActions()
    val provider = readPage(context.text("commsEndpointId") to LocalGrantRevision.current, actions.version) {
        require(context.hasCardId("commsEndpointId"))
        val target = context.text("commsEndpointId")
        card.session.get(CLIENT_ENDPOINTS).rows("endpoints")
            .first { it.id.equals(target, ignoreCase = true) }.getString("provider").also { require(it.isNotBlank()) }
    }
    when {
        provider.failed -> NessieErrorState(card.t("Approval details are no longer available."),
            onRetry = actions::refresh, layout = NessieStateLayout.Inline)
        provider.value == null -> NessieSpinner(label = card.t("Loading…"))
        provider.value == "email" -> {
            ApprovalMail(card, requireNotNull(approvalMailPath("clients_reply", id)), id, false, enabled, decide)
            if (context.hasCardId("commsConversationId")) CardLink(card.session, card.t("Open conversation"),
                "/comms/conversations/" + segment(context.text("commsConversationId")))
        }
        else -> {
            SelectionContainer { CardText(context.text("inputSummary")) }
            ApprovalValues(context.obj("arguments"))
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
    var reviewed by remember { mutableStateOf(false) }
    CardRead(card, path, actions) { wire ->
        val draft = wire.obj("data")
        val valid = draft.text("approvalId").equals(id, ignoreCase = true) &&
            draft.text("status") == "pending" && draft.cardStrings("to").any(String::isNotBlank) && draft.opt("text") is String
        if (!valid) {
            NessieNotice(card.t("The complete email can no longer be read. It cannot be approved."))
            ApprovalButtons(card, enabled, false, decide)
            return@CardRead
        }
        val formatted = rendersHtml && draft.text("html").isNotBlank()
        FrozenMail(card.session, draft, formatted)
        if (formatted) {
            NessieSwitchRow(card.t("Show the details"), reviewed, onChange = { reviewed = it })
            if (reviewed) NessieText(draft.text("html"), selectable = true)
            NessieNotice(card.t("The complete email can no longer be read. It cannot be approved."),
                tone = NessieTone.Warning)
            NessieLink(card.t("Open in web"), { card.session.emit("present-web") })
        }
        ApprovalButtons(card, enabled, draft.text("text").isNotBlank() && !formatted, decide, send = true)
    }
}

@Composable
private fun ApprovalTicket(
    card: ConversationCard, path: String, id: String, live: Boolean, enabled: Boolean,
    decide: (Boolean, Int?, String) -> Unit,
) {
    val actions = rememberActions()
    CardRead(card, "$path/ticket-comment", actions) { wire ->
        val draft = wire.obj("data")
        val valid = draft.text("approvalId").equals(id, ignoreCase = true) &&
            draft.obj("destination").text("provider") == "linear" && draft.opt("body") is String
        if (valid) {
            val target = draft.obj("destination")
            NessieCardHeader(target.text("ticketTitle"), eyebrow = target.text("externalKey"))
            SelectionContainer { NessieText(draft.text("body")) }
            draft.rows("files").forEach { file ->
                val fileId = segment(file.id)
                val download = "$path/ticket-comment/files/$fileId"
                if (fileId.isNotEmpty() && file.text("previewPath") == download) {
                    CardDownload(card, actions, file.text("filename"), download, file.text("filename"))
                }
            }
        }
        if (live && valid && draft.rows("files").isNotEmpty()) {
            NessieLink(card.t("Open in web"), { card.session.emit("present-web") })
        }
        if (live) ApprovalButtons(card, enabled, valid && draft.text("state") == "pending" &&
            draft.rows("files").isEmpty(), decide)
    }
}

@Composable
private fun ApprovalOutreach(
    card: ConversationCard, id: String, enabled: Boolean, decide: (Boolean, Int?, String) -> Unit,
) {
    val actions = rememberActions()
    val path = "/api/v1/comms/outreach/batches/${segment(id)}/review"
    val read = readPage(id, actions.version) {
        if (segment(id).isEmpty()) throw PageFailure("BATCH_NOT_FOUND")
        repeat(1200) { index ->
            val result = card.session.post(path, if (index == 0) cardJson("restart" to true) else JSONObject())
            if (!result.obj("batch").id.equals(id, ignoreCase = true)) throw PageFailure("BATCH_MISMATCH")
            if (result.optJSONObject("preview") != null) return@readPage result
            delay(250)
        }
        throw PageFailure("BATCH_REVIEW_TIMED_OUT")
    }
    if (read.loading) NessieSpinner(label = card.t("Loading…"))
    if (read.failed) NessieErrorState(card.t("The batch could not be reviewed."), onRetry = actions::refresh)
    val result = read.value
    val preview = result?.obj("preview") ?: JSONObject()
    val revision = result?.obj("batch")?.optInt("revision") ?: 0
    val recipients = preview.optInt("recipients")
    val valid = preview.text("batchId").equals(id, ignoreCase = true) && revision > 0 &&
        preview.text("channel") in setOf("email", "sms", "whatsapp") &&
        preview.text("purpose") in setOf("marketing", "service")
    if (valid) {
        val endpoint = preview.obj("endpoint")
        NessieCardHeader(preview.text("name"), status = recipients.toString())
        CardText(endpoint.text("label"))
        CardText(endpoint.text("address"))
        CardText(card.t.date(preview.text("scheduledFor")))
        ApprovalValues(preview.obj("estimate"))
        ApprovalValues(preview.obj("skipped"))
        preview.rows("languages").forEach { language ->
            NessieCardHeader(language.text("language"), status = language.optInt("recipients").toString())
            CardText(language.obj("sample").text("subject"))
            CardText(language.obj("sample").text("body"))
        }
        CardLink(card.session, card.t("Open %@", preview.text("name")), "/comms/outreach/batches/${segment(id)}")
    }
    ApprovalButtons(card, enabled, valid && recipients > 0,
        { accept, _, note -> decide(accept, revision, note) }, send = true)
}

@Composable
private fun ApprovalDeepCrm(
    card: ConversationCard, context: JSONObject, live: Boolean, enabled: Boolean,
    decide: (Boolean, Int?, String) -> Unit,
) {
    val t = card.t
    val confirm = context.text("kind") == "confirm"
    val team = card.session.route.team
    if (team.isBlank() || !context.text("teamId").equals(team, ignoreCase = true) ||
        context.text("kind") !in setOf("confirm", "approval") || context.text("tool").isBlank() ||
        context.opt("argumentsSummary") !is String) return
    val requested = context.text("requesterUserId").equals(card.session.route.user, ignoreCase = true)
    CardText(context.text("message"))
    NessieText(t("%1$@ · asked by %2$@ · in DeepCRM for %3$@", context.text("agentName"),
        context.text("requesterName").ifBlank { t("someone") }, context.text("teamName").ifBlank { t("this team") }))
    NessieListRow(context.text("tool"), subtitle = context.text("argumentsSummary"))
    if (!live) return
    val actions = rememberActions()
    var note by remember { mutableStateOf("") }
    CardRead(card, "/api/v1/integrations/products", actions) { wire ->
        val viewer = wire.rows("data").firstOrNull { it.text("slug") == "deep-crm" }?.obj("crm")?.obj("viewer")
        val role = viewer?.text("role")
        val signedIn = viewer?.optBoolean("signedIn") == true
        val required = context.text("requiredRole")
        val canAnswer = signedIn && if (confirm) requested else !requested &&
            (role == "owner" || role == "admin" && required in setOf("", "admin"))
        if (!canAnswer) {
            NessieNotice(t(when {
                !confirm && requested -> "You asked for this; someone else must approve it."
                !signedIn -> "DeepCRM's state for this team could not be read."
                required == "owner" -> "A different team owner must approve this."
                else -> "A different team admin or owner must approve this."
            }))
        } else {
            if (!confirm) NessieTextField(note, { note = it }, t("Note (optional)"), enabled = enabled, maxLength = 2000)
            NessieButtonRow {
                NessieButton(t(if (confirm) "Confirm" else "Approve"), enabled = enabled,
                    onClick = { decide(true, null, note) })
                NessieButton(t(if (confirm) "Don't" else "Reject"), enabled = enabled,
                    onClick = { decide(false, null, note) })
            }
        }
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
    CardRead(card, "/api/v1/comms/conversations/$conversation/records", actions) { wire ->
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
        CardText(record.obj("agent").text("name"))
        CardText(proposal.text("clientLabel"))
        if (kind == "stage") {
            CardText(proposal.text("currentStage"))
            CardText(value.text("stage"))
        } else {
            CardText(value.text("title"))
            CardText(value.text("dueDate"))
            CardText(proposal.text("assigneeName"))
        }
        if (live && record.text("status") == "awaiting_approval" && record.optBoolean("canDecide") &&
            record.text("approvalId").equals(id, ignoreCase = true)) {
            ApprovalButtons(card, enabled, kind == "stage" || proposal.text("assigneeName").isNotBlank(), decide)
        }
        CardLink(card.session, card.t("Open conversation"), "/comms/conversations/$conversation")
    }
}

@Composable
private fun ApprovalButtons(
    card: ConversationCard, enabled: Boolean, canApprove: Boolean, decide: (Boolean, Int?, String) -> Unit,
    send: Boolean = false,
) {
    NessieButtonRow {
        NessieButton(card.t(if (send) "Send" else "Approve"), enabled = enabled && canApprove,
            onClick = { decide(true, null, "") })
        NessieButton(card.t("Cancel"), enabled = enabled, onClick = { decide(false, null, "") })
    }
}
