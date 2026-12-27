package works.nessie.chat

/** A batch job's form (`useTaskSetForm`): what its fields hold, and the job they describe as the API takes it. */
internal data class AutoBatchDraft(
    val name: String = "",
    val objective: String = "",
    val instructions: String = "",
    val processor: AutoValue = EMPTY,
    val source: AutoValue = AutoValue.NULL,
    val output: AutoValue = autoObject("kind" to "journal"),
    val receiver: AutoValue = AutoValue.NULL,
    val parallel: Int = 1,
    val attempts: Int = 3,
    val search: String = "none",
    /** "field = column", a line each. */
    val sourceFields: String = "",
    val resultColumns: String = "",
) {
    val kind: String get() = output["kind"].text

    fun selection(key: String): String {
        val value = source["selection"][key]
        return if (value.number != null) value.count.toString() else value.text
    }

    fun select(key: String, text: String): AutoBatchDraft {
        val number = if (key in NUMBERS) text.toIntOrNull() else null
        val value: Any? = if (text.isEmpty()) null else number ?: text
        return copy(source = source.setting("selection", source["selection"].setting(key, value)))
    }

    fun receive(key: String, value: String) = copy(receiver = receiver.setting(key, value))

    /** The job these fields describe. */
    val input: AutoValue get() {
        var source = source
        if (!source.isNull) {
            val fields = pairs(sourceFields).associate { (field, column) ->
                val digits = column.isNotEmpty() && column.all { it in '0'..'9' }
                field to (if (digits) column.toIntOrNull() ?: column else column)
            }
            source = source.setting("selection", source["selection"].setting("fields", fields.ifEmpty { null }))
        }
        val output = if (kind == "spreadsheet") output.setting("fields", pairs(resultColumns).toMap()) else output
        return autoObject(
            "name" to name.trim(), "objective" to objective.trim(), "instructions" to instructions,
            "processor" to processor, "source" to source, "output" to output, "receiver" to receiver,
            "maxParallelRequests" to parallel, "maxAttempts" to attempts, "search" to search,
        )
    }

    /** The fields that do not hold yet, as `TaskSetCreateSchema` reads them. */
    val invalid: Set<String> get() = buildSet {
        if (name.isBlank() || name.length > 200) add("name")
        if (objective.isBlank()) add("objective")
        if (processor["provider"].text.isEmpty() || processor["model"].text.isEmpty()) add("processor")
        val input = input
        if (!source.isNull) {
            val selection = input["source"]["selection"]
            val rows = NUMBERS.any { !selection[it].isNull && (selection[it].number ?: 0.0) < 1 }
            val columns = selection["fields"].fields.any { (field, column) ->
                field.isEmpty() || column.raw == "" || column.raw == 0.0
            }
            if (rows || columns) add("source")
        }
        if (kind != "journal" && output["spaceId"].text.isEmpty()) add("output")
        if (kind == "spreadsheet" && input["output"]["fields"].fields.values.any { it.raw == "" }) add("output")
        if (!receiver.isNull && (receiver["agentId"].text.isEmpty() || receiver["channelId"].text.isEmpty() ||
                receiver["instructions"].text.isBlank())) add("receiver")
    }

    companion object {
        val FORMATS = listOf("csv", "tsv", "xlsx", "sqlite", "json", "jsonl")
        val EMPTY = autoObject("provider" to "", "model" to "")
        private val NUMBERS = setOf("headerRow", "firstRow", "lastRow")

        /**
         * The conversations a receiver agent can be handed a job in: ones its owner is a member of and
         * the agent is in. The server accepts no other.
         */
        fun receiverChannels(channels: List<AutoValue>, agent: AutoValue?): List<AutoValue> {
            val bound = agent?.get("channelIds")?.items.orEmpty().map { it.text }.toSet()
            return channels.filter { it["viewerIsMember"].yes && it.id in bound }
        }

        /** A new job, with the file Documents sent it when it did. */
        fun from(query: Map<String, String>): AutoBatchDraft {
            val page = query["sourcePageId"] ?: return AutoBatchDraft()
            val version = query["sourceVersionId"] ?: return AutoBatchDraft()
            return AutoBatchDraft(source = source(page, version, format("source." + (query["format"] ?: "csv"))))
        }

        fun of(set: AutoValue): AutoBatchDraft {
            val output = set["output"]
            return AutoBatchDraft(
                set["name"].text, set["objective"].text, set["instructions"].text, set["processor"], set["source"],
                output, set["receiver"],
                parallel = maxOf(1, set["maxParallelRequests"].count), attempts = maxOf(1, set["maxAttempts"].count),
                search = set["search"].text.ifEmpty { "none" },
                sourceFields = lines(set["source"]["selection"]["fields"]),
                resultColumns = if (output["kind"].text == "spreadsheet") lines(output["fields"]) else "",
            )
        }

        private fun format(filename: String): String =
            filename.substringAfterLast('.').lowercase().takeIf { it in FORMATS } ?: "csv"

        /** The version of a file a job reads. Null for a page that has none. */
        fun source(page: AutoValue): AutoValue? {
            val version = page["latestVersion"].id
            if (version.isEmpty()) return null
            return source(page.id, version,
                if (page["kind"].text == "spreadsheet") "xlsx" else format(page["title"].text))
        }

        private fun source(page: String, version: String, format: String) = autoObject(
            "kind" to "document", "pageId" to page, "versionId" to version, "format" to format,
            "selection" to emptyMap<String, Any?>(),
        )

        private fun lines(fields: AutoValue): String = fields.fields.entries.joinToString("\n") { (name, value) ->
            name + " = " + if (value.number != null) value.count.toString() else value.text
        }

        /** "name = source", a line each. A line without "=" names both. */
        private fun pairs(text: String): List<Pair<String, String>> =
            text.lines().map { it.trim() }.filter { it.isNotEmpty() }.map { line ->
                if ('=' in line) line.substringBefore('=').trim() to line.substringAfter('=').trim() else line to line
            }
    }
}
