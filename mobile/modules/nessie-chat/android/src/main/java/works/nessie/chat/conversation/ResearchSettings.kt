package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Locale

internal fun JSONObject.researchStrings(key: String): List<String> {
    val array = optJSONArray(key) ?: return emptyList()
    return (0 until array.length()).mapNotNull { array.opt(it) as? String }
}

/** Only explicit edits are sent. Null releases a locked setting back to the planner. */
internal class BriefEdits {
    var pillars by mutableStateOf<List<String>?>(null)
    val settings = mutableStateMapOf<String, Any>()
    fun chapters(brief: JSONObject) = pillars ?: brief.researchStrings("pillars")
    fun cleaned(brief: JSONObject) = chapters(brief).map { it.trim() }.filter { it.isNotBlank() }
    fun problem(brief: JSONObject): String? {
        val values = cleaned(brief)
        return when {
            values.isEmpty() && pillars != null -> "Add at least one pillar."
            values.size > 60 -> "A brief can have at most 60 pillars."
            values.any { it.length > 400 } -> "Keep each pillar under 400 characters."
            else -> null
        }
    }

    fun body(brief: JSONObject, reply: Boolean): JSONObject {
        val body = JSONObject()
        if (pillars != null && cleaned(brief) != brief.researchStrings("pillars")) {
            body.put("pillars", JSONArray(cleaned(brief)))
        }
        if (settings.isNotEmpty()) body.put("settings", JSONObject().also { obj ->
            settings.forEach { (key, value) -> obj.put(key, value) }
        })
        if (reply && body.length() > 0) body.put("baseRevision", brief.getInt("revision"))
        return body
    }
    fun reset() { pillars = null; settings.clear() }
}

@Composable
internal fun ResearchChapters(t: PageCopy, brief: JSONObject, edits: BriefEdits, enabled: Boolean) {
    val values = edits.chapters(brief)
    NessieSection(title = t("Pillars")) {
        NessieText(t("Each pillar becomes a chapter."), role = NessieTextRole.Caption)
        if (values.isEmpty()) NessieListRow(t("No pillars yet."))
        values.forEachIndexed { index, value ->
            if (enabled) {
                val label = t("Pillar %lld", index + 1)
                NessieFormField(label) {
                    NessieTextArea(value, { edits.pillars = values.toMutableList().apply { set(index, it) } },
                        label, minLines = 1)
                }
                fun move(to: Int) {
                    edits.pillars = values.toMutableList().apply { add(to, removeAt(index)) }
                }
                NessieChipStrip {
                    if (index > 0) NessieChip(t("Move pillar %lld up", index + 1), icon = NessieIconName.ArrowUp,
                        onClick = { move(index - 1) })
                    if (index < values.lastIndex) NessieChip(t("Move pillar %lld down", index + 1),
                        icon = NessieIconName.ArrowDown, onClick = { move(index + 1) })
                    NessieChip(t("Remove pillar %lld", index + 1), icon = NessieIconName.Trash,
                        onClick = { edits.pillars = values.toMutableList().apply { removeAt(index) } })
                }
            } else NessieListRow("${index + 1}. $value", titleLines = Int.MAX_VALUE)
        }
        if (enabled && values.size < 60) NessieButton(t("Add pillar"), { edits.pillars = values + "" })
        if (enabled && edits.pillars != null) NessieButton(t("Undo"), { edits.pillars = null })
        edits.problem(brief)?.let { NessieErrorState(t(it), layout = NessieStateLayout.Inline) }
    }
}

private val outputLanguages = listOf("en", "cs", "es", "de", "it", "zh", "ja", "fr", "pt", "ar", "ru", "ko")
// packages/schemas/src/deep-water-brief-vocabulary.ts
private val sourceLanguages = listOf(
  "en", "zh", "es", "ar", "hi", "fr", "pt", "ru", "de", "ja", "ko", "it",
  "bn", "my", "fil", "gu", "id", "jv", "kn", "km", "lo", "ms", "ml", "mn",
  "mr", "ne", "pa", "si", "ta", "te", "th", "ur", "uz", "vi", "he", "ku",
  "fa", "tr", "am", "ha", "ig", "mg", "so", "sw", "yo", "zu", "sq", "hy",
  "az", "eu", "be", "bs", "bg", "ca", "hr", "cs", "da", "nl", "et", "fi",
  "gl", "ka", "el", "hu", "is", "ga", "kk", "lv", "lt", "lb", "mk", "mt",
  "no", "pl", "ro", "sr", "sk", "sl", "sv", "uk", "cy", "ht", "mi",
)

