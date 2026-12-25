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

/** A row of a list names itself by its summary setting, or its place. */
private fun newsletterItemTitle(session: PageSession, field: JSONObject, item: JSONObject, index: Int): String {
    val name = field.text("summary")
    val value = item.text(name).trim()
    if (value.isEmpty()) return newsletterCopy(session, "builder.fields.item", "index" to index + 1)
    val setting = field.rows("item").firstOrNull { it.text("key") == name }
    return if (setting?.text("kind") == "choice") newsletterChoiceWord(session, setting.text("list"), value) else value
}

private fun newsletterChoiceWord(session: PageSession, list: String, value: Any): String = when {
    value is Number -> value.toString()
    list == "network" -> value.toString().replaceFirstChar { it.uppercase() }
    else -> newsletterCopy(session, "builder.choices.$list.$value")
}

@Composable
internal fun NewsletterProperties(
    session: PageSession, props: JSONObject, fields: List<JSONObject>, catalogue: JSONObject,
    pictures: List<JSONObject>?, accent: String, change: (JSONObject) -> Unit,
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
                if (field.optBoolean("automatic") && props.text(name).isEmpty()) {
                    NessieValueRow(title, label("builder.colour.automatic"))
                    PageButton(label("builder.colour.choose")) { set(accent.ifEmpty { "#4f46e5" }) }
                } else {
                    NewsletterColourField(session, title, props.text(name), ::set)
                    if (field.optBoolean("automatic")) PageButton(label("builder.colour.useAutomatic")) {
                        change(JSONObject(props.toString()).apply { remove(name) })
                    }
                }
            }
            "choice" -> {
                val list = field.text("list")
                val options = choices.newsletterItems(list)
                val value = if (props.isNull(name)) field.opt("fallback") else props.opt(name)
                val automatic = field.optBoolean("optional") && field.isNull("fallback")
                val pairs = options.map { it.toString() to newsletterChoiceWord(session, list, it) }
                ClientMarketingChoice(title, value?.toString().orEmpty(),
                    if (automatic) listOf("" to label("builder.choices.automatic")) + pairs else pairs) { selected ->
                    change(newsletterChoice(props, name, options.find { it.toString() == selected }))
                }
            }
            "list" -> {
                val items = props.rows(name)
                val itemFields = field.rows("item")
                NessieSection(title = title) {
                    var shown by remember { mutableStateOf<Int?>(null) }
                    items.forEachIndexed { index, item ->
                        fun move(to: Int) {
                            set(JSONArray(items.toMutableList().apply { add(to, removeAt(index)) }))
                            shown = to
                        }
                        ClientMarketingLink(newsletterItemTitle(session, field, item, index)) {
                            shown = if (shown == index) null else index
                        }
                        if (shown == index) {
                            NewsletterProperties(session, item, itemFields, catalogue, pictures, accent) { next ->
                                set(JSONArray(items.toMutableList().apply { this[index] = next }))
                            }
                            if (index > 0) PageButton(label("builder.moveUp")) { move(index - 1) }
                            if (index < items.lastIndex) PageButton(label("builder.moveDown")) { move(index + 1) }
                            PageButton(label("builder.actions.remove")) {
                                shown = null
                                set(JSONArray(items.toMutableList().apply { removeAt(index) }))
                            }
                        }
                    }
                    PageButton(newsletterCopy(session, "builder.fields.item", "index" to items.size + 1),
                        items.size < field.optInt("max")) {
                        shown = items.size
                        set(JSONArray(items + newsletterNewItem(itemFields, choices)))
                    }
                }
            }
            "pair" -> NewsletterProperties(session, props.obj(name), field.rows("item"), catalogue, pictures, accent,
                ::set)
            "picture" -> NewsletterPictureField(session, props, catalogue, pictures, change)
            "richtext" -> NewsletterRichText(session, title, props.optString(name)) { set(it) }
            else -> ClientMarketingField(title, props.text(name), { text ->
                val max = field.optInt("max")
                set(if (max > 0) text.take(max) else text)
            }, kind == "lines")
        }
    }
}

/** Formatted words, in a block's settings and in the email itself. */
@Composable
internal fun NewsletterRichText(session: PageSession, title: String, html: String, change: (String) -> Unit) {
    fun label(key: String) = newsletterCopy(session, "builder.richText.$key")
    NessieRichTextEditor(html, change, title, NessieRichTextLabels(
        command = { label(it.name.replaceFirstChar { letter -> letter.lowercase() }) },
        linkUrl = label("linkAddress"), save = label("linkApply"),
        format = outreachCopy(session, "f.label"), attach = outreachCopy(session, "m.insert"),
    ), html = newsletterParagraphs)
}

/** A block's picture, told by its name: the team's file, or the trade and place of one of Nessie's. */
@Composable
private fun NewsletterPictureField(
    session: PageSession, props: JSONObject, catalogue: JSONObject, pictures: List<JSONObject>?,
    change: (JSONObject) -> Unit,
) {
    fun label(key: String) = newsletterCopy(session, key)
    val settings = readPage("newsletter-asset-settings", 0) { session.get("$newsletterApi/settings") }
    val folder = settings.value?.optJSONObject("picturesFolder")
    val id = props.text("pictureId")
    val stock = props.text("stockId")
    var choosing by remember { mutableStateOf(false) }
    fun select(next: String, isStock: Boolean) {
        val value = JSONObject(props.toString())
        value.put("pictureId", if (isStock || next.isEmpty()) JSONObject.NULL else next)
        if (isStock) value.put("stockId", next) else value.remove("stockId")
        change(value)
    }
    val upload = rememberNewsletterPictureUpload(session, folder, LocalNewsletterPicturesChanged.current) {
        choosing = false
        select(it, false)
    }
    val chosen = when {
        id.isNotEmpty() -> pictures?.firstOrNull { it.id == id }?.clientMarketingLabel().orEmpty()
        stock.isNotEmpty() -> newsletterCopy(session, "builder.pictures.stockPicture",
            "industry" to label("builder.pictures.industries.${stock.substringBefore('/')}"),
            "slot" to label("builder.pictures.slots.${stock.substringAfter('/')}"))
        else -> label("builder.pictures.none")
    }
    NessieValueRow(label("builder.fields.picture"), chosen)
    // Not said while the folder is still being read; an empty folder holds no chosen picture either.
    if (id.isNotEmpty() && chosen.isEmpty() && pictures != null) PageNote(label("builder.pictures.gone"))
    PageButton(label(if (id.isEmpty() && stock.isEmpty()) "builder.settings.choosePicture"
        else "builder.settings.changePicture")) { choosing = true }
    NessieSheet(title = label("builder.pictures.title"), isPresented = choosing, onClose = { choosing = false }) {
        NewsletterPictureChooser(session, catalogue, folder, pictures, id, stock, upload) { next, isStock ->
            choosing = false
            select(next, isStock)
        }
    }
    if (stock.isNotEmpty() || id.isNotEmpty()) PageButton(label("builder.pictures.none")) { select("", false) }
}
