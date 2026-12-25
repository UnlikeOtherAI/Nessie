package works.nessie.chat

import org.json.JSONObject

/** The row logic of Dev's model preferences that stays native: which rows are complete enough
 *  to show, and how a save conflict rebases one person's edits onto a teammate's newer table
 *  (port of rebaseDevModelRows). The prompt itself is never compiled here — the preview route
 *  answers with the shared compiler's text. Mirrors DevModelPreferences.swift. */
internal object DevModelPreferences {
    /// The preset work-type keys the pickers offer; their words come from the Dev catalogue.
    val workTypeKeys = listOf(
        "daily_driver", "standard_coding", "tiny_jobs", "complex_coding_architecture", "ui_design",
        "getting_unstuck", "coding_performance", "research", "review",
    )

    /// A plain non-empty check; the server decides what is complete enough to compile.
    fun isComplete(row: JSONObject): Boolean =
        row.text("modelSlug").isNotBlank() &&
            (!row.isNull("workTypeKey") || row.text("workTypeCustom").isNotBlank())

    /// Rebases a person's unsaved rows (relative to base) onto fresher server rows by row id:
    /// field-level local edits win, deletes are honoured, one side's reorder wins, new rows append.
    fun rebase(base: List<JSONObject>, local: List<JSONObject>, server: List<JSONObject>): List<JSONObject> {
        val baseById = base.associateBy { it.id }
        val localComplete = local.filter(::isComplete)
        val localById = localComplete.associateBy { it.id }
        val serverIds = server.map { it.id }.toSet()
        val deletedIds = base.filter { localById[it.id] == null }.map { it.id }.toSet()
        val fields = listOf("modelSlug", "workTypeKey", "workTypeCustom", "effort", "maxEffort", "notes")

        val surviving = server.filterNot { deletedIds.contains(it.id) }.map { serverRow ->
            val baseRow = baseById[serverRow.id]
            val localRow = localById[serverRow.id]
            if (baseRow == null || localRow == null) return@map serverRow
            val next = JSONObject(serverRow.toString())
            for (field in fields) {
                val differs = localRow.opt(field).toString() != baseRow.opt(field).toString()
                if (differs) next.put(field, localRow.opt(field))
            }
            next
        }

        val baseSurviving = base.map { it.id }.filter { localById[it] != null && serverIds.contains(it) }
        val localSurviving = localComplete.map { it.id }.filter { baseById[it] != null && serverIds.contains(it) }
        var ordered = surviving
        if (baseSurviving.size == localSurviving.size &&
            baseSurviving.zip(localSurviving).any { it.first != it.second }) {
            val byId = surviving.associateBy { it.id }
            val reordered = localSurviving.mapNotNull { byId[it] }
            ordered = reordered + surviving.filterNot { row -> reordered.any { it.id == row.id } }
        }
        val added = localComplete.filter { baseById[it.id] == null && !serverIds.contains(it.id) }
        return ordered + added
    }

    class Preset(
        val slug: String, val workType: String, val effort: String?, val maxEffort: String?, val notes: String,
    )

    /// The rows Nessie ships, as `DEV_MODEL_PRESET_DEFAULTS` in packages/schemas lists them. A row is put
    /// back to these, and a slug that is still the shipped one is not called a typo.
    val presets: Map<String, Preset> = mapOf(
        "opus-daily" to Preset("claude-opus-5-5", "daily_driver", "medium", null,
            "Long-running and complex work, and anything no other row covers."),
        "sol-coding" to Preset("sol-6.2", "standard_coding", "medium", "xhigh",
            "Features and fixes with a clear scope. Use the maximum effort after a failed check or a rejected review."),
        "sol-tiny" to Preset("sol-6.2", "tiny_jobs", "low", null, "Renames, copy edits and one-file changes."),
        "astra-complex" to Preset("astra-6.3", "complex_coding_architecture", "high", "xhigh",
            "Complex coding and architecture. Cheaper than Fable; if it gets stuck, fall back to Fable."),
        "fable-ui" to Preset("claude-fable-5-2", "ui_design", "medium", "high",
            "UI design and mockups over mock data."),
        "fable-unblock" to Preset("claude-fable-5-2", "getting_unstuck", "high", null,
            "Architecture and unblocking fallback when another model gets stuck."),
        "neon-perf" to Preset("neon-4", "coding_performance", "high", null,
            "Generic coding and performance optimisation."),
        "luna-research" to Preset("luna-6", "research", "low", "medium", "Internet and swarm research."),
        "grok-review" to Preset("grok", "review", "medium", "high", "Reviews alongside Sol."),
        "sol-review" to Preset("sol-6.2", "review", "xhigh", null, "Second review seat alongside Grok."),
    )

