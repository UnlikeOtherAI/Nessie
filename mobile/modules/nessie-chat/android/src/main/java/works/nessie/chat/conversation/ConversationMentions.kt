package works.nessie.chat

import androidx.compose.runtime.Composable
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** Keep actual @ tags in place. A generated agent label never addresses a person. */
internal fun agentPanelMessage(text: String, name: String, agentId: String, key: String): JSONObject {
    val labelled = "@$name $text"
    val addLabel = name.isNotEmpty() && '@' !in text && labelled.length <= 4000
    val body = JSONObject().put("content", if (addLabel) labelled else text).put("clientMessageId", key)
        .put("agentMentions", JSONArray().put(JSONObject().put("type", "agent").put("agentId", agentId)))
    if (addLabel) body.put("channelMentionUserIds", JSONArray())
    return body
}

internal data class MentionTarget(
    val kind: String, val id: String, val label: String, val principal: String = "", val insertion: String = label,
    /** What tells two people with one name apart: the address, as the web's picker shows it. */
    val detail: String = "",
) {
    val key get() = Triple(kind, id, principal)
    fun pick() = JSONObject().put("type", kind).put("id", id).put("name", insertion)
        .apply { if (principal.isNotEmpty()) put("principalUserId", principal) }
}

internal fun mentionTargets(
    members: List<JSONObject>, directory: List<JSONObject>, agents: List<JSONObject>, channel: JSONObject,
    viewer: String, ownAssistant: String,
): List<MentionTarget> {
    fun uuid(value: String) = runCatching { UUID.fromString(value).toString().equals(value, true) }.getOrDefault(false)
    // Two people with one name are told apart by their address, where the web's picker adds it
    // (`buildUserMentionEntities`). Without one the id stands in, so they still differ.
    // A member of the room is in the directory too, and is one person.
    fun person(entry: JSONObject) = entry.optJSONObject("user") ?: entry
    fun personId(entry: JSONObject) = entry.text("userId").ifBlank { person(entry).id }
    val named = (directory + members).distinctBy(::personId).map(::person).filter { it.isNull("deactivatedAt") }
        .map { it.conversationLabel().trim().lowercase() }.filter(String::isNotEmpty).groupingBy { it }.eachCount()
    val targets = buildList {
        for (entry in directory + members) {
            val user = person(entry)
            if (!user.isNull("deactivatedAt")) continue
            val shared = (named[user.conversationLabel().trim().lowercase()] ?: 0) > 1
            add(MentionTarget("user", personId(entry), user.conversationLabel().trim(),
                detail = if (shared) user.text("email").ifEmpty { user.id } else ""))
        }
        for (agent in agents) {
            if (agent.text("agentKind") != "personal_assistant") {
                // A built-in agent is listed under its translated name and written with its own.
                val label = agent.conversationLabel().trim()
                val written = agent.text("mentionName").trim().ifEmpty { label }
                add(MentionTarget("agent", agent.id, label, insertion = written))
            }
        }
        for (item in channel.rows("personalAssistantPresences")) {
            val agent = item.text("agentId")
            val principal = item.text("principalUserId")
            val written = item.text("mentionName").trim()
            if (!uuid(agent) || !uuid(principal) || written.isEmpty()) continue
            val label = if (principal.equals(viewer, true)) ownAssistant else item.text("displayName").trim().ifEmpty { written }
            add(MentionTarget("agent", agent, label, principal, written))
        }
    }
    return targets.filter { it.label.isNotBlank() && it.id.isNotBlank() }.distinctBy { it.key }
}

/**
 * One `@` suggestion: its picture, its name and, for an agent, whether it is private or shared. Another
 * person's assistant keeps its portrait to that person.
 */
