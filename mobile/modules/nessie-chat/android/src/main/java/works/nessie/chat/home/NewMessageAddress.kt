package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject

/** A saved To entry. Only the picker needs the label. Delivery uses the kind and id. */
internal data class NewMessageRecipient(val id: String, val agent: Boolean, val title: String) {
    val key get() = agent to id
}

internal class NewMessageAddress(val entries: List<NewMessageRecipient> = emptyList()) {
    val keys = entries.map { it.key }.toSet()

    fun toggle(person: NewMessageRecipient, exclusive: Boolean): NewMessageAddress = NewMessageAddress(
        when {
            person.key in keys -> entries.filterNot { it.key == person.key }
            exclusive -> listOf(person)
            else -> entries + person
        },
    )

    fun body(): JSONObject = JSONObject()
        .put("agentIds", JSONArray(entries.filter { it.agent }.map { it.id }))
        .put("userIds", JSONArray(entries.filterNot { it.agent }.map { it.id }))

    fun stored(): JSONArray = JSONArray(entries.map {
        JSONObject().put("id", it.id).put("agent", it.agent).put("title", it.title)
    })

    companion object {
        fun restore(saved: JSONObject): NewMessageAddress = NewMessageAddress(saved.rows("address").map {
            NewMessageRecipient(it.id, it.optBoolean("agent"), it.text("title"))
        })
    }
}