    private val presetNames = mapOf(
        "claude-opus-5-5" to "Opus 5.5", "sol-6.2" to "Sol 6.2", "astra-6.3" to "Astra 6.3",
        "claude-fable-5-2" to "Fable 5.2", "neon-4" to "Neon 4", "luna-6" to "Luna 6", "grok" to "Grok",
    )

    fun model(row: JSONObject, models: List<JSONObject>): JSONObject? =
        models.find { it.text("slug") == row.text("modelSlug") }

    fun name(row: JSONObject, models: List<JSONObject>): String {
        val slug = row.text("modelSlug")
        return model(row, models)?.text("displayName").orEmpty().ifEmpty { presetNames[slug] ?: slug }
    }

    fun preset(row: JSONObject): Preset? = presets[row.text("presetKey")]

    fun efforts(model: JSONObject?): List<String> =
        model?.optJSONArray("efforts")?.let { list -> List(list.length()) { list.optString(it) } }.orEmpty()

    fun reset(row: JSONObject): JSONObject {
        val preset = preset(row) ?: return row
        return JSONObject(row.toString()).put("editedFromDefault", false).put("modelSlug", preset.slug)
            .put("workTypeKey", preset.workType).put("workTypeCustom", "")
            .put("effort", preset.effort ?: JSONObject.NULL).put("maxEffort", preset.maxEffort ?: JSONObject.NULL)
            .put("notes", preset.notes)
    }

    /// The levels a row asks for that its model no longer offers.
    fun stale(row: JSONObject, models: List<JSONObject>): List<String> {
        val offered = efforts(model(row, models) ?: return emptyList())
        return listOf(row.text("effort"), row.text("maxEffort"))
            .filter { it.isNotEmpty() && it !in offered }.distinct()
    }

    /// The levels above the chosen one, which alone may be the higher limit.
    fun higher(effort: String, offered: List<String>): List<String> {
        val index = offered.indexOf(effort)
        return if (index < 0) emptyList() else offered.drop(index + 1)
    }

    /// Sets the effort, keeping the higher limit only while it is still higher.
    fun withEffort(row: JSONObject, effort: String, offered: List<String>): JSONObject {
        val limit = row.text("maxEffort")
        return JSONObject(row.toString())
            .put("effort", effort.ifEmpty { JSONObject.NULL })
            .put("maxEffort", if (limit in higher(effort, offered)) limit else JSONObject.NULL)
    }

    /// A new model keeps the levels it also offers, and otherwise starts at medium.
    fun withModel(row: JSONObject, slug: String, models: List<JSONObject>): JSONObject {
        val offered = efforts(models.find { it.text("slug") == slug })
        val current = row.text("effort")
        val effort = when {
            offered.isEmpty() -> ""
            current in offered -> current
            "medium" in offered -> "medium"
            else -> offered.first()
        }
        return withEffort(row, effort, offered).put("modelSlug", slug)
    }

    private val vendorPatterns = listOf(
        "anthropic" to "(claude|opus|fable|sonnet|haiku)", "openai" to "(gpt|codex|astra|sol|luna|o1|o3|o4)",
        "google" to "(gemini|neon)", "xai" to "(grok)", "muse" to "(muse)",
    )

    /// The vendor a model id names, as `inferDevModelVendor` reads it.
    fun vendor(slug: String, models: List<JSONObject>): String {
        models.find { it.text("slug") == slug }?.let { return it.text("vendor") }
        val last = slug.lowercase().substringAfterLast('/')
        return vendorPatterns.find { Regex("(^|[-_.])${it.second}($|[-_.\\d])").containsMatchIn(last) }?.first
            ?: "other"
    }

    /// Two or more review seats from one vendor: the row to say it under, the vendor and how many.
    fun reviewHint(rows: List<JSONObject>, models: List<JSONObject>): Triple<String, String, Int>? {
        val seats = rows.filter { isComplete(it) && it.text("workTypeKey") == "review" }
        if (seats.size < 2) return null
        val vendors = seats.map { vendor(it.text("modelSlug"), models) }
        val first = vendors.first()
        if (vendors.any { it != first } || first == "local" || first == "other") return null
        return Triple(seats.last().id, first, seats.size)
    }
}
