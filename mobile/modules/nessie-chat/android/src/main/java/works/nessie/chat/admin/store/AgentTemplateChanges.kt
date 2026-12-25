package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject

/** One changed thing between what teams are offered and the working copy. */
internal sealed interface AgentTemplateChange {
    val agent: String

    data class Added(override val agent: String, val name: String) : AgentTemplateChange
    data class Removed(override val agent: String, val name: String) : AgentTemplateChange
    data class Setting(
        override val agent: String, val field: String, val before: String, val after: String,
    ) : AgentTemplateChange
    data class Text(
        override val agent: String, val which: String, val name: String, val before: String, val after: String,
    ) : AgentTemplateChange
}

private val agentTemplateFields = listOf(
    "name", "role", "level", "thinking", "settings", "toolCategories", "tools", "apps", "needs", "skill",
    "pageSkills", "skillPolicy", "portraitBackground",
)

/** A value as one line, as the changes list reads it; objects are written with their keys in order. */
private fun agentTemplateValue(value: Any?): String = when (value) {
    null, JSONObject.NULL -> ""
    is JSONArray -> (0 until value.length()).joinToString(", ") { agentTemplateValue(value.opt(it)) }
    is JSONObject -> value.keys().asSequence().toList().sorted()
        .joinToString(",", "{", "}") { JSONObject.quote(it) + ":" + agentTemplateValue(value.opt(it)) }
    is Number -> {
        val number = value.toDouble()
        if (number == Math.rint(number)) number.toLong().toString() else number.toString()
    }
    else -> value.toString()
}

private fun agentTemplateChecklist(checklist: JSONObject): String {
    val steps = checklist.rows("steps").map { it.text("title") + "\n" + it.text("instructions") }
    return (listOf(checklist.text("description")) + steps).joinToString("\n\n").trim()
}

private fun agentTemplateTeamText(draft: JSONObject): String = draft.rows("team")
    .map { it.text("from") + " > " + it.text("to") + ": " + it.text("purpose") }
    .sorted().joinToString("\n")

/** Everything that differs, texts last so the short changes are read first. */
internal fun agentTemplateChanges(live: JSONObject?, draft: JSONObject): List<AgentTemplateChange> {
    val drafted = draft.rows("agents")
    if (live == null) return drafted.map { AgentTemplateChange.Added("", it.text("name")) }
    val found = mutableListOf<AgentTemplateChange>()
    val texts = mutableListOf<AgentTemplateChange>()

    fun setting(agent: String, field: String, before: String, after: String) {
        if (before != after) found.add(AgentTemplateChange.Setting(agent, field, before, after))
    }

    fun changed(agent: String, which: String, name: String, before: String, after: String) {
        if (before != after) texts.add(AgentTemplateChange.Text(agent, which, name, before, after))
    }

    for (field in listOf("summary", "purpose", "interface", "offeredTo", "minimumAge", "setupSteps")) {
        setting("", field, agentTemplateValue(live.opt(field)), agentTemplateValue(draft.opt(field)))
    }
    for (which in listOf("install", "afterImport")) changed("", which, "", live.text(which), draft.text(which))
    setting(
        "", "lead", agentTemplateName(live, live.text("lead")), agentTemplateName(draft, draft.text("lead")),
    )
    val offered = live.rows("agents")
    for (agent in drafted) {
        val name = agent.text("name")
        val before = offered.firstOrNull { it.id == agent.id }
        if (before == null) {
            found.add(AgentTemplateChange.Added("", name))
            continue
        }
        for (field in agentTemplateFields) {
            setting(name, field, agentTemplateValue(before.opt(field)), agentTemplateValue(agent.opt(field)))
        }
        setting(
            name, "documents", before.rows("documents").joinToString(", ") { it.text("title") },
            agent.rows("documents").joinToString(", ") { it.text("title") },
        )
        setting(
            name, "checklists", before.rows("checklists").joinToString(", ") { it.text("name") },
            agent.rows("checklists").joinToString(", ") { it.text("name") },
        )
        for (document in agent.rows("documents")) {
            val earlier = before.rows("documents").firstOrNull { it.text("path") == document.text("path") }
            if (earlier != null) {
                changed(name, "document", document.text("title"), earlier.text("body"), document.text("body"))
            }
        }
        for (checklist in agent.rows("checklists")) {
            val earlier = before.rows("checklists").firstOrNull { it.text("name") == checklist.text("name") }
            if (earlier != null) {
                changed(
                    name, "checklist", checklist.text("name"), agentTemplateChecklist(earlier),
                    agentTemplateChecklist(checklist),
                )
            }
        }
        for (which in listOf("instructions", "personality")) {
            changed(name, which, "", before.text(which), agent.text(which))
        }
    }
    for (agent in offered.filter { gone -> drafted.none { it.id == gone.id } }) {
        found.add(AgentTemplateChange.Removed("", agent.text("name")))
    }
    setting("", "team", agentTemplateTeamText(live), agentTemplateTeamText(draft))
    return found + texts
}

