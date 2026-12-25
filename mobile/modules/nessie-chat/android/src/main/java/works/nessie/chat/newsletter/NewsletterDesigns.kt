package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/**
 * The designs are drawn in palettes that only have made-up names, so a scheme is told by its colours as words.
 * The hue decides the word; nothing about the design is read from its name.
 */
internal fun newsletterColourKey(hex: String): String? {
    val digits = hex.removePrefix("#")
    val value = digits.takeIf { it.length == 6 }?.toIntOrNull(16) ?: return null
    val red = (value shr 16) / 255.0
    val green = (value shr 8 and 255) / 255.0
    val blue = (value and 255) / 255.0
    val high = maxOf(red, green, blue)
    val low = minOf(red, green, blue)
    val spread = high - low
    val light = (high + low) / 2
    val saturation = if (spread == 0.0) 0.0 else spread / (1 - Math.abs(2 * light - 1))
    if (light < 0.13) return "black"
    if (light > 0.95 || light > 0.88 && saturation < 0.45) return "white"
    if (saturation < 0.14) return "grey"
    var hue = 60 * when (high) {
        red -> (green - blue) / spread
        green -> (blue - red) / spread + 2
        else -> (red - green) / spread + 4
    }
    if (hue < 0) hue += 360
    return when {
        hue < 15 || hue >= 345 -> if (light > 0.75) "pink" else "red"
        hue < 42 -> if (light < 0.35) "brown" else "orange"
        hue < 65 -> if (light < 0.35) "brown" else "yellow"
        hue < 165 -> "green"
        hue < 195 -> "teal"
        hue < 255 -> "blue"
        hue < 300 -> "violet"
        else -> "pink"
    }
}

private fun newsletterBrandInput(brand: JSONObject) = if (brand.length() > 0) brand else
    clientMarketingBody("industry" to null, "ownPictures" to JSONObject(), "socialLinks" to JSONArray())

/** A scheme's button colour and page colour; empty when the design cannot be drawn. */
internal suspend fun newsletterSchemeWords(
    session: PageSession, design: String, palette: String, brand: JSONObject,
): String {
    val result = try {
        session.render("design", design, clientMarketingBody("fonts" to 0, "palette" to palette, "pictures" to "each"),
            newsletterBrandInput(brand), newsletterCopy(session, "native.languageCode")) as JSONObject
    } catch (cancelled: kotlinx.coroutines.CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        return ""
    }
    val style = result.obj("document").obj("root").obj("props")
    return listOf(style.text("accentColor"), style.text("backgroundColor")).mapNotNull(::newsletterColourKey)
        .distinct().joinToString { newsletterCopy(session, "colourNames.$it") }
}

@Composable
private fun NewsletterPicturesChoice(
    session: PageSession, brand: JSONObject, industries: List<String>, value: String, select: (String) -> Unit,
) {
    fun label(key: String) = newsletterCopy(session, key)
    ClientMarketingChoice(label("designs.pictures"), value, buildList {
        add("each" to label("designs.picturesEach"))
        if (brand.obj("ownPictures").length() > 0) add("own" to label("designs.picturesOwn"))
        for (industry in industries) add(industry to label("designs.industries.$industry"))
    }, select)
}

