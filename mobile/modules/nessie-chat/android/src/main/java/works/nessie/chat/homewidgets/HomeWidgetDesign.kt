package works.nessie.chat

import works.nessie.ui.NessieVectorDocument

/** The layouts a design can have, with the room each is made for. The Home Screen gives a little more or less. */
internal enum class HomeWidgetSize(val key: String, val width: Float, val height: Float) {
    Small("small", 158f, 158f),
    Medium("medium", 338f, 158f),
    Large("large", 338f, 354f),
    ExtraLarge("extraLarge", 715f, 354f),
}

/** A colour of a design in each appearance, as ARGB. */
internal data class HomeWidgetColor(val light: Int, val dark: Int) {
    fun argb(isDark: Boolean) = if (isDark) dark else light

    companion object {
        fun read(json: HomeWidgetJson): HomeWidgetColor? {
            val one = channels(json.text)
            val light = one ?: channels(json["light"].text) ?: return null
            return HomeWidgetColor(light, one ?: channels(json["dark"].text) ?: return null)
        }

        /** `#RRGGBB` or `#RRGGBBAA`. */
        private fun channels(hex: String?): Int? {
            if (hex == null || !hex.startsWith("#") || hex.length != 7 && hex.length != 9) return null
            val bits = hex.drop(1).toLongOrNull(16) ?: return null
            val argb = if (hex.length == 7) bits or 0xFF000000L else (bits and 0xFF shl 24) or (bits shr 8)
            return argb.toInt()
        }
    }
}

internal class HomeWidgetBackground(val color: HomeWidgetColor, val gradient: Shade?, val layers: List<Layer>) {
    sealed interface Layer
    class Drawing(val drawing: NessieVectorDocument, val opacity: Float) : Layer
    class Picture(val focusX: Float, val focusY: Float, val opacity: Float) : Layer

    /** 0 goes right, 90 goes down. */
    class Shade(val from: HomeWidgetColor, val to: HomeWidgetColor, val angle: Float) : Layer

    val showsPicture get() = layers.any { it is Picture }

    companion object {
        fun read(json: HomeWidgetJson): HomeWidgetBackground? {
            val color = HomeWidgetColor.read(json["color"]) ?: return null
            val second = json["gradient"]
            val gradient = HomeWidgetColor.read(second["to"])?.let { Shade(color, it, second["angle"].length ?: 90f) }
            return HomeWidgetBackground(color, gradient, json["layers"].items.mapNotNull(::layer))
        }

        private fun layer(json: HomeWidgetJson): Layer? {
            val opacity = json["opacity"].length ?: 1f
            return when (json["type"].text) {
                "drawing" -> homeWidgetDrawing(json["svg"])?.let { Drawing(it, opacity) }
                "picture" -> Picture(json["focus"]["x"].length ?: 0.5f, json["focus"]["y"].length ?: 0.5f, opacity)
                "shade" -> {
                    val from = HomeWidgetColor.read(json["from"]) ?: return null
                    Shade(from, HomeWidgetColor.read(json["to"]) ?: return null, json["angle"].length ?: 90f)
                }
                else -> null
            }
        }
    }
}

private fun homeWidgetDrawing(json: HomeWidgetJson) = json.text?.let { NessieVectorDocument.read(it.toByteArray()) }

/** One part of a layout. The names are the ones of `packages/schemas/src/home-widgets.ts`. */
internal class HomeWidgetNode private constructor(val kind: Kind, json: HomeWidgetJson) {
    enum class Align(val key: String, val share: Float) {
        Start("start", 0f), Center("center", 0.5f), End("end", 1f)
    }
    enum class Weight(val key: String, val value: Int) {
        Regular("regular", 400), Medium("medium", 500), Semibold("semibold", 600), Bold("bold", 700),
        Heavy("heavy", 800)
    }
    enum class Face(val key: String) { Default("default"), Rounded("rounded"), Serif("serif"), Mono("mono") }

    class Stack(
        val children: List<HomeWidgetNode>, val spacing: Float?, val align: Align?, val justify: Align?,
        val paddingX: Float, val paddingY: Float, val fill: HomeWidgetColor?, val radius: Float,
    )

    sealed interface Kind
    class Row(val stack: Stack) : Kind
    class Column(val stack: Stack) : Kind
    class Layer(val stack: Stack) : Kind
    class Words(
        val text: String, val size: Float, val weight: Weight, val face: Face, val color: HomeWidgetColor?,
        val align: Align?, val lines: Int, val caps: Boolean,
    ) : Kind
    class Icon(val name: String, val size: Float, val color: HomeWidgetColor?) : Kind
    class Drawing(val drawing: NessieVectorDocument) : Kind
    class Progress(
        val isRing: Boolean, val value: String, val total: String?, val color: HomeWidgetColor?,
        val track: HomeWidgetColor?, val thickness: Float,
    ) : Kind
    class Chart(val source: String, val column: String, val isBars: Boolean, val color: HomeWidgetColor?) : Kind
    class Rows(
        val source: String, val most: Int, val spacing: Float, val row: HomeWidgetNode, val empty: HomeWidgetNode?,
    ) : Kind
    data object Spacer : Kind
    class Divider(val color: HomeWidgetColor?) : Kind

