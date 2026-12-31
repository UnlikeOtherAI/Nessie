package works.nessie.chat

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.CanvasDrawScope
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.NessieThemes
import java.io.File

/** A widget laid out and ready to draw. [room] is its size in the units of its design. */
internal class HomeWidgetFace(
    val background: HomeWidgetBackground, val scene: HomeWidgetScene, val room: Size, val changesInDark: Boolean,
)

/** Makes a design into what is seen of it, for the app's preview and for the Home Screen. */
internal class HomeWidgetPress(context: Context) {
    private val context = context.applicationContext
    private val type = HomeWidgetType(context)
    private val words = HomeWidgetDeviceWords.of(this.context)
    private val light by lazy { HomeWidgetPainter(isDark = false, type.icons) }
    private val dark by lazy { HomeWidgetPainter(isDark = true, type.icons) }

    fun face(
        design: HomeWidgetDesign, content: HomeWidgetContent, clock: HomeWidgetClock, size: HomeWidgetSize,
        room: Size = Size(size.width, size.height), leads: (String) -> Boolean = { true },
    ): HomeWidgetFace {
        val values = HomeWidgetValues(content, clock, words)
        val scene = HomeWidgetLayout(design.ink, type, leads)
            .scene(design.layout(size), values, room.width, room.height)
        return HomeWidgetFace(design.background, scene, room, design.changesInDark)
    }

    /** A widget with nothing to show yet: its name in its own look, and why. */
    fun waiting(design: HomeWidgetDesign, why: String, room: Size): HomeWidgetFace {
        val scene = scene(design.ink, column("end", line(design.name, 17, "semibold"), line(why, 13, "regular")), room)
        return HomeWidgetFace(design.background, scene, room, design.changesInDark)
    }

    /** A widget nobody has chosen a design for. */
    fun invitation(room: Size): HomeWidgetFace {
        val icon = JSONObject().put("type", "icon").put("name", "square.grid.2x2").put("size", 22)
            .put("color", color { it.accent })
        val title = line(context.getString(R.string.home_widget_empty_title), 16, "semibold").put("lines", 3)
        val detail = line(context.getString(R.string.home_widget_empty_detail), 13, "regular").put("lines", 3)
        val isWide = room.width >= HomeWidgetSize.Medium.width * 0.75f
        val parts = listOfNotNull(icon, JSONObject().put("type", "spacer"), title, detail.takeIf { isWide })
        val ink = requireNotNull(HomeWidgetColor.read(HomeWidgetJson(color { it.ink })))
        val ground = requireNotNull(HomeWidgetColor.read(HomeWidgetJson(color { it.surface })))
        val scene = scene(ink, column("start", *parts.toTypedArray()), room)
        return HomeWidgetFace(HomeWidgetBackground(ground, null, emptyList()), scene, room, true)
    }

    /** The mark of values that are old, in the lower corner. */
    fun outdated(face: HomeWidgetFace, ink: HomeWidgetColor, why: String): HomeWidgetFace {
        val place = HomeWidgetRect(face.room.width - 24, face.room.height - 24, 16f, 16f)
        val mark = HomeWidgetMark.Icon(place, HomeWidgetIcons.glyph("arrow.clockwise"), HomeWidgetInk(ink))
        val scene = HomeWidgetScene(face.scene.marks + mark, face.scene.areas, "${face.scene.words}, $why")
        return HomeWidgetFace(face.background, scene, face.room, face.changesInDark)
    }

    fun draw(scope: DrawScope, face: HomeWidgetFace, isDark: Boolean, picture: ImageBitmap?) = with(scope) {
        val painter = if (isDark) dark else light
        drawHomeWidget(painter, face.background, face.scene.marks, face.room, picture)
    }

    /** [corner] in pixels is for a Home Screen that does not round its widgets itself. */
    fun bitmap(
        face: HomeWidgetFace, width: Int, height: Int, isDark: Boolean, picture: ImageBitmap?, corner: Float,
    ): Bitmap {
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        val size = Size(width.toFloat(), height.toFloat())
        val paper = Canvas(bitmap.asImageBitmap())
        CanvasDrawScope().draw(Density(1f), LayoutDirection.Ltr, paper, size) {
            if (corner <= 0) return@draw draw(this, face, isDark, picture)
            val shape = Path().also { it.addRoundRect(RoundRect(Rect(Offset.Zero, size), CornerRadius(corner))) }
            clipPath(shape) { draw(this, face, isDark, picture) }
        }
        return bitmap
    }

    private fun scene(ink: HomeWidgetColor, node: JSONObject, room: Size): HomeWidgetScene {
        val values = HomeWidgetValues(HomeWidgetContent(0, emptyMap()), HomeWidgetClock(0), words)
        val layout = requireNotNull(HomeWidgetNode.read(HomeWidgetJson(node)))
        return HomeWidgetLayout(ink, type).scene(layout, values, room.width, room.height)
    }

    private fun column(justify: String, vararg parts: JSONObject) = JSONObject().put("type", "column")
        .put("padding", 16).put("grow", true).put("justify", justify)
        .put("children", JSONArray().also { list -> parts.forEach { list.put(it) } })

    private fun line(text: String, size: Int, weight: String) =
        JSONObject().put("type", "text").put("text", text).put("size", size).put("weight", weight)

    private fun color(role: (works.nessie.ui.NessiePalette) -> Color): JSONObject {
        fun hex(color: Color) = "#%06X".format(color.toArgb() and 0xFFFFFF)
        return JSONObject().put("light", hex(role(NessieThemes.light.content)))
            .put("dark", hex(role(NessieThemes.dark.content)))
    }

    companion object {
        /** The painted background, no larger than it is needed. [length] is the longer side of the widget. */
        fun picture(file: File?, length: Int): ImageBitmap? = if (file == null) null else decoded(length) {
            BitmapFactory.decodeFile(file.path, it)
        }

        fun picture(jpeg: ByteArray, length: Int): ImageBitmap? = decoded(length) {
            BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size, it)
        }

        private fun decoded(length: Int, decode: (BitmapFactory.Options) -> Bitmap?): ImageBitmap? {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            decode(bounds)
            var sample = 1
            while (minOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= length) sample *= 2
            return decode(BitmapFactory.Options().apply { inSampleSize = sample })?.asImageBitmap()
        }
    }
}
