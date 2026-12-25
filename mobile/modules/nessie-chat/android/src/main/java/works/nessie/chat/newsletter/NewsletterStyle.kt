package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** The web's one palette of named colours (`LABEL_PALETTE`), with black and white. */
private val newsletterColours = listOf(
    "#000000" to "black", "#ffffff" to "white", "#6b7280" to "grey", "#ef4444" to "red", "#f97316" to "orange",
    "#f59e0b" to "amber", "#eab308" to "yellow", "#22c55e" to "green", "#14b8a6" to "teal", "#3b82f6" to "blue",
    "#6366f1" to "indigo", "#8b5cf6" to "violet", "#ec4899" to "pink", "#a16207" to "brown",
)

/** One of the email's colours: the web's named ones as swatches, or any other. */
@Composable
internal fun NewsletterColourField(session: PageSession, title: String, value: String, change: (String) -> Unit) {
    NessiePageMargin {
        NessieColorPicker(title, value, change, swatches = newsletterColours.map { (hex, name) ->
            NessieSwatch(hex, newsletterCopy(session, "colourNames.$name"))
        })
    }
}

/** How many families the list shows at once; the search narrows the rest. */
private const val newsletterFontsShown = 60

/** Any family of the web's list, most used first, found by its kind and name. */
@Composable
private fun NewsletterFontField(
    session: PageSession, title: String, value: String, optional: Boolean, catalogue: JSONObject,
    change: (String) -> Unit,
) {
    fun label(key: String) = newsletterCopy(session, key)
    var open by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    var kind by remember { mutableStateOf("all") }
    val fonts = remember(catalogue) { catalogue.newsletterItems("fonts").filterIsInstance<JSONObject>() }
    NessieListRow(title,
        subtitle = value.ifEmpty { label(if (optional) "builder.style.sameFont" else "builder.fonts.choose") },
        accessory = NessieRowAccessory.Chevron, onClick = { open = !open; query = ""; kind = "all" })
    // What Gmail and Outlook show in place of the chosen family.
    val fallback = if (value.isEmpty()) "" else fonts.find { it.text("family") == value }?.text("fallback").orEmpty()
    if (fallback.isNotEmpty()) {
        PageNote(newsletterCopy(session, "builder.style.fontFallback", "fallback" to fallback))
    }
    if (!open) return
    fun use(family: String) {
        open = false
        change(family)
    }
    NessieSection(title = label("builder.fonts.title")) {
        PageNote(newsletterCount(session, "builder.fonts.lead", fonts.size))
        NessiePageMargin {
            NessieSearchField(query, { query = it }, placeholder = label("builder.fonts.search"))
        }
        if (optional && value.isNotEmpty()) PageButton(label("builder.style.useSameFont")) { use("") }
        ClientMarketingChoice(label("builder.fonts.kind"), kind,
            listOf("all" to label("builder.fonts.all")) + catalogue.newsletterItems("fontCategories").map {
                it.toString() to label("builder.style.fontCategory.$it")
            }) { kind = it }
        val needle = query.trim()
        val matches = fonts.filter {
            (kind == "all" || it.text("category") == kind) && (it.text("family").contains(needle, true) ||
                it.text("category").contains(needle, true))
        }
        if (matches.isEmpty()) PageNote(newsletterCopy(session, "builder.fonts.none", "query" to query))
        for (font in matches.take(newsletterFontsShown)) key(font.text("family")) {
            val family = font.text("family")
            NessieChoiceRow(family, family == value, { use(family) },
                detail = label("builder.style.fontCategory.${font.text("category")}"),
                titleFontFamily = rememberNewsletterFontSample(family))
        }
        if (matches.size > newsletterFontsShown) {
            PageNote(newsletterCount(session, "builder.fonts.more", matches.size - newsletterFontsShown))
        }
    }
}

@Composable
internal fun NewsletterContentStyle(
    session: PageSession, catalogue: JSONObject, style: JSONObject, change: (JSONObject) -> Unit,
) {
    var expanded by remember { mutableStateOf(false) }
    PageButton(newsletterCopy(session, "builder.style.title")) { expanded = !expanded }
    if (!expanded) return
    fun set(key: String, value: String) {
        val next = JSONObject(style.toString())
        if (value.isEmpty() && key in listOf("headingFontFamily", "cardColor")) next.remove(key)
        else next.put(key, value)
        change(next)
    }
    for ((key, label) in listOf("fontFamily" to "font", "headingFontFamily" to "headingFont")) {
        NewsletterFontField(session, newsletterCopy(session, "builder.style.$label"), style.text(key),
            key == "headingFontFamily", catalogue) { set(key, it) }
    }
    for (key in listOf("accentColor", "textColor", "cardColor", "backgroundColor")) {
        // The card is white until a colour is chosen.
        val value = style.text(key).ifEmpty { if (key == "cardColor") "#ffffff" else "" }
        NewsletterColourField(session, newsletterCopy(session, "builder.style.$key"), value) { set(key, it) }
    }
    ClientMarketingChoice(newsletterCopy(session, "builder.style.buttonShape"),
        style.text("buttonShape").ifEmpty { "rounded" },
        listOf("rounded", "pill", "square").map { it to newsletterCopy(session, "builder.choices.buttonShape.$it") }) {
        set("buttonShape", it)
    }
}
