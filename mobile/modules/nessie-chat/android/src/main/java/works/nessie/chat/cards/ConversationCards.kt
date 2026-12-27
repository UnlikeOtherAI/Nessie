package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import java.net.URI

private val cardParts = linkedMapOf(
    "SelectedEvidence" to "investigation", "MessageReference" to "messageRef",
    "Approval" to "approvalGate", "VoiceCall" to "voiceCall", "IntegrationResults" to "uiCards",
    "DashboardWidgets" to "dashboardEmbeds", "Dashboard" to "dashboardPresentation",
    "Tickets" to "taskListPresentation", "RecordList" to "referenceList", "Mail" to "mailSurfaceDoorway",
    "AppSetup" to "appSetupCard", "ContinueRun" to "runStop", "RestartRun" to "runRestart",
    "AgentCard" to "agentCard", "Outcome" to "outcomeJobId", "Specialists" to "specialistTeamRef",
    "SearchResults" to "webSearch", "Progress" to "todoRef", "Handoff" to "agentHandoffDoorway",
    "Conversation" to "conversationRef", "Research" to "researchRunRef", "ResearchNotice" to "deepWaterNotice",
    "Outbox" to "outboxRequestRef", "Table" to "tableRef", "WorkflowRun" to "workflowRun",
    "WorkflowPreview" to "workflowPreview", "TicketWorkEvent" to "ticketWorkEvent",
    "TicketWorkStarted" to "ticketWorkStarted",
)

private val cardKinds = mapOf(
    "comms_connect" to "ConnectComms", "email_account_connect" to "ConnectEmail",
    "google_scope_request" to "Permissions", "microsoft_scope_request" to "Permissions",
    "allowed_by_rule" to "RuleReceipt",
)
private val replacingCards = setOf(
    "AgentCard", "SearchResults", "Research", "Outbox", "Tickets", "Specialists", "Outcome",
    "TicketWorkStarted", "RecordList", "Table", "VoiceCall",
)

internal fun JSONArray.cardStrings() = (0 until length()).map { opt(it) as? String ?: "" }
internal fun JSONObject.cardStrings(name: String) = optJSONArray(name)?.cardStrings().orEmpty()
internal fun JSONObject.cardScalar(name: String) = when (val value = opt(name)) {
    is String, is Number -> value.toString()
    else -> ""
}
internal fun cardJson(vararg fields: Pair<String, Any?>) =
    JSONObject().apply { fields.forEach { (name, value) -> put(name, value ?: JSONObject.NULL) } }

internal val cardUuid = Regex("[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")
internal fun JSONObject.hasCardId(name: String) = cardUuid.matches(text(name))
private fun JSONObject.cardVersionOne() = opt("schemaVersion") is Number && optDouble("schemaVersion") == 1.0

