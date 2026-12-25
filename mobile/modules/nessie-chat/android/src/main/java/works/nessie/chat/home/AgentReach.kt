package works.nessie.chat

import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject

/**
 * The dot on each agent that runs on a person's own computer: whether that
 * computer answers now, by agent id. An agent on a hosted model has none.
 */
internal suspend fun PageSession.agentReach(agents: List<JSONObject>): Map<String, String> = coroutineScope {
    agents.filter {
        it.text("provider") in setOf("local/ollama", "executor/chatgpt") ||
            it.text("localInferenceBindingId").isNotEmpty()
    }.map { agent ->
        async {
            val value = homeOptional { get("/api/v1/agents/${segment(agent.id)}/availability") }
            val current = value?.text("validUntil")?.let(::parseTime)?.time?.let { it > System.currentTimeMillis() }
            agent.id to when (value?.text("availability").takeIf { current == true }) {
                "online" -> "online"
                "offline" -> "unavailable"
                else -> "offline"
            }
        }
    }.awaitAll().toMap()
}
