package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** Preserve the reading order if the new column count hides one of the inner slots. */
internal fun newsletterChoice(props: JSONObject, key: String, value: Any?): JSONObject {
    val next = JSONObject(props.toString()).put(key, value)
    if (key != "layout" || !props.has("left")) return next
    val visible = when (value) {
        "quarters" -> setOf("middle", "middleRight")
        "thirds" -> setOf("middle")
        else -> emptySet()
    }
    var keeper = "left"
    for (slot in listOf("middle", "middleRight")) {
        if (slot in visible) keeper = slot
        else {
            next.put(keeper, JSONArray(next.rows(keeper) + next.rows(slot)))
            next.put(slot, JSONArray())
        }
    }
    return next
}

private fun newsletterNewItem(fields: List<JSONObject>, choices: JSONObject) = JSONObject().apply {
    for (field in fields) {
        val name = field.text("key")
        when (field.text("kind")) {
            "picture" -> put("pictureId", JSONObject.NULL)
            "yesno" -> put(name, false)
            "choice" -> put(name, choices.newsletterItems(field.text("list")).firstOrNull() ?: JSONObject.NULL)
            else -> put(name, "")
        }
    }
}

@Composable
internal fun NewsletterProperties(
    session: PageSession, props: JSONObject, fields: List<JSONObject>, catalogue: JSONObject,
    pictures: List<JSONObject>, change: (JSONObject) -> Unit,
) {
    val choices = catalogue.obj("choices")
    fun label(key: String) = newsletterCopy(session, key)
    for (field in fields) key(field.text("key")) {
        val name = field.text("key")
        val title = label("builder.fields." + field.text("label"))
        val kind = field.text("kind")
        fun set(value: Any?) = change(JSONObject(props.toString()).put(name, value))
        when (kind) {
            "yesno" -> NessieSwitchRow(title, props.optBoolean(name), { set(it) })
            "number" -> {
                val min = field.optInt("min")
                val max = field.optInt("max").coerceAtLeast(min)
                NessieStepper(title, props.optInt(name).coerceIn(min, max), { set(it) }, min, max)
            }
            "colour" -> {
                ClientMarketingField(title, props.text(name), { set(it) })
                if (field.optBoolean("automatic") && !props.isNull(name))
                    PageButton(label("builder.choices.automatic")) { set(null) }
            }
            "choice" -> {
                val list = field.text("list")
                val options = choices.newsletterItems(list)
                val value = if (props.isNull(name)) field.opt("fallback") else props.opt(name)
                val automatic = field.optBoolean("optional") && field.isNull("fallback")
                val pairs = options.map {
                    val text = when {
                        it is Number -> it.toString()
                        list == "network" -> it.toString().replaceFirstChar { ch -> ch.uppercase() }
                        else -> label("builder.choices.$list.$it")
                    }
                    it.toString() to text
                }
                ClientMarketingChoice(title, value?.toString().orEmpty(),
                    if (automatic) listOf("" to label("builder.choices.automatic")) + pairs else pairs) { selected ->
                    change(newsletterChoice(props, name, options.find { it.toString() == selected }))
                }
            }
            "list" -> {
                val items = props.rows(name)
                val itemFields = field.rows("item")
                NessieSection(title = title) {
                    items.forEachIndexed { index, item ->
                        NewsletterProperties(session, item, itemFields, catalogue, pictures) { replacement ->
                            set(JSONArray(items.toMutableList().apply { this[index] = replacement }))
                        }
                        PageButton(label("builder.actions.remove")) {
                            set(JSONArray(items.toMutableList().apply { removeAt(index) }))
                        }
                    }
                    PageButton(newsletterCopy(session, "builder.fields.item", "index" to items.size + 1),
                        items.size < field.optInt("max")) {
                        set(JSONArray(items + newsletterNewItem(itemFields, choices)))
                    }
                }
            }
            "pair" -> NewsletterProperties(session, props.obj(name), field.rows("item"), catalogue, pictures, ::set)
            "picture" -> {
                val stock = props.text("stockId")
                var industry by remember(stock) { mutableStateOf(stock.substringBefore('/')) }
                fun select(id: String, isStock: Boolean) {
                    val next = JSONObject(props.toString())
                    next.put("pictureId", if (isStock || id.isEmpty()) JSONObject.NULL else id)
                    if (isStock) next.put("stockId", id) else next.remove("stockId")
                    change(next)
                }
                if (pictures.isNotEmpty()) ClientMarketingChoice(label("builder.settings.choosePicture"),
                    props.text("pictureId"), pictures.clientMarketingOptions()) { select(it, false) }
                ClientMarketingChoice(label("designs.pictures"), industry,
                    catalogue.newsletterItems("industries").map { it.toString() to label("designs.industries.$it") }) {
                    industry = it
                }
                if (industry.isNotBlank()) ClientMarketingChoice(label("builder.settings.choosePicture"), stock,
                    catalogue.newsletterItems("slots").map { slot ->
                        val place = slot.toString().substringBefore('-')
                        "$industry/$slot" to newsletterCopy(session, "designs.brand.places.$place",
                            "number" to slot.toString().substringAfterLast('-'))
                    }) { select(it, true) }
                if (stock.isNotEmpty() || props.text("pictureId").isNotEmpty())
                    PageButton(label("builder.actions.remove")) { select("", false) }
            }
            "richtext" -> NessieRichTextEditor(props.optString(name), { set(it) }, title,
                NessieRichTextLabels(
                    command = { label("builder.richText." + it.name.replaceFirstChar { letter -> letter.lowercase() }) },
                    linkUrl = label("builder.richText.linkAddress"), save = label("builder.richText.linkApply"),
                    format = outreachCopy(session, "f.label"), attach = outreachCopy(session, "m.insert"),
                ), html = newsletterParagraphs)
            else -> ClientMarketingField(title, props.text(name), { text ->
                val max = field.optInt("max")
                set(if (max > 0) text.take(max) else text)
            }, kind == "lines")
        }
    }
}