private fun carriesCard(name: String, meta: JSONObject, role: String): Boolean {
    val field = cardParts.getValue(name)
    val item = meta.obj(field)
    return when (name) {
        "IntegrationResults" -> meta.rows(field).isNotEmpty()
        "DashboardWidgets" -> meta.rows(field).any { it.text("embedId").isNotBlank() }
        "AgentCard" -> item.cardVersionOne() && item.hasCardId("cardId")
        "Tickets" -> item.cardStrings("taskIds").let { ids ->
            item.cardVersionOne() && ids.size in 1..200 && ids.all(cardUuid::matches) && ids.distinct() == ids
        }
        "RecordList" -> role == "assistant" && item.cardVersionOne() &&
            item.text("kind") in setOf("documents", "email", "crm")
        "SelectedEvidence" -> role == "user" && meta.text("authorship") == "person" &&
            item.obj("selection").let { selection ->
                when (selection.text("kind")) {
                    "search" -> selection.hasCardId("messageId") && selection.text("url").isNotEmpty()
                    "chart" -> selection.hasCardId("embedId") && selection.cardScalar("period").isNotEmpty()
                    else -> false
                }
            }
        "Specialists" -> item.hasCardId("rootAgentId") && item.hasCardId("revision")
        "SearchResults" -> item.cardVersionOne() && item.text("query").isNotEmpty() &&
            item.rows("results").isNotEmpty()
        "Research" -> item.cardVersionOne() && item.hasCardId("runId")
        "Outbox" -> item.hasCardId("requestId")
        "Outcome" -> meta.hasCardId(field)
        "VoiceCall" -> item.hasCardId("voiceSessionId")
        "MessageReference" -> item.hasCardId("messageId")
        "Dashboard" -> item.cardVersionOne() && item.hasCardId("dashboardId")
        "ContinueRun" -> item.optBoolean("continuable") && item.text("checkpointId").isNotEmpty()
        "Progress" -> item.hasCardId("todoId")
        "Handoff" -> item.hasCardId("channelId") && item.hasCardId("threadId") &&
            item.text("targetName").isNotEmpty()
        "Conversation" -> listOf("channelId", "threadId", "agentId").all(item::hasCardId)
        "ResearchNotice" -> item.hasCardId("runId") && item.text("kind") in setOf("result", "blocked", "failed")
        "Table" -> item.hasCardId("tableId")
        "WorkflowRun" -> item.hasCardId("workflowRunId") && item.hasCardId("installationId") &&
            item.text("status").isNotEmpty()
        "WorkflowPreview" -> item.hasCardId("workflowTemplateId")
        "TicketWorkEvent" -> role == "system"
        "TicketWorkStarted" -> role == "assistant" && item.hasCardId("taskId") && (
            (item.cardVersionOne() && item.hasCardId("workId") && item.length() == 3) ||
                (item.opt("schemaVersion") is Number && item.optDouble("schemaVersion") == 2.0 && item.length() == 2)
            )
        else -> meta.optJSONObject(field) != null
    }
}

internal fun conversationCardParts(message: JSONObject): List<String> {
    if (message.optBoolean("restricted") || !message.isNull("deletedAt")) return emptyList()
    val metadata = message.obj("metadata")
    val available = cardParts.keys.filter { carriesCard(it, metadata, message.text("role")) }.toMutableList()
    val card = metadata.obj("card")
    val kind = cardKinds[card.text("kind")]
    if (kind != null && when (kind) {
            "Permissions" -> card.text("capabilityId").isNotEmpty()
            "RuleReceipt" -> card.opt("headline") is String
            else -> true
        }) available.add(kind)
    if (message.isNull("chatSurface")) return available
    val wire = message.obj("chatSurface")
    val graph = wire.obj("createSurface")
    val source = graph.obj("dataModel").obj("source")
    val components = graph.rows("components")
    if (wire.text("version") != "1.0" || graph.text("catalogId") != "nessie.works:chat/v1" ||
        graph.text("surfaceId") != "message/" + message.id || source.text("messageId") != message.id ||
        source.text("threadId") != message.text("threadId") || components.size !in 2..64 ||
        graph.optJSONArray("components")?.length() != components.size) return emptyList()
    val nodes = components.associateBy { it.id }
    if (nodes.size != components.size) return emptyList()
    val root = nodes["root"] ?: return emptyList()
    if (root.text("component") != "Column" ||
        root.text("@catalogId") != "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json") return emptyList()
    val order = root.cardStrings("children")
    if (order.size != nodes.size - 1 || order.toSet().size != order.size || order.any { name ->
            name.isEmpty() || name == "root" || nodes[name]?.let {
                it.text("component") == name && it.obj("source").text("@path") == "/source"
            } != true
        }) return emptyList()
    return order.filter(available::contains)
}

/** A message whose graph names a part this build does not know. */
private fun conversationCardsUnknown(message: JSONObject): Boolean {
    if (message.optBoolean("restricted") || !message.isNull("deletedAt") || message.isNull("chatSurface")) return false
    val root = message.obj("chatSurface").obj("createSurface").rows("components").firstOrNull { it.id == "root" }
    val known = cardParts.keys + cardKinds.values
    return root?.cardStrings("children").orEmpty().any { it !in known }
}

