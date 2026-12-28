package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject

/** Stored keys can name a person or agent, or the room the reader opened on another device. */
internal data class Star(val type: String, val id: String) {
    fun savedIn(stars: Set<Star>, room: String): List<Star> = buildList {
        if (this@Star in stars) add(this@Star)
        if (type != "channel" && room.isNotEmpty()) {
            val channel = Star("channel", room)
            if (channel in stars) add(channel)
        }
    }

    fun matchesPreference(item: JSONObject, room: String): Boolean =
        (item.text("type") == type && item.id == id) ||
            (room.isNotEmpty() && item.text("type") == "channel" && item.id == room)
}

internal fun conversationStar(channel: JSONObject, agent: JSONObject?): Star {
    val room = Star("channel", channel.id)
    if (channel.text("type") != "dm" || channel.optBoolean("isGroupDm")) return room
    val kind = channel.text("systemChannelType")
    val person = channel.text("dmUserId")
    if (kind.isEmpty() && person.isNotEmpty()) return Star("user", person)
    if (agent == null || agent.id.isEmpty() || channel.text("dashboardId").isNotEmpty() ||
        !channel.optBoolean("viewerIsMember", true)) return room
    // The Personal Assistant is the only system-managed agent the favorites API accepts.
    if (kind == "personal_assistant") return Star("agent", agent.id)
    val home = agent.text("homeChannelId")
    if (kind.isNotEmpty() || agent.optBoolean("systemManaged") || (home.isNotEmpty() && home != channel.id)) return room
    return Star("agent", agent.id)
}

internal suspend fun PageSession.setConversationStar(
    target: Star, room: String, on: Boolean, preferences: List<JSONObject>, favorites: Set<Star>,
) {
    if (!on) {
        val kept = preferences.filterNot { target.matchesPreference(it, room) }
        if (kept.size < preferences.size) {
            exchange("/api/auth/me/preferences", "PATCH", JSONObject().put("starred", JSONArray(kept)))
        }
    }
    val keys = if (on) listOf(target) else target.savedIn(favorites, room).ifEmpty { listOf(target) }
    for (key in keys) {
        exchange("/api/v1/messaging/favorites/" + segment(key.type) + "/" + segment(key.id),
            if (on) "PUT" else "DELETE", if (on) JSONObject() else null)
    }
}
