package works.nessie.ui

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** Reads a page written as JSON with the names of the model. Throws `JSONException` for anything else. */
fun nessieEmailPage(json: JSONObject): NessieEmailPage = NessieEmailPage(
    background = json.getString("background"),
    blocks = json.list("blocks", ::block),
    bodyFont = font(json.getJSONObject("bodyFont")),
    cardColor = json.getString("cardColor"),
    cardPadding = json.number("cardPadding"),
    cardPaddingPhone = json.number("cardPaddingPhone"),
    cardRadius = json.number("cardRadius"),
    footer = text(json.getJSONObject("footer")),
    footerPaddingX = json.number("footerPaddingX"),
    gap = json.number("gap"),
    headingFont = font(json.getJSONObject("headingFont")),
    marginX = json.number("marginX"),
    marginY = json.number("marginY"),
    phoneWidth = json.number("phoneWidth"),
    width = json.number("width"),
)

private fun JSONObject.numberOrNull(name: String): Float? = (opt(name) as? Number)?.toFloat()

private fun JSONObject.number(name: String): Float = numberOrNull(name) ?: throw JSONException("No number $name")

private fun JSONObject.words(name: String): String? = opt(name) as? String

private fun <T> JSONObject.list(name: String, read: (JSONObject) -> T): List<T> {
    val values = getJSONArray(name)
    return List(values.length()) { read(values.getJSONObject(it)) }
}

/** The value of an enum by the name the JSON gives it, which is its own in lower case. */
private inline fun <reified T : Enum<T>> JSONObject.choice(name: String): T? {
    val word = words(name) ?: return null
    return enumValues<T>().firstOrNull { it.name.equals(word, ignoreCase = true) }
        ?: throw JSONException("Unknown $name $word")
}

private inline fun <reified T : Enum<T>> JSONObject.chosen(name: String): T =
    choice<T>(name) ?: throw JSONException("No $name")

private fun font(json: JSONObject) = NessieEmailFont(json.getString("family"), json.getString("category"))

private fun block(json: JSONObject) = NessieEmailBlock(
    id = json.getString("id"),
    type = json.getString("type"),
    isWide = json.optBoolean("wide"),
    nodes = json.list("nodes", ::node),
)

private fun node(json: JSONObject): NessieEmailNode = when (val kind = json.getString("kind")) {
    "text" -> text(json)
    "picture" -> picture(json)
    "button" -> button(json)
    "rule" -> NessieEmailNode.Rule(
        align = json.chosen("align"), color = json.getString("color"), length = json.numberOrNull("length"),
        share = json.number("share"), thickness = json.number("thickness"),
    )
    "space" -> NessieEmailNode.Space(json.number("height"))
    "box" -> NessieEmailNode.Box(
        align = json.chosen("align"), frame = frame(json.getJSONObject("frame")), hug = json.optBoolean("hug"),
        width = json.numberOrNull("width"),
    )
    "row" -> NessieEmailNode.Row(
        align = json.chosen("align"), cells = json.list("cells", ::cell), flip = json.optBoolean("flip"),
        gapShare = json.number("gapShare"), hug = json.optBoolean("hug"), phone = json.chosen("phone"),
        stackGap = json.number("stackGap"),
    )
    "slot" -> {
        val refused = json.getJSONArray("refuses")
        NessieEmailNode.Slot(
            blocks = json.list("blocks", ::block), id = json.getString("id"),
            refuses = List(refused.length(), refused::getString),
        )
    }
    else -> throw JSONException("Unknown node $kind")
}

private fun edit(json: JSONObject): NessieEmailEdit? = json.optJSONObject("edit")?.let {
    NessieEmailEdit(it.getString("field"), it.number("limit").toInt(), it.optBoolean("rich"))
}

private fun text(json: JSONObject) = NessieEmailNode.Text(
    align = json.chosen("align"),
    color = json.getString("color"),
    edit = edit(json),
    face = json.chosen("face"),
    letterSpacing = json.number("letterSpacing"),
    lineHeight = json.number("lineHeight"),
    paragraphs = json.list("paragraphs", ::paragraph),
    phoneSize = json.numberOrNull("phoneSize"),
    size = json.number("size"),
    uppercase = json.optBoolean("uppercase"),
    weight = json.number("weight").toInt(),
)

private fun paragraph(json: JSONObject) = NessieEmailParagraph(
    runs = json.list("runs", ::styled),
    align = json.choice<NessieEmailAlign>("align"),
    before = json.number("before"),
    indent = json.number("indent"),
    marker = json.words("marker"),
    quote = json.optBoolean("quote"),
)

private fun styled(json: JSONObject) = NessieEmailRun(
    text = json.getString("text"),
    color = json.words("color"),
    face = json.choice<NessieEmailFace>("face"),
    italic = json.optBoolean("italic"),
    size = json.numberOrNull("size"),
    strike = json.optBoolean("strike"),
    underline = json.optBoolean("underline"),
    weight = json.numberOrNull("weight")?.toInt(),
)

private fun picture(json: JSONObject) = NessieEmailNode.Picture(
    align = json.chosen("align"),
    alt = json.getString("alt"),
    height = json.numberOrNull("height"),
    maxWidth = json.numberOrNull("maxWidth"),
    radius = json.number("radius"),
    ratio = json.numberOrNull("ratio"),
    share = json.number("share"),
    source = json.words("source"),
    square = json.numberOrNull("square"),
)

private fun button(json: JSONObject) = NessieEmailNode.Button(
    align = json.chosen("align"),
    background = json.words("background"),
    border = json.words("border"),
    color = json.getString("color"),
    edit = edit(json),
    full = json.optBoolean("full"),
    label = json.getString("label"),
    paddingX = json.number("paddingX"),
    paddingY = json.number("paddingY"),
    radius = json.number("radius"),
    size = json.number("size"),
)

private fun cell(json: JSONObject) =
    NessieEmailCell(frame(json.getJSONObject("frame")), json.number("size"), json.chosen("width"))

private fun frame(json: JSONObject) = NessieEmailFrame(
    background = json.optJSONObject("background")?.let {
        NessieEmailBackground(it.words("source"), it.getString("veil"), it.number("veilOpacity"))
    },
    border = json.optJSONObject("border")?.let {
        NessieEmailBorder(it.getString("color"), it.optBoolean("dashed"), it.number("width"))
    },
    fill = json.words("fill"),
    minHeight = json.number("minHeight"),
    nodes = json.list("nodes", ::node),
    padding = edges(json.getJSONArray("padding")),
    phonePadding = json.optJSONArray("phonePadding")?.let(::edges),
    radius = json.number("radius"),
    valign = json.chosen("valign"),
)

private fun edges(json: JSONArray): NessieEmailEdges {
    val side = { at: Int -> (json.get(at) as? Number)?.toFloat() ?: throw JSONException("No number at $at") }
    return NessieEmailEdges(side(0), side(1), side(2), side(3))
}
