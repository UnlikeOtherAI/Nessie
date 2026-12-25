package works.nessie.chat

import org.json.JSONObject

/**
 * A thought process as words a person can read (`thinking-presentation.ts`). Presentation only: the record stays
 * whole, and nothing here reads intent — these are JSON and code delimiters and legacy tool ids.
 */
internal object Thinking {
    private val fence = Regex("""```[\s\S]*?(?:```|$)""")
    private val data = Regex("""^\s*(?:["{\[\]}\d-]|true\b|false\b|null\b|$)""")
    private val legacyTool = Regex("""^[a-z][a-z0-9]*(?:_[a-z0-9]+)+(?=:|\s|$)""")

    fun readable(content: String): String {
        val prose = content.replace(fence, "")
        val result = StringBuilder()
        var depth = 0
        var quoted = false
        var escaped = false
        prose.forEachIndexed { at, char ->
            if (depth == 0) {
                val opens = (char == '{' || char == '[') && data.containsMatchIn(prose.substring(at + 1))
                if (opens) depth = 1 else result.append(char)
            } else if (escaped) {
                escaped = false
            } else if (quoted && char == '\\') {
                escaped = true
            } else if (char == '"') {
                quoted = !quoted
            } else if (!quoted) {
                if (char == '{' || char == '[') depth += 1
                if (char == '}' || char == ']') depth -= 1
            }
        }
        return result.toString().trim()
    }

    /** Older chunks hold `tool_id: {arguments}`; only the action's name is shown. */
    fun toolProgress(copy: PageCopy, content: String): String {
        val tool = legacyTool.find(content)?.value ?: return readable(content)
        if (tool == "executor_mcp_call") return copy("Working with a connected app.")
        return copy("Using %@", tool.replace('_', ' '))
    }

    /** One entry in words; empty when there is nothing a person can read in it. */
    fun words(copy: PageCopy, kind: String, text: String): String = when (kind) {
        "status" -> when (text) {
            "checking_completion" -> copy("Checking the answer is complete…")
            "continuing" -> copy("Continuing the requested work…")
            else -> readable(text).ifEmpty { copy("Thinking…") }
        }
        "tool" -> toolProgress(copy, text.trim())
        else -> readable(text)
    }

    /** The full record: consecutive reasoning flushes read as one passage, and nothing shows as raw data. */
    fun record(copy: PageCopy, entries: List<JSONObject>): List<JSONObject> {
        val result = mutableListOf<JSONObject>()
        val passage = StringBuilder()
        fun flush() {
            val text = readable(passage.toString())
            if (text.isNotEmpty()) result.add(JSONObject().put("kind", "reasoning").put("content", text))
            passage.setLength(0)
        }
        entries.forEach { entry ->
            val kind = entry.text("kind")
            if (kind == "reasoning" || kind.isEmpty()) {
                passage.append(entry.text("content"))
                return@forEach
            }
            flush()
            if (kind == "message") {
                result.add(entry)
                return@forEach
            }
            val text = words(copy, kind, entry.text("content"))
            if (text.isNotEmpty() || entry.rows("attachments").isNotEmpty()) {
                result.add(JSONObject(entry.toString()).put("content", text))
            }
        }
        flush()
        return result
    }

    /** The last lines of a working run: what followed the newest platform notice or message it read. */
    fun ticker(copy: PageCopy, entries: List<JSONObject>, limit: Int): List<String> {
        val boundary = entries.indexOfLast { it.text("kind") in setOf("status", "message") }
        val current = if (boundary < 0) entries
            else entries.drop(if (boundary < entries.size - 1) boundary + 1 else boundary)
        return record(copy, current).flatMap { entry ->
            val content = entry.text("content")
            when (entry.text("kind")) {
                "message" -> listOf(copy("Reading new messages…"))
                "tool" -> listOfNotNull(content.takeIf { it.isNotEmpty() }?.let { "⚙ $it" })
                "status" -> listOf(content)
                else -> content.lines().map { it.trim() }.filter { it.isNotEmpty() }
            }
        }.takeLast(limit)
    }
}
