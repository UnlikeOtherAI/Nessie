package works.nessie.chat

import org.json.JSONObject

/*
 * What a board card says beyond the ticket's name (web `KanbanCard`): the start of its description, its
 * labels and the fields its project shows on cards, and what hangs on it.
 */

/** `CARD_FIELD_CHIP_LIMIT`: labels and field values share one cap. */
private const val CHIP_LIMIT = 3
private const val EXCERPT_LENGTH = 180

private val MARKDOWN = listOf(
    Regex("!\\[[^\\]]*\\]\\([^)]*\\)") to " ",
    Regex("\\[([^\\]]*)\\]\\([^)]*\\)") to "$1",
    Regex("(?m)^\\s{0,3}(?:#{1,6}\\s+|>\\s?|[-*+]\\s+|\\d+[.)]\\s+)") to "",
    Regex("(?m)^\\s*(?:```|~~~).*$") to "",
    Regex("(\\*\\*|__|\\*|_|`)(?=\\S)([^\\n]*?\\S)\\1") to "$2",
    Regex("\\s+") to " ",
)

/** The description read as words: images drop out, links keep their text, the markers go. */
private fun plainText(markdown: String): String =
    MARKDOWN.fold(markdown) { text, (pattern, with) -> pattern.replace(text, with) }.trim()

internal fun ticketExcerpt(task: JSONObject): String {
    val purpose = if (task.text("title").isEmpty()) "" else plainText(task.text("purpose"))
    val text = purpose.ifEmpty { plainText(task.text("detail")) }
    return if (text.length <= EXCERPT_LENGTH) text else text.take(EXCERPT_LENGTH).trimEnd() + "..."
}

/** Labels first, then the values of the fields marked for cards; what does not fit is one "+N". */
internal fun ticketChips(task: JSONObject, fields: List<JSONObject>, people: List<JSONObject>): String {
    val values = task.optJSONObject("fieldValues") ?: JSONObject()
    val all = task.rows("labels").map { it.text("name") } +
        fields.filter { it.optBoolean("showOnCard") }.sortedBy { it.optLong("position") }
            .flatMap { chipValues(it, values.opt(it.id), people) }
    val line = all.take(CHIP_LIMIT).joinToString(", ")
    return if (all.size > CHIP_LIMIT) "$line +${all.size - CHIP_LIMIT}" else line
}

private fun chipValues(field: JSONObject, value: Any?, people: List<JSONObject>): List<String> {
    if (value == null || value == JSONObject.NULL || value == "") return emptyList()
    fun option(id: Any?) = field.rows("options").firstOrNull { it.id == id }?.text("label")
    return when (field.text("type")) {
        "select" -> listOfNotNull(option(value))
        "multi_select" -> (value as? org.json.JSONArray)?.let { ids ->
            List(ids.length()) { option(ids.opt(it)) }.filterNotNull()
        }.orEmpty()
        "user" -> listOfNotNull(people.firstOrNull { it.id == value }?.text("displayName")?.ifEmpty { null })
        "number" -> (value as? Number)?.let {
            val number = it.toDouble()
            val shown = if (number % 1.0 == 0.0) number.toLong().toString() else number.toString()
            listOf(field.text("name") + " " + shown)
        }.orEmpty()
        else -> listOfNotNull((value as? String)?.take(40))
    }
}

internal fun PageSession.ticketEvalLine(task: JSONObject): String {
    val progress = task.optJSONObject("evalProgress") ?: return ""
    return proj("evals.progressNamed", "checked" to progress.optInt("checked"), "total" to progress.optInt("total"))
}

/** Comments and files, each only when there is one. */
internal fun PageSession.ticketCountLines(task: JSONObject): List<String> =
    listOf("board.comments" to "commentCount", "board.files" to "attachmentCount").map { (key, field) ->
        val count = task.optInt(field)
        if (count > 0) projCount(key, count) else ""
    }