@Composable
internal fun ResearchSettings(t: PageCopy, brief: JSONObject, edits: BriefEdits, enabled: Boolean) {
    val settings = brief.obj("settings")
    val locked = brief.researchStrings("lockedSettings")
    fun current(key: String): String = edits.settings[key] as? String ?: settings.text(key)
    fun language(code: String) = Locale.forLanguageTag(code).getDisplayLanguage(t.locale)
    @Composable fun unlock(vararg keys: String) {
        if (enabled && keys.any { key -> (key in edits.settings || key in locked) && edits.settings[key] !== JSONObject.NULL }) {
            NessieButton(t("Let DeepWater choose"), { keys.forEach { edits.settings[it] = JSONObject.NULL } })
        }
    }
    @Composable fun choice(label: String, key: String, values: List<String>, titles: List<String>) {
        val detail = key == "chapterDepth"
        val value = if (detail && current("reportLength") == "dissertation") "dissertation" else current(key)
        val options = values.zip(titles).map { (id, title) -> NessieOption(id, title) }
        if (!enabled) {
            options.firstOrNull { it.value == value }?.let { NessieListRow(t(label), subtitle = it.title) }
            return
        }
        NessieFormField(t(label)) {
            NessieSelect(t(label), value, { selected ->
                if (detail) {
                    edits.settings["reportLength"] = if (selected == "dissertation") "dissertation" else "standard"
                    edits.settings[key] = if (selected == "dissertation") "exhaustive" else selected
                } else edits.settings[key] = selected
            }, options)
        }
        if (detail) unlock(key, "reportLength") else unlock(key)
    }
    var advanced by remember { mutableStateOf(false) }
    var picking by remember { mutableStateOf(false) }
    val languages = (edits.settings["languages"] as? JSONArray)?.let {
        JSONObject().put("languages", it).researchStrings("languages")
    } ?: settings.researchStrings("languages")
    NessieSection(title = t("Settings")) {
        choice("How thorough", "depth", listOf("light", "standard", "deep", "heavy"),
            listOf("Light", "Standard", "Deep", "Heavy").map { t(it) })
        choice("Report detail", "chapterDepth", listOf("brief", "standard", "detailed", "exhaustive", "dissertation"),
            listOf("Brief", "Standard", "Detailed", "Exhaustive", "Dissertation").map { t(it) })
        choice("Report language", "outputLanguage", outputLanguages, outputLanguages.map(::language))
        NessieDisclosure(t("Advanced settings"), advanced, { advanced = it }) {
            NessieListRow(t("Source languages"), subtitle = languages.joinToString { language(it) },
                onClick = if (enabled) ({ picking = true }) else null)
            unlock("languages")
            choice("Source search", "searchQuality", listOf("standard", "premium"),
                listOf(t("Standard"), t("Premium — reads more results for each search")))
            choice("Sources from", "recency", listOf("any", "day", "week", "month", "year"),
                listOf("Any time", "The past day", "The past week", "The past month", "The past year").map { t(it) })
            choice("Writing style", "writingStyle",
                listOf("standard", "scientific", "literary", "newsweekly", "plain", "narrative", "explanatory", "executive"),
                listOf("Standard", "Scientific", "Literary", "News weekly", "Plain", "Narrative", "Explanatory", "Executive").map { t(it) })
        }
    }
    if (picking && enabled) NessieSelectSheet(t("Source languages"), true, { picking = false },
        sourceLanguages.map { NessieOption(it, language(it)) }, t("Source languages"), values = languages,
        onChangeValues = { edits.settings["languages"] = JSONArray(it) })
}