internal fun conversationCardsReplaceText(message: JSONObject): Boolean =
    conversationCardParts(message).any(replacingCards::contains)

internal class ConversationCard(
    val session: PageSession,
    val message: JSONObject,
    val channelId: String,
    val threadId: String,
    val refresh: () -> Unit,
) {
    val t = session.copy
    val twin = message.text("content")
    val metadata = message.obj("metadata")
    val threadPath = "/channels/${segment(channelId)}/threads/${segment(threadId)}"
    fun data(part: String) = metadata.obj(cardParts[part] ?: "card")
}

@Composable
internal fun ConversationCards(
    session: PageSession, message: JSONObject, channelId: String, threadId: String, onRefresh: () -> Unit,
) {
    val parts = remember(message) { conversationCardParts(message) }
    val unknown = remember(message) { conversationCardsUnknown(message) }
    if (parts.isEmpty() && !unknown) return
    val card = ConversationCard(session, message, channelId, threadId, onRefresh)
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
        parts.forEach { part ->
            key(session.route.owner, message.id, part) {
                when (part) {
                    "Approval" -> CardApproval(card)
                    "AppSetup" -> CardAppSetup(card)
                    "AgentCard" -> CardAgent(card)
                    "ConnectComms", "ConnectEmail", "Permissions" -> CardConnect(card, part)
                    "WorkflowRun", "ContinueRun", "RestartRun" -> CardRun(card, part)
                    "Research", "ResearchNotice", "Outcome", "Progress", "Dashboard", "Conversation", "Table",
                    "WorkflowPreview", "Outbox", "Tickets", "Specialists", "TicketWorkStarted", "RecordList" ->
                        CardResourcePart(card, part)
                    else -> CardDisplayPart(card, part)
                }
            }
        }
        if (unknown) NessieNotice(card.t("Nessie can’t show part of this message here."))
    }
}

internal fun cardExternalUrl(value: String): String? {
    if (value.length > 2048) return null
    val uri = runCatching { URI(value) }.getOrNull() ?: return null
    return value.takeIf { uri.scheme?.lowercase() in setOf("http", "https") && uri.host != null &&
        uri.rawUserInfo == null }
}

internal fun cardAppPath(value: String): String? = value.takeIf {
    it.length <= 2048 && it.startsWith("/") && !it.startsWith("//") &&
        it.none { character -> character == '\\' || character.isISOControl() } &&
        !Regex("%2[fF]|%5[cC]").containsMatchIn(it)
}

@Composable
internal fun CardLink(session: PageSession, title: String, target: String) {
    val external = cardExternalUrl(target)
    if (title.isBlank()) return
    when {
        target.startsWith("/") && !target.startsWith("//") -> NessieButton(title, onClick = { session.open(target) })
        external != null -> NessieButton(title, onClick = { session.follow(external) })
    }
}

@Composable
internal fun CardRead(
    card: ConversationCard, path: String, actions: PageActions, twin: Boolean = false,
    requireCurrent: Boolean = false,
    content: @Composable (JSONObject) -> Unit,
) {
    val revision = if (requireCurrent) LocalGrantRevision.current else 0
    val live = LocalChatCardRevisions.current.revision(path.substringAfterLast('/'))
    val read = readPage(Triple(card.session.route.owner, path, revision), actions.version + live) {
        card.session.page(path)
    }
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    if (read.failed) {
        if (twin) CardProse(card.session, card.twin)
        NessieErrorState(card.t("This card is unavailable."), onRetry = actions::refresh,
            layout = NessieStateLayout.Inline)
    } else if (read.value == null) NessieSpinner(label = card.t("Loading…"))
    if (requireCurrent && read.failed) return
    if (requireCurrent && read.loading && read.value != null) {
        NessieSpinner(label = card.t("Loading…"))
        return
    }
    read.value?.let { content(it) }
}