private fun agentTemplateDiffLine(kind: String, text: String): JSONObject =
    JSONObject().put("kind", kind).put("text", text)

/** A line diff by longest common subsequence; very large texts show whole, removed then added. */
internal fun agentTemplateLineDiff(before: String, after: String): List<JSONObject> {
    fun lines(text: String) = text.replace("\r\n", "\n").replace('\r', '\n').split('\n')
    val left = lines(before)
    val right = lines(after)
    if (left.size.toLong() * right.size > 4_000_000L) {
        return left.map { agentTemplateDiffLine("removed", it) } +
            right.map { agentTemplateDiffLine("added", it) }
    }
    val width = right.size + 1
    val lengths = IntArray((left.size + 1) * width)
    for (i in left.size - 1 downTo 0) {
        for (j in right.size - 1 downTo 0) {
            lengths[i * width + j] = if (left[i] == right[j]) lengths[(i + 1) * width + j + 1] + 1
            else maxOf(lengths[(i + 1) * width + j], lengths[i * width + j + 1])
        }
    }
    val result = mutableListOf<JSONObject>()
    var i = 0
    var j = 0
    while (i < left.size && j < right.size) {
        if (left[i] == right[j]) {
            result.add(agentTemplateDiffLine("same", left[i]))
            i++
            j++
        } else if (lengths[(i + 1) * width + j] >= lengths[i * width + j + 1]) {
            result.add(agentTemplateDiffLine("removed", left[i++]))
        } else {
            result.add(agentTemplateDiffLine("added", right[j++]))
        }
    }
    while (i < left.size) result.add(agentTemplateDiffLine("removed", left[i++]))
    while (j < right.size) result.add(agentTemplateDiffLine("added", right[j++]))
    return result
}

/** What a checked path is about: which agent, which part, and the document or checklist named. */
internal data class AgentTemplateCheckedPart(val kind: String, val agent: String = "", val name: String = "")

internal fun agentTemplateCheckedPart(path: String, draft: JSONObject): AgentTemplateCheckedPart? {
    if (path == "INSTALL.md") return AgentTemplateCheckedPart("install")
    if (path == "IMPORT.md") return AgentTemplateCheckedPart("afterImport")
    if (path == "team" || path.startsWith("team/")) return AgentTemplateCheckedPart("team")
    val parts = path.split("/", limit = 3)
    if (parts.size != 3 || parts[0] != "agents" || parts[1].isEmpty()) return null
    val agent = parts[1]
    val rest = parts[2]
    when (rest) {
        "AGENTS.md" -> return AgentTemplateCheckedPart("instructions", agent)
        "personality.md" -> return AgentTemplateCheckedPart("personality", agent)
        "settings" -> return AgentTemplateCheckedPart("settings", agent)
    }
    if (rest.startsWith("texts-") && rest.removePrefix("texts-").toIntOrNull() != null) {
        return AgentTemplateCheckedPart("texts", agent)
    }
    if (rest.startsWith("documents/")) {
        val file = rest.removePrefix("documents/")
        val title = draft.rows("agents").firstOrNull { it.id == agent }
            ?.rows("documents")?.firstOrNull { it.text("path") == file }?.text("title")
        return AgentTemplateCheckedPart("document", agent, title ?: file)
    }
    if (!rest.startsWith("checklists/")) return null
    return AgentTemplateCheckedPart("checklist", agent, rest.removePrefix("checklists/").removeSuffix(".md"))
}

/** The paths a finding can be opened from: the texts a person can edit or read. */
internal fun agentTemplateCheckedTextPaths(draft: JSONObject): Set<String> = buildSet {
    if (draft.text("install").isNotEmpty()) add("INSTALL.md")
    if (draft.text("afterImport").isNotEmpty()) add("IMPORT.md")
    for (agent in draft.rows("agents")) {
        val base = "agents/" + agent.id + "/"
        add(base + "AGENTS.md")
        add(base + "personality.md")
        for (document in agent.rows("documents")) add(base + "documents/" + document.text("path"))
    }
}
