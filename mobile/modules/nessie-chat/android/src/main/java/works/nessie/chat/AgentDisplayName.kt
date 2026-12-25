package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject

/**
 * A built-in agent's name and role in the reader's language, from the same words and rules as the web's
 * `agent-display-name.ts`. A name a person gave is never changed. The same rules live in AgentDisplayName.swift.
 *
 * Every agent record is relabelled once, as it is read, so lists, headers, panels, pickers, mentions and quick
 * looks say the same thing. What is written after an `@` stays the agent's own name, kept as `mentionName`.
 */
internal object AgentDisplayName {
    private val blueprints = mapOf(
        "app-release-agent" to "appReleaseAgent", "agent-designer" to "agentDesigner",
        "dashboard-designer" to "dashboardDesigner", "delivery-manager" to "deliveryManager", "cfo" to "cfo",
    )
    private val oneAgent = Regex("""/api/v1/agents/[0-9a-fA-F-]{36}""")

    /** Renames the agent records in the answer of a read, in place. */
    fun relabel(response: JSONObject, path: String, copy: PageCopy) {
        val route = path.substringBefore('?')
        val data = response.opt("data")
        when {
            route == "/api/v1/agents" && data is JSONArray ->
                for (index in 0 until data.length()) data.optJSONObject(index)?.let { record(it, copy) }
            data !is JSONObject -> Unit
            oneAgent.matches(route) -> record(data, copy)
            route.startsWith("/api/v1/messaging/personal-assistant") ->
                data.optJSONObject("agent")?.let { record(it, copy) }
        }
    }

    private fun record(agent: JSONObject, copy: PageCopy) {
        val kind = blueprints[agent.text("systemSlug")].takeIf { agent.optBoolean("systemManaged") }
            ?: "personalAssistant".takeIf { agent.text("agentKind") == "personal_assistant" } ?: return
        if (agent.text("mentionName").isEmpty()) agent.put("mentionName", agent.text("name"))
        agent.put("name", copy("agent.blueprint.$kind")).put("role", copy("agent.role.$kind"))
    }

    /**
     * A family calls its assistant Nessie, whatever its row is named (`assistant-name.ts`); a work team gets the
     * record back as it is. What is written after an `@` is not touched. The same rule is on iOS, in
     * `AgentDisplayName.swift`.
     */
    fun inConversation(agent: JSONObject, family: Boolean, copy: PageCopy): JSONObject =
        if (!family || agent.text("agentKind") != "personal_assistant") agent
        else JSONObject(agent.toString()).put("displayName", copy("Nessie"))
}

/**
 * The roster a conversation reads: the assistant's own record first when it exists, each agent once, and the
 * assistant called what its team calls it.
 */
internal fun conversationRoster(
    roster: List<JSONObject>, assistant: JSONObject?, family: Boolean, copy: PageCopy,
): List<JSONObject> = (listOfNotNull(assistant) + roster).filter { it.id.isNotEmpty() }.distinctBy { it.id }
    .map { AgentDisplayName.inConversation(it, family, copy) }

/** What a conversation calls the viewer's own assistant: Nessie in a family, else Personal Assistant. */
internal fun assistantName(copy: PageCopy, family: Boolean): String =
    copy(if (family) "Nessie" else "Personal Assistant")

/** Who manages an agent, in the words and rules of the web's `agentOwnershipLabel`. */
internal fun agentOwnership(agent: JSONObject, viewer: String, copy: PageCopy): String {
    if (agent.optBoolean("systemManaged")) return copy("agent.ownership.providedByNessie")
    val owner = agent.text("ownerUserId")
    val owned = agent.text("visibility") == "private" || owner.isNotEmpty()
    if (agent.text("agentKind") == "personal_assistant" || !owned) return copy("agent.ownership.teamOwned")
    if (viewer.isNotEmpty() && owner == viewer) return copy("agent.ownership.ownedByYou")
    val name = memberName(agent.obj("owner").text("displayName")) ?: copy("agent.ownership.anotherMember")
    return copy("agent.ownership.ownedByNamed").replace("{{name}}", name)
}

private val address = Regex("""[^\s@]+@[^\s@]+""")

/** A person's name, or their address made readable when that is all there is (`memberDisplayName`). */
private fun memberName(raw: String): String? {
    val name = raw.trim()
    if (!address.matches(name)) return name.ifEmpty { null }
    val words = name.substringBefore('@').substringBefore('+').split(Regex("""[._\-\s]+""")).filter { it.isNotEmpty() }
    return words.joinToString(" ") { it.replaceFirstChar(Char::uppercase) }.ifEmpty { null }
}