/** The design store: every design by name, shown with the pictures a person names, then tried and used. */
@Composable
internal fun NewsletterDesignStore(
    session: PageSession, actions: PageActions, designs: List<JSONObject>, catalogue: JSONObject,
    brand: JSONObject, current: NewsletterStart, close: () -> Unit, use: (NewsletterStart) -> Unit,
) {
    fun label(key: String) = newsletterCopy(session, key)
    val before = current.source.takeIf { it.startsWith("design/") }?.substringAfter('/')
    var open by remember { mutableStateOf(before) }
    var pictures by remember {
        mutableStateOf(if (before != null) current.pictures else brand.text("industry").ifEmpty { "each" })
    }
    var query by remember { mutableStateOf("") }
    var kind by remember { mutableStateOf("all") }
    // The designs a search found; null while nothing is searched for.
    var found by remember { mutableStateOf<Set<String>?>(null) }
    val industries = catalogue.newsletterItems("industries").map { it.toString() }
    // The web's own search: every language's words, accents and a typing slip aside.
    LaunchedEffect(query) {
        val needle = query.trim()
        found = if (needle.isEmpty()) null else try {
            val ids = session.render("designSearch", needle) as JSONArray
            (0 until ids.length()).map(ids::getString).toSet()
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            null
        }
    }
    var colours by remember { mutableStateOf(emptyMap<String, String>()) }
    LaunchedEffect(designs) {
        for (design in designs) {
            if (design.id in colours) continue
            val words = newsletterSchemeWords(session, design.id,
                design.optJSONArray("palettes")?.optString(0).orEmpty(), brand)
            colours = colours + (design.id to words)
        }
    }
    PageBackHandler(session, true) { if (open != null) open = null else close() }
    // An industry somebody names is the team's from then on; a mix and the team's own pictures are only a look.
    fun choose(next: String) {
        pictures = next
        if (next == "each" || next == "own" || next == brand.text("industry")) return
        actions.newsletter(session, "industry", label("designs.brand.failed")) {
            session.exchange("$newsletterApi/settings", "PUT",
                clientMarketingBody("brand" to clientMarketingBody("industry" to next)))
        }
    }
    val design = designs.find { it.id == open }
    if (design != null) {
        NewsletterDesignDetail(session, design, brand, industries, pictures, current.takeIf { before == design.id },
            ::choose, { open = null }, use)
        return
    }
    NessieSection(title = label("designs.title")) {
        PageNote(label("designs.storeLead"))
        NewsletterPicturesChoice(session, brand, industries, pictures, ::choose)
        ClientMarketingChoice(label("designs.kind"), kind,
            listOf("all" to label("designs.kindAll")) + catalogue.newsletterItems("designCategories").map {
                it.toString() to label("designs.categories.$it")
            }) { kind = it }
        NessiePageMargin { NessieSearchField(query, { query = it }, placeholder = label("designs.search")) }
        PageButton(label("designs.brandLink"), actions.busy == null) { session.open("$newsletterHome?tab=settings") }
        PageButton(label("actions.cancel"), onClick = close)
    }
    val shown = designs.filter {
        (kind == "all" || it.text("category") == kind) && found?.contains(it.id) != false
    }
    if (shown.isEmpty()) PageNote(label("designs.none"))
    for (row in shown) key(row.id) {
        // In its first colours and fonts, with the pictures a person named.
        val look = NewsletterStart("design/${row.id}", row.optJSONArray("palettes")?.optString(0).orEmpty(), 0,
            pictures, brand)
        NewsletterDesignRow(session, look, row, colours[row.id].orEmpty()) { open = row.id }
    }
}

@Composable
private fun NewsletterDesignDetail(
    session: PageSession, design: JSONObject, brand: JSONObject, industries: List<String>, pictures: String,
    chosen: NewsletterStart?, choose: (String) -> Unit, back: () -> Unit, use: (NewsletterStart) -> Unit,
) {
    fun label(key: String) = newsletterCopy(session, key)
    val palettes = design.newsletterItems("palettes").map { it.toString() }
    var palette by remember(design.id) { mutableStateOf(chosen?.palette ?: palettes.firstOrNull().orEmpty()) }
    var font by remember(design.id) { mutableStateOf(chosen?.font ?: 0) }
    val look = NewsletterStart("design/${design.id}", palette, font, pictures, brand)
    var colours by remember(design.id) { mutableStateOf(emptyMap<String, String>()) }
    LaunchedEffect(design.id) {
        for (item in palettes) colours = colours + (item to newsletterSchemeWords(session, design.id, item, brand))
    }
    PageButton(label("designs.all"), onClick = back)
    NessieSection(title = design.text("name")) {
        PageNote(design.text("summary"))
        NewsletterPicturesChoice(session, brand, industries, pictures, choose)
        ClientMarketingChoice(label("designs.colours"), palette, palettes.mapIndexed { index, item ->
            val number = newsletterCopy(session, "designs.colourScheme", "number" to index + 1)
            val words = colours[item].orEmpty()
            item to if (words.isEmpty()) number else "$number · $words"
        }) { palette = it }
        ClientMarketingChoice(label("designs.fonts"), font.toString(),
            design.newsletterItems("fonts").mapIndexed { index, value -> index.toString() to value.toString() }) {
            font = it.toInt()
        }
        PageNote(label("designs.useHelp"))
        PageButton(label("designs.use")) { use(look) }
    }
    val drawn = readPage(listOf("design-look", design.id, palette, font, pictures, brand.toString()), 0) {
        look.materialize(session).getJSONObject("document")
    }
    NessieSection(title = label("preview.title"), style = NessieSectionStyle.Plain) {
        val document = drawn.value
        when {
            document != null -> NewsletterWidths(session, asksOnPhone = true) {
                NewsletterCanvas(session, NewsletterEmail(document), it)
            }
            drawn.failed -> NessieErrorState(label("designs.failed"), layout = NessieStateLayout.Inline)
            else -> NessieSpinner(label = session.copy("Loading…"))
        }
    }
}
