package works.nessie.chat

import android.content.Context
import android.graphics.Typeface
import android.os.Build
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils
import androidx.core.content.res.ResourcesCompat
import works.nessie.chat.HomeWidgetNode.Align
import works.nessie.chat.HomeWidgetNode.Face
import works.nessie.chat.HomeWidgetNode.Weight
import kotlin.math.ceil
import works.nessie.ui.R as NessieR

/** Words set with the fonts of the phone. They ignore the reader's text size, as every measure of a design does. */
internal class HomeWidgetType(context: Context) : HomeWidgetTypesetter {
    private val context = context.applicationContext
    private val faces = HashMap<Pair<Face, Weight>, Typeface>()

    val icons: Typeface by lazy { font(NessieR.font.nessie_material_icons) }

    /** [aside] is the empty space left of the longest line. All of it is [FINE] times larger than it is drawn. */
    class Block(val layout: StaticLayout, val aside: Float)

    override fun set(
        text: String, look: HomeWidgetNode.Words, width: Float?, height: Float?,
    ): HomeWidgetLines {
        val paint = TextPaint(TextPaint.ANTI_ALIAS_FLAG or TextPaint.SUBPIXEL_TEXT_FLAG or TextPaint.LINEAR_TEXT_FLAG)
        paint.typeface = faces.getOrPut(look.face to look.weight) { face(look.face, look.weight) }
        val room = width?.let { it * FINE }
        var scale = 1f
        while (true) {
            paint.textSize = maxOf(1f, look.size * FINE * scale)
            val line = paint.fontMetrics.run { descent - ascent }
            val fitting = if (height == null) look.lines else (height * FINE / line + 0.01f).toInt()
            val most = fitting.coerceIn(1, look.lines)
            val whole = lay(text, paint, look.align, room, null)
            val widest = text.split(' ', '\n').maxOf { paint.measureText(it) }
            if (whole.lineCount <= most && (room == null || widest <= room)) return lines(whole)
            scale -= STEP
            if (scale < LEAST) return lines(lay(text, paint, look.align, room, most))
        }
    }

    private fun lay(text: String, paint: TextPaint, align: Align?, room: Float?, most: Int?): StaticLayout {
        val wanted = Layout.getDesiredWidth(text, paint)
        val width = ceil(if (room == null) wanted else minOf(wanted, room)).toInt().coerceAtLeast(1)
        // A layout is measured again when it is drawn, and must not share the paint of the next try.
        return StaticLayout.Builder.obtain(text, 0, text.length, TextPaint(paint), width)
            .setIncludePad(false)
            .setAlignment(when (align) {
                Align.Center -> Layout.Alignment.ALIGN_CENTER
                Align.End -> Layout.Alignment.ALIGN_OPPOSITE
                else -> Layout.Alignment.ALIGN_NORMAL
            })
            .apply { if (most != null) setMaxLines(most).setEllipsize(TextUtils.TruncateAt.END) }
            .build()
    }

    private fun lines(layout: StaticLayout): HomeWidgetLines {
        val lines = 0 until layout.lineCount
        val left = lines.minOfOrNull { layout.getLineLeft(it) } ?: 0f
        val right = lines.maxOfOrNull { layout.getLineRight(it) } ?: 0f
        val baseline = layout.getLineBaseline(layout.lineCount - 1)
        return HomeWidgetLines(
            maxOf(0f, right - left) / FINE, layout.height / FINE, baseline / FINE, Block(layout, left))
    }

    /** Android has no rounded face of its own; DM Sans is the rounder one the app carries. */
    private fun face(face: Face, weight: Weight): Typeface = when (face) {
        Face.Rounded -> font(when (weight) {
            Weight.Regular -> R.font.dm_sans_regular
            Weight.Medium -> R.font.dm_sans_medium
            else -> R.font.dm_sans_bold
        })
        Face.Default -> weighted(Typeface.SANS_SERIF, weight)
        Face.Serif -> weighted(Typeface.SERIF, weight)
        Face.Mono -> weighted(Typeface.MONOSPACE, weight)
    }

    private fun weighted(family: Typeface, weight: Weight): Typeface = when {
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.P -> Typeface.create(family, weight.value, false)
        weight.value >= Weight.Semibold.value -> Typeface.create(family, Typeface.BOLD)
        weight == Weight.Medium && family == Typeface.SANS_SERIF ->
            Typeface.create("sans-serif-medium", Typeface.NORMAL)
        else -> family
    }

    private fun font(id: Int): Typeface = requireNotNull(ResourcesCompat.getFont(context, id))

    companion object {
        /** Words are set this much larger than drawn, because Android rounds the height of a line to whole pixels. */
        const val FINE = 4f
        private const val STEP = 0.05f

        /** Words shrink this far before they are cut. */
        private const val LEAST = 0.745f
    }
}
