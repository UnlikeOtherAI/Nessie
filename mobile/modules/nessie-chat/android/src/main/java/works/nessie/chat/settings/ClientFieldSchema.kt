package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** A structured field's shape, built from named parts instead of typed as JSON. */
internal data class SchemaNode(
    val id: Int = nextId++, val type: String = "object", val key: String = "", val title: String = "",
    val required: Boolean = false, val children: List<SchemaNode> = emptyList(),
) {
    val valid: Boolean
        get() = when (type) {
            "array" -> children.size == 1 && children[0].valid
            "object" -> children.map { it.key }.distinct().size == children.size && children.all {
                it.key.matches(partKey) && it.title.isNotEmpty() && it.title.length <= 200 && it.valid
            }
            else -> true
        }

    fun json(): JSONObject {
        val result = JSONObject().put("type", type)
        if (title.isNotEmpty()) result.put("title", title)
        if (type == "object") {
            val properties = JSONObject()
            children.forEach { properties.put(it.key, it.json()) }
            result.put("properties", properties).put("additionalProperties", false)
                .put("required", JSONArray(children.filter { it.required }.map { it.key }))
        } else if (type == "array") {
            result.put("maxItems", 50)
            children.firstOrNull()?.let { result.put("items", it.json()) }
        }
        return result
    }

    companion object {
        private var nextId = 0
        private val partKey = Regex("[a-z][a-z0-9_]{0,62}")

        fun read(value: JSONObject): SchemaNode {
            val type = value.text("type")
            if (type == "array") {
                return SchemaNode(type = type, title = value.text("title"), children = listOf(read(value.obj("items"))))
            }
            val properties = value.obj("properties")
            val needed = value.optJSONArray("required")
            val required = (0 until (needed?.length() ?: 0)).map { needed?.optString(it) }.toSet()
            return SchemaNode(type = type, title = value.text("title"),
                children = properties.keys().asSequence().sorted().map { key ->
                    val child = read(properties.obj(key))
                    child.copy(key = key, title = child.title.ifEmpty { key }, required = key in required)
                }.toList())
        }
    }
}

@Composable
internal fun SchemaNodeEditor(
    session: PageSession, node: SchemaNode, depth: Int, enabled: Boolean, change: (SchemaNode) -> Unit,
) {
    fun word(key: String) = session.clientSettings("commsCrm.$key")
    val types = listOf("string", "number", "integer", "boolean") +
        if (depth < 3) listOf("object", "array") else emptyList()
    val chooseType: (String) -> Unit = { type ->
        change(node.copy(type = type,
            children = if (type == "array") listOf(SchemaNode(type = "string")) else emptyList()))
    }
    NessiePageMargin {
        NessieFormField(word("profiles.json.valueType")) {
            NessieSelect(word("profiles.json.valueType"), node.type, chooseType,
                types.map { NessieOption(it, word("profiles.json.types.$it")) }, enabled = enabled)
        }
    }
    node.children.forEachIndexed { index, child ->
        key(child.id) {
            fun replace(next: SchemaNode) =
                change(node.copy(children = node.children.toMutableList().apply { set(index, next) }))
            if (node.type == "object") {
                NessiePageMargin {
                    NessieFormField(word("profiles.json.key")) {
                        NessieTextField(child.key, { replace(child.copy(key = it)) }, word("profiles.json.key"),
                            enabled = enabled)
                    }
                }
                NessiePageMargin {
                    NessieFormField(word("profiles.json.label")) {
                        NessieTextField(child.title, { replace(child.copy(title = it)) }, word("profiles.json.label"),
                            enabled = enabled)
                    }
                }
                NessieSwitchRow(word("import.required"), child.required, { replace(child.copy(required = it)) },
                    lockedReason = if (enabled) null else word("fields.typeFixed"))
            }
            SchemaNodeEditor(session, child, depth + 1, enabled, ::replace)
            if (node.type == "object" && enabled) PageButton(word("fields.remove")) {
                change(node.copy(children = node.children.filterNot { it.id == child.id }))
            }
        }
    }
    if (node.type == "object" && enabled) {
        PageButton(word("profiles.json.add"), node.children.size < 20) {
            var number = node.children.size + 1
            while (node.children.any { it.key == "field_$number" }) number++
            change(node.copy(children = node.children + SchemaNode(type = "string", key = "field_$number")))
        }
    }
}
