package works.nessie.ui

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** Reads a page from the JSON that `src/containers/drawnPage.ts` describes. */
internal object DrawnReader {
    fun read(json: String): DrawnPage? = try {
        read(JSONObject(json))
    } catch (_: JSONException) {
        null
    }

    fun read(page: JSONObject): DrawnPage? = try {
        DrawnPage(
            box(page.getJSONObject("root")), page.number("width"), page.number("window"), page.words("fill"),
            page.each("layers") { layer ->
                DrawnLayer(
                    box(layer.getJSONObject("box")), layer.words("beside"),
                    layer.one<DrawnSide>("side") ?: DrawnSide.Bottom,
                )
            },
        )
    } catch (_: JSONException) {
        null
    }

    private fun box(json: JSONObject): DrawnBox = DrawnBox(
        id = json.words("id"),
        layout = json.one<DrawnFlow>("layout"),
        children = json.each("children") { box(it) },
        runs = if (json.has("runs")) json.each("runs") { run(it) } else null,
        line = json.number("line"),
        words = json.one<DrawnWords>("words") ?: DrawnWords.Start,
        single = json.optBoolean("single"),
        cut = json.optBoolean("cut"),
        picture = json.optJSONObject("picture")?.let {
            DrawnPicture(
                it.getString("key"), it.one<DrawnFit>("fit") ?: DrawnFit.Fill, it.number("width"),
                it.number("height"),
            )
        },
        drawing = json.optJSONObject("drawing")?.let { DrawnVector(it.getString("svg"), it.optBoolean("stretch")) },
        width = json.length("width"),
        height = json.length("height"),
        minWidth = json.length("minWidth"),
        minHeight = json.length("minHeight"),
        maxWidth = json.length("maxWidth"),
        maxHeight = json.length("maxHeight"),
        fit = json.optBoolean("fit"),
        inner = json.optBoolean("inner"),
        ratio = json.number("ratio"),
        margin = json.lengths("margin"),
        padding = json.lengths("padding"),
        edges = json.optJSONArray("edges")?.items { list, index -> list.optJSONObject(index)?.let { edge(it) } },
        corners = json.lengths("corners"),
        fill = json.words("fill"),
        blends = json.each("blends") { blend ->
            DrawnBlend(
                blend.float("angle"),
                blend.each("stops") { DrawnBlend.Stop(it.getString("color"), it.float("offset")) },
            )
        },
        shadows = json.each("shadows") {
            DrawnShadow(it.float("x"), it.float("y"), it.float("blur"), it.float("spread"), it.getString("color"))
        },
        outline = json.optJSONObject("outline")?.let { edge(it) },
        opacity = json.number("opacity") ?: 1f,
        clips = json.optBoolean("clips"),
        gaps = json.numbers("gaps").orEmpty(),
        justify = json.one<DrawnJustify>("justify") ?: DrawnJustify.Start,
        align = json.one<DrawnAlign>("align"),
        wrap = json.optBoolean("wrap"),
        reversed = json.optBoolean("reversed"),
        tracks = json.each("tracks") { DrawnTrack(it.length("size"), it.number("share"), it.length("least")) },
        columns = json.optJSONObject("columns")?.let { columns ->
            columns.length("least")?.let { DrawnColumns(it, columns.optBoolean("keep")) }
        },
        rowHeights = json.numbers("rowHeights"),
        table = json.optBoolean("table"),
        grow = json.number("grow") ?: 0f,
        shrink = json.number("shrink") ?: 1f,
        basis = json.length("basis"),
        stand = json.one<DrawnAlign>("stand"),
        column = json.whole("column"),
        span = json.whole("span") ?: 1,
        row = json.whole("row"),
        rows = json.whole("rows") ?: 1,
        breaks = json.optBoolean("breaks"),
        place = json.lengths("place"),
        holds = json.optBoolean("holds"),
        depth = json.whole("depth") ?: 0,
        shift = json.lengths("shift"),
        turn = json.number("turn"),
        action = json.words("action"),
        role = json.one<DrawnRole>("role"),
        level = json.whole("level"),
        label = json.words("label"),
        silent = json.optBoolean("silent"),
    )

    private fun run(json: JSONObject) = DrawnRun(
        json.getString("text"), json.float("size"), json.getString("color"), json.number("weight"),
        json.one<DrawnFamily>("family"), json.optBoolean("italic"), json.optBoolean("underline"),
        json.optBoolean("strike"), json.words("fill"), json.number("spacing"), json.number("rise"),
        json.words("action"),
    )

    private fun edge(json: JSONObject) = DrawnEdge(
        json.float("width"), json.getString("color"), json.optBoolean("dashed"), json.number("offset") ?: 0f,
    )

    private fun length(value: Any?): DrawnLength? = when (value) {
        is Number -> DrawnLength.Fixed(value.toFloat())
        is JSONObject -> when {
            value.has("part") -> DrawnLength.Part(value.float("part"), value.number("plus") ?: 0f)
            value.has("least") -> DrawnLength.Least(value.lengths("least").orEmpty().filterNotNull())
            else -> DrawnLength.Most(value.lengths("most").orEmpty().filterNotNull())
        }
        else -> null
    }

    private fun JSONObject.length(key: String): DrawnLength? = length(opt(key))

    private fun JSONObject.lengths(key: String): List<DrawnLength?>? =
        optJSONArray(key)?.items { list, index -> length(list.opt(index)) }

    private fun JSONObject.words(key: String): String? = opt(key) as? String

    private fun JSONObject.float(key: String): Float = getDouble(key).toFloat()

    private fun JSONObject.number(key: String): Float? = (opt(key) as? Number)?.toFloat()

    private fun JSONObject.whole(key: String): Int? = (opt(key) as? Number)?.toInt()

    private fun JSONObject.numbers(key: String): List<Float>? =
        optJSONArray(key)?.items { list, index -> list.getDouble(index).toFloat() }

    private fun <T> JSONObject.each(key: String, read: (JSONObject) -> T): List<T> =
        optJSONArray(key)?.items { list, index -> read(list.getJSONObject(index)) }.orEmpty()

    private fun <T> JSONArray.items(read: (JSONArray, Int) -> T): List<T> = List(length()) { read(this, it) }

    /** The value whose name the JSON writes in small letters. */
    private inline fun <reified T : Enum<T>> JSONObject.one(key: String): T? {
        val name = words(key) ?: return null
        return enumValues<T>().firstOrNull { it.name.equals(name, ignoreCase = true) }
            ?: throw JSONException("$key: $name")
    }
}