    val condition = json["when"].text
    val link = json["link"].text
    val width = json["width"].length
    val height = json["height"].length
    val grows = json["grow"].flag ?: false
    val opacity = json["opacity"].length ?: 1f

    companion object {
        private const val DEEPEST = 12

        /** Null for a part this app does not know: the rest of the layout is still drawn. */
        fun read(json: HomeWidgetJson, depth: Int = 0): HomeWidgetNode? =
            if (depth >= DEEPEST) null else kind(json, depth)?.let { HomeWidgetNode(it, json) }

        private fun kind(json: HomeWidgetJson, depth: Int): Kind? {
            val color = HomeWidgetColor.read(json["color"])
            return when (json["type"].text) {
                "row" -> Row(stack(json, depth))
                "column" -> Column(stack(json, depth))
                "layer" -> Layer(stack(json, depth))
                "text" -> words(json, color)
                "icon" -> json["name"].text?.let { Icon(it, json["size"].length ?: 16f, color) }
                "drawing" -> homeWidgetDrawing(json["svg"])?.let(::Drawing)
                "progress" -> Progress(
                    json["shape"].text == "ring", json["value"].text.orEmpty(), json["total"].text, color,
                    HomeWidgetColor.read(json["track"]), json["thickness"].length ?: 6f,
                )
                "chart" -> {
                    val source = json["source"].text ?: return null
                    Chart(source, json["column"].text ?: return null, json["shape"].text == "bars", color)
                }
                "list" -> {
                    val source = json["source"].text ?: return null
                    val row = read(json["row"], depth + 1) ?: return null
                    val most = json["max"].number?.toInt() ?: 12
                    Rows(source, maxOf(1, most), json["spacing"].length ?: 6f, row, read(json["empty"], depth + 1))
                }
                "spacer" -> Spacer
                "divider" -> Divider(color)
                else -> null
            }
        }

        private fun align(json: HomeWidgetJson) = Align.entries.firstOrNull { it.key == json.text }

        private fun stack(json: HomeWidgetJson, depth: Int): Stack {
            val padding = json["padding"]
            return Stack(
                json["children"].items.mapNotNull { read(it, depth + 1) }, json["spacing"].length,
                align(json["align"]), align(json["justify"]),
                padding.length ?: padding["x"].length ?: 0f, padding.length ?: padding["y"].length ?: 0f,
                HomeWidgetColor.read(json["fill"]), json["radius"].length ?: 0f,
            )
        }

        private fun words(json: HomeWidgetJson, color: HomeWidgetColor?) = Words(
            json["text"].text.orEmpty(), json["size"].length ?: 14f,
            Weight.entries.firstOrNull { it.key == json["weight"].text } ?: Weight.Regular,
            Face.entries.firstOrNull { it.key == json["font"].text } ?: Face.Default, color, align(json["align"]),
            maxOf(1, json["lines"].number?.toInt() ?: 2), json["caps"].flag ?: false,
        )
    }
}

/** A widget somebody described: its look, and which values it shows (docs/standards/home-widgets.md). */
internal class HomeWidgetDesign private constructor(
    /** The design as it was written, for the server and for the file it is kept in. */
    val document: String,
    json: HomeWidgetJson,
    val ink: HomeWidgetColor,
    val background: HomeWidgetBackground,
    private val layouts: Map<HomeWidgetSize, HomeWidgetNode>,
) {
    val name = json["name"].text.orEmpty()
    val summary = json["description"].text.orEmpty()
    val link = json["link"].text
    val sample = HomeWidgetContent.read(json["sample"], System.currentTimeMillis())

    /** The reads it asks the server for, as they are written. */
    val sources = json["data"].array
    val readsData = (sources?.length() ?: 0) > 0

    /** False when it looks the same in light and in dark, so one picture of it serves both. */
    val changesInDark = changes(json)

    fun has(size: HomeWidgetSize) = size in layouts

    fun layout(size: HomeWidgetSize): HomeWidgetNode =
        layouts[size] ?: layouts[HomeWidgetSize.Large].takeIf { size == HomeWidgetSize.ExtraLarge }
            ?: layouts.values.first()

    companion object {
        /** Null for a document this app cannot draw anything of. */
        fun read(document: String): HomeWidgetDesign? {
            val json = HomeWidgetJson.read(document) ?: return null
            val ink = HomeWidgetColor.read(json["ink"]) ?: return null
            val background = HomeWidgetBackground.read(json["background"]) ?: return null
            val layouts = HomeWidgetSize.entries.mapNotNull { size ->
                HomeWidgetNode.read(json["layouts"][size.key])?.let { size to it }
            }.toMap()
            return if (layouts.isEmpty()) null else HomeWidgetDesign(document, json, ink, background, layouts)
        }

        private fun changes(json: HomeWidgetJson): Boolean {
            val color = HomeWidgetColor.read(json)
            if (color != null) return color.light != color.dark
            return json.fields.values.any(::changes) || json.items.any(::changes)
        }
    }
}
