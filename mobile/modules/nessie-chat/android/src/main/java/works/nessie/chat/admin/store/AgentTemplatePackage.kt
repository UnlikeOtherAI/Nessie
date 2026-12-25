package works.nessie.chat

import java.text.Normalizer
import org.json.JSONArray
import org.json.JSONObject

/*
 * What the template screens decide without the server, over the package as it came. Edits are made on
 * a copy of the whole package, so everything a screen does not show travels on unchanged.
 */

internal fun agentTemplatePath(key: String): String = "/admin/advanced/agent-templates/" + segment(key)

internal fun agentTemplateMemberPath(key: String, member: String): String =
    agentTemplatePath(key) + "/agents/" + segment(member)

/** A package key or an agent id from a typed name: lower-case words joined by hyphens. */
internal fun agentTemplateSlug(name: String, taken: Set<String>, limit: Int): String {
    val plain = Normalizer.normalize(name, Normalizer.Form.NFKD).filterNot { it.code in 0x300..0x36F }
        .toString()
    val words = StringBuilder()
    for (letter in plain.lowercase()) {
        if (letter in 'a'..'z' || letter in '0'..'9') words.append(letter)
        else if (!words.endsWith("-")) words.append('-')
    }
    val base = words.toString().dropWhile { it == '-' || it in '0'..'9' }.take(limit).trimEnd('-')
        .ifEmpty { "agent" }
    if (base !in taken) return base
    for (number in 2 until 100) {
        val candidate = base.take(limit - number.toString().length - 1) + "-" + number
        if (candidate !in taken) return candidate
    }
    return base
}

/** The lead, then each level below it; an agent nothing reaches is still shown, last. */
internal fun agentTemplateInOrder(draft: JSONObject): List<JSONObject> {
    val agents = draft.rows("agents")
    val ordered = mutableListOf<JSONObject>()
    val seen = mutableSetOf<String>()
    val queue = ArrayDeque(listOf(draft.text("lead")))
    while (queue.isNotEmpty()) {
        val id = queue.removeFirst()
        if (!seen.add(id)) continue
        agents.firstOrNull { it.id == id }?.let { ordered.add(it) }
        queue.addAll(draft.rows("team").filter { it.text("from") == id }.map { it.text("to") })
    }
    return ordered + agents.filter { it.id !in seen }
}

internal fun agentTemplateName(draft: JSONObject, id: String): String =
    draft.rows("agents").firstOrNull { it.id == id }?.text("name") ?: id

internal fun agentTemplateLinks(draft: JSONObject, member: String): List<JSONObject> =
    draft.rows("team").filter { it.text("to") == member }

/** Everyone not below this agent, so handing it work cannot make a loop. */
internal fun agentTemplateCoordinators(draft: JSONObject, member: String): List<JSONObject> {
    val below = mutableSetOf(member)
    val queue = ArrayDeque(listOf(member))
    while (queue.isNotEmpty()) {
        val id = queue.removeFirst()
        for (link in draft.rows("team").filter { it.text("from") == id }) {
            if (below.add(link.text("to"))) queue.add(link.text("to"))
        }
    }
    return draft.rows("agents").filter { it.id !in below }
}

/** The package with one agent written and the links that hand it work replaced; the lead has none. */
internal fun agentTemplateWriting(
    draft: JSONObject, agent: JSONObject, handedBy: List<Pair<String, String>>,
): JSONObject {
    val next = JSONObject(draft.toString())
    val agents = draft.rows("agents")
    val exists = agents.any { it.id == agent.id }
    val written = if (exists) agents.map { if (it.id == agent.id) agent else it } else agents + agent
    next.put("agents", JSONArray(written))
    if (agent.id != draft.text("lead")) {
        val team = draft.rows("team").filter { it.text("to") != agent.id } + handedBy.map { (from, purpose) ->
            JSONObject().put("from", from).put("purpose", purpose).put("to", agent.id)
        }
        next.put("team", JSONArray(team))
    }
    return next
}

/** The package without one agent, without its links, and without any agent only it led to. */
internal fun agentTemplateRemoving(draft: JSONObject, member: String): JSONObject {
    val next = JSONObject(draft.toString())
    val team = draft.rows("team").filter { it.text("from") != member && it.text("to") != member }
    val reached = mutableSetOf<String>()
    val queue = ArrayDeque(listOf(draft.text("lead")))
    while (queue.isNotEmpty()) {
        val id = queue.removeFirst()
        if (!reached.add(id)) continue
        queue.addAll(team.filter { it.text("from") == id }.map { it.text("to") })
    }
    next.put("agents", JSONArray(draft.rows("agents").filter { it.id != member && it.id in reached }))
    next.put("team", JSONArray(team.filter { it.text("from") in reached && it.text("to") in reached }))
    return next
}

/** A new template: one lead agent, offered to everyone on a work team. */
internal fun agentTemplateStarting(
    key: String, placement: String, name: String, role: String, summary: String, instructions: String,
): JSONObject {
    val lead = key.take(30).trimEnd('-')
    val agent = JSONObject().put("id", lead).put("instructions", instructions.trim()).put("name", name.trim())
        .put("personality", "").put("role", role.trim())
    val draft = JSONObject().put("agents", JSONArray(listOf(agent))).put("format", 1).put("interface", "work")
        .put("key", key).put("lead", lead).put("minimumAge", JSONObject.NULL).put("offeredTo", "everyone")
        .put("placement", placement).put("summary", summary.trim()).put("team", JSONArray())
    // A ready-made sub-agent's purpose starts as its summary; its own field is on the template's page.
    if (placement == "sub_agent") draft.put("purpose", summary.trim())
    return draft
}

/** What a refused save says: each problem the server found, else its sentence. */
internal fun agentTemplateProblems(error: Throwable, fallback: String): String {
    val problems = (error as? PageFailure)?.details?.strings("problems").orEmpty()
    return if (problems.isEmpty()) storeSaid(error, fallback) else problems.joinToString("\n")
}

internal fun agentTemplateState(live: String, unpublished: Boolean): String = when {
    live == "none" -> "not_offered"
    unpublished -> "changes"
    live == "published" -> "published"
    else -> "shipped"
}

/** What stands between the working copy and Publish; null when nothing does. */
internal fun agentTemplatePublishBlock(detail: JSONObject): String? {
    if (detail.optInt("revision") == 0 || detail.opt("hasUnpublishedChanges") != true) return "nothing_to_publish"
    val check = detail.optJSONObject("check") ?: return "not_checked"
    return when (check.text("state")) {
        "pending", "checking" -> "checking"
        "clean" -> null
        "blocked" -> "check_found_problem"
        "uncertain" -> "check_unsure"
        "oversized" -> "check_too_large"
        else -> "check_could_not_finish"
    }
}