@Composable
internal fun ConversationMentionRow(
    session: PageSession, pictures: TranscriptPictures, target: MentionTarget, record: JSONObject?,
    guest: Boolean, pick: () -> Unit,
) {
    val copy = session.copy
    val agent = target.kind == "agent"
    val paths = when {
        !agent -> personPicturePaths(record, target.id)
        target.principal.isNotEmpty() && !target.principal.equals(session.route.user, true) -> emptyList()
        else -> agentPicturePaths(record, session.route.user)
    }
    val picture = rememberPersonPicture(pictures, paths)
    val visibility = record?.text("visibility")?.takeIf { agent && target.principal.isEmpty() && it.isNotEmpty() }
    NessieListRow(
        target.label,
        subtitle = target.detail.ifEmpty { null },
        meta = when {
            guest -> copy("guest")
            target.principal.isNotEmpty() -> "@${target.insertion}"
            else -> null
        },
        leading = NessieRowLeading.Avatar(
            target.label, image = menuPicture(picture), icon = if (agent) NessieIconName.Bot else null,
            shape = if (agent) NessieAvatarShape.Tile else NessieAvatarShape.Circle,
        ),
        accessory = visibility?.let { NessieRowAccessory.Pill(copy(if (it == "private") "Private" else "Shared")) },
        onClick = pick,
    )
}

internal fun isMentionStart(text: String, i: Int) =
    text[i] == '@' && (i == 0 || text[i - 1].isWhitespace() || text[i - 1] in "([{")

// Consume selected entities before resolving explicit @names. Matching a short
// alias inside a longer pick must never add a second recipient.
internal fun addressMentions(
    body: JSONObject, text: String, picks: List<JSONObject>, candidates: List<MentionTarget>, self: String,
    address: NewMessageAddress? = null,
) {
    val typed = candidates.filter { it.kind == "user" }.groupBy { it.label.lowercase() }
    val picked = picks.filter { it.text("name").isNotBlank() }.groupBy { it.text("name").lowercase() }
    val names = picked.keys.sortedByDescending { it.length } +
        (typed.keys - picked.keys).sortedByDescending { it.length }
    val found = mutableMapOf<String, Int>()
    var cursor = 0
    while (cursor < text.length) {
        if (!isMentionStart(text, cursor++)) continue
        val name = names.firstOrNull { label ->
            val end = cursor + label.length
            text.startsWith(label, cursor, ignoreCase = true) && (end == text.length ||
                (!text[end].isLetterOrDigit() && text[end] != '_'))
        } ?: continue
        found[name] = (found[name] ?: 0) + 1
        cursor += name.length
    }
    val people = sortedSetOf<String>()
    val agents = mutableListOf<JSONObject>()
    for ((name, count) in found) {
        val selected = picked[name].orEmpty()
        if (selected.size > count) {
            throw PageFailure(if (selected.any { it.text("type") == "agent" }) "AMBIGUOUS_AGENT" else "AMBIGUOUS_PERSON")
        }
        for (pick in selected) {
            // A tag removed from To is still visible text. Never reinterpret it as a namesake.
            if (address != null && ((pick.text("type") == "agent") to pick.id) !in address.keys) continue
            if (pick.text("type") == "user") {
                people += pick.id
                continue
            }
            val target = JSONObject().put("type", "agent").put("agentId", pick.id)
            val principal = pick.text("principalUserId")
            if (principal.isNotEmpty()) {
                if (candidates.none { it.key == Triple("agent", pick.id, principal) }) throw PageFailure("ASSISTANT_GONE")
                target.put("principalUserId", principal)
            }
            agents += target
        }
        // Repeated picks of the same identity share a key, not a second human recipient.
        if (selected.isEmpty()) {
            val matches = typed[name].orEmpty()
            if (matches.size > 1) throw PageFailure("AMBIGUOUS_PERSON")
            matches.singleOrNull()?.let { people += it.id }
        }
    }
    people.remove(self)
    if (agents.isNotEmpty()) body.put("agentMentions", JSONArray(agents))
    if (people.isNotEmpty() || found.keys.any { it in picked }) {
        body.put("channelMentionUserIds", JSONArray(people.toList()))
    }
}

internal fun PageCopy.sendFailure(error: Exception): String {
    val code = (error as? PageFailure)?.code
    if (code == "TOO_MANY_FILES") return invoke("You can attach up to %lld files per message.", 10)
    return invoke(when (code) {
        "AMBIGUOUS_PERSON" -> "Choose the person from the @ menu. More than one teammate has this name."
        "AMBIGUOUS_AGENT" -> "Pick each assistant again from the @ menu. Two of them have the same name."
        "ASSISTANT_GONE" -> "A mentioned assistant is no longer in this conversation. Update the mention before sending."
        "MENTION_UNAVAILABLE" -> "A mentioned person is no longer available in this team. Update the mention before sending."
        else -> "conversation.couldNotSendMessage"
    })
}
