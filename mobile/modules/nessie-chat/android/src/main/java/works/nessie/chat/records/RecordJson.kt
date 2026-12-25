package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private fun JSONArray?.values(): List<Any> = if (this == null) emptyList() else (0 until length()).map { get(it) }

private val sharedKeywords = setOf("\$schema", "\$id", "\$comment", "title", "description", "default", "type", "enum")
private val shapeKeywords = mapOf(
    "string" to setOf("minLength", "maxLength", "format"), "number" to setOf("minimum", "maximum"),
    "integer" to setOf("minimum", "maximum"), "boolean" to emptySet(),
    "object" to setOf("properties", "required", "additionalProperties"),
    "array" to setOf("items", "minItems", "maxItems"),
)

private fun JSONObject.nodeType() = text("type").ifEmpty {
    optJSONArray("type").values().filterIsInstance<String>().firstOrNull { it != "null" }.orEmpty()
}

// Never let a partial editor strip members of an unsupported object.
internal fun supportedRecordNode(schema: JSONObject, depth: Int = 1): Boolean {
    val type = schema.nodeType()
    val extra = shapeKeywords[type] ?: return false
    if (depth > 4 || schema.keys().asSequence().any { it !in sharedKeywords && it !in extra }) return false
    return when (type) {
        "object" -> {
            val properties = schema.optJSONObject("properties") ?: return false
            properties.length() <= 100 && properties.keys().asSequence().all {
                val child = properties.optJSONObject(it)
                child != null && supportedRecordNode(child, depth + 1)
            }
        }
        "array" -> supportedRecordNode(schema.obj("items"), depth + 1)
        else -> true
    }
}

@Composable
internal fun RecordJson(
    session: PageSession, label: String, node: JSONObject, value: Any?, change: (Any?) -> Unit,
) {
    if (!supportedRecordNode(node)) {
        NessieListRow(label, subtitle = session.recordReadable(value), subtitleLines = Int.MAX_VALUE)
        return
    }
    val type = node.nodeType()
    val options = node.optJSONArray("enum").values()
    when {
        options.isNotEmpty() -> {
            val selected = options.indexOfFirst { it == value }.takeIf { it >= 0 }
            NessieSelect(label, selected, { change(options[it]) }, options.mapIndexed { i, option ->
                NessieOption(i, if (option == JSONObject.NULL) session.records("profiles.nullValue") else recordFieldDisplay(option))
            })
        }
        type == "object" -> {
            val fields = node.obj("properties")
            val current = value as? JSONObject ?: JSONObject()
            NessieSection(title = label) {
                for (name in fields.keys().asSequence().sorted()) {
                    val child = fields.obj(name)
                    var expanded by remember(name) { mutableStateOf(false) }
                    val title = child.text("title").ifEmpty { name }
                    val required = name in node.optJSONArray("required").values()
                    NessieDisclosure(if (required) "$title *" else title, expanded, { expanded = it }) {
                        if (child.text("description").isNotEmpty()) PageNote(child.text("description"))
                        RecordJson(session, title, child, current.opt(name)) { item ->
                            change(JSONObject(current.toString()).put(name, item ?: JSONObject.NULL))
                        }
                        if (!required && current.has(name))
                            PageButton(session.records("fields.remove")) {
                                change(JSONObject(current.toString()).apply { remove(name) })
                            }
                    }
                }
            }
        }
        type == "array" -> {
            val items = (value as? JSONArray).values()
            items.forEachIndexed { i, item ->
                RecordJson(session, label, node.obj("items"), item) { change(JSONArray(items).put(i, it ?: JSONObject.NULL)) }
                PageButton(session.records("fields.remove"), items.size > node.optInt("minItems", 0)) {
                    change(JSONArray(items).apply { remove(i) })
                }
            }
            PageButton(session.records("fields.addAnother"), items.size < node.optInt("maxItems", 50)) {
                change(JSONArray(items).put(JSONObject.NULL))
            }
        }
        type == "boolean" -> NessieSelect(label, value as? Boolean, change, listOf(
            NessieOption(true, session.records("yes")), NessieOption(false, session.records("no"))))
        node.text("format") in setOf("date", "date-time") ->
            RecordDate(session, label, node.text("format") == "date", value, change)
        else -> ClientsField(label, recordFieldDisplay(value)) { text ->
            change(when (type) {
                "integer" -> text.toLongOrNull() ?: text
                "number" -> text.toDoubleOrNull()?.takeIf { it.isFinite() } ?: text
                else -> text
            })
        }
    }
    if ("null" in node.optJSONArray("type").values()) PageButton(session.records("profiles.setNull")) { change(JSONObject.NULL) }
}
