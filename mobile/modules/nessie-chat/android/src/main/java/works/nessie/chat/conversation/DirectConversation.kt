package works.nessie.chat

import org.json.JSONObject
import java.util.UUID

/** A room can have multiple bindings. Only the selected team's directory can identify a DM. */
internal fun directAgent(room: JSONObject?, roster: List<JSONObject>, assistant: JSONObject?): JSONObject? {
    if (room == null || room.id.isEmpty() || room.text("type") != "dm" || room.optBoolean("isGroupDm") ||
        room.text("dashboardId").isNotEmpty() || room.text("dmUserId").isNotEmpty() ||
        !room.optBoolean("viewerIsMember", true) || !room.isNull("archivedAt") || !room.isNull("deletedAt")) return null
    val personal = assistant?.obj("channel")?.id == room.id
    val subject = assistant?.optJSONObject("agent")?.takeIf { personal && it.id.isNotEmpty() }
    val kind = room.text("systemChannelType")
    if (kind !in setOf("", "personal_assistant", "system_agent") ||
        kind == "personal_assistant" && !personal || personal && subject == null) return null
    val candidates = roster.filter { it.id.isNotEmpty() && it.conversationServes(room.id) } + listOfNotNull(subject)
    val only = candidates.distinctBy { it.id }.singleOrNull() ?: return null
    return (subject ?: only).takeIf {
        it.isNull("deletedAt") && (personal || it.text("agentKind") != "personal_assistant")
    }
}

internal fun matchesDirectThread(
    room: String, thread: String, general: String, agent: String,
    recordRoom: String, recordThread: String, recordAgent: String, isGeneral: Boolean?,
) = room.isNotEmpty() && thread.isNotEmpty() && agent.isNotEmpty() && thread != general &&
    room == recordRoom && thread == recordThread && agent == recordAgent && isGeneral == false

/** Only directory taps can request a preferred entry. Explicit thread, message
 * and Back targets must keep their own destinations. */
internal data class DirectEntry(val agent: String, val general: String) {
    fun accepts(room: String, recordRoom: String, recordAgent: String, id: String, isGeneral: Boolean?) =
        matchesDirectThread(room, id, general, agent, recordRoom, id, recordAgent, isGeneral) &&
            runCatching { UUID.fromString(id).toString().equals(id, true) }.getOrDefault(false)
}

internal fun directRecord(
    route: ConversationRoute, room: JSONObject?, agent: JSONObject?, record: JSONObject?,
): JSONObject? = record?.takeIf {
    room?.id == route.channel && matchesDirectThread(
        route.channel, route.thread, room.text("defaultThreadId"), agent?.id.orEmpty(),
        it.obj("channel").id, it.id, it.text("agentId"), it.opt("isGeneral") as? Boolean,
    )
}

internal fun JSONObject.ticketProject(): String {
    val source = obj("source")
    val project = source.text("projectId")
    return project.takeIf {
        source.text("kind") == "project" &&
            runCatching { UUID.fromString(it).toString().equals(it, true) }.getOrDefault(false)
    }.orEmpty()
}

internal fun conversationChoices(panel: JSONObject?, path: String?): List<Pair<String, String>>? =
    panel?.takeIf { it.id == path && it.text("layout") == "picker" }?.rows("controls")
        ?.filter { it.text("role") == "choice" && !it.optBoolean("disabled") && it.text("label").isNotBlank() }
        ?.distinctBy { it.id }?.map { it.id to it.text("label") }

internal fun conversationTabs(
    available: List<Pair<String, String>>, published: List<Pair<String, String>>?, manages: Boolean,
): List<Pair<String, String>> {
    val fallback = available.filter { (id) -> id != "tickets" && (id != "triggers" || manages) }
    if (published == null) return fallback
    val allowed = available.map { it.first }.toSet()
    val visible = published.filter { it.first in allowed }
    return if (visible.any { it.first == "messages" }) visible else fallback.filter { it.first == "messages" }
}

internal fun allowsEmailSetup(personal: Boolean, slug: String, guest: Boolean, allowed: List<String>?) =
    personal && slug.isEmpty() && !guest && (allowed == null || allowed.containsAll(listOf("admin", "comms")))
