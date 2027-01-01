package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale
import kotlin.math.ceil

class HomeWidgetLayoutTest {
    /** Every letter is 10 wide. A line is 20 high, or as high as larger words, which stand on its lowest fifth. */
    private val typesetter = HomeWidgetTypesetter { text, look, width, height ->
        val wanted = text.length * 10f
        val room = maxOf(10f, minOf(wanted, width ?: wanted))
        val line = maxOf(20f, look.size)
        val fits = if (height == null) look.lines else maxOf(1, (height / line).toInt())
        val whole = line * minOf(ceil(wanted / room).toInt(), look.lines, fits)
        HomeWidgetLines(room, whole, baseline = whole - line / 5)
    }

    private fun scene(node: String, width: Float, height: Float, rows: Int = 0): HomeWidgetScene {
        val items = (1..rows).joinToString { """{"title":"Row $it","path":"/tickets/$it"}""" }
        val sources = requireNotNull(HomeWidgetJson.read("""{"day":{"values":{},"rows":[$items]}}"""))
        val values = HomeWidgetValues(
            HomeWidgetContent.read(sources, 0), HomeWidgetClock(0), HomeWidgetWords(Locale.UK))
        val ink = HomeWidgetColor(0, 0)
        val layout = requireNotNull(HomeWidgetNode.read(requireNotNull(HomeWidgetJson.read(node))))
        return HomeWidgetLayout(ink, typesetter) { it.startsWith("/") }.scene(layout, values, width, height)
    }

    private fun List<HomeWidgetMark>.words(): List<HomeWidgetRect> = flatMap {
        when (it) {
            is HomeWidgetMark.Words -> listOf(it.rect)
            is HomeWidgetMark.Group -> it.marks.words()
            else -> emptyList()
        }
    }

    private fun column(children: String, look: String = "") =
        """{"type":"column","padding":10,"spacing":0,"grow":true$look,"children":[$children]}"""

    @Test fun `a list shows only whole rows and the spacer gets what they leave`() {
        val list = """{"type":"list","source":"day","max":10,"spacing":0,"row":
            {"type":"row","link":"{{row.path}}","children":[{"type":"text","text":"{{row.title}}","lines":1}]}}"""
        val scene = scene(column("""{"type":"text","text":"Head"},{"type":"spacer"},$list"""), 158f, 158f, rows = 10)
        assertEquals(listOf(10f, 48f, 68f, 88f, 108f, 128f), scene.marks.words().map { it.top })
        assertEquals(listOf("/tickets/1", "/tickets/2", "/tickets/3", "/tickets/4", "/tickets/5"),
            scene.areas.map { it.target })
        assertEquals("Row 1", scene.areas.first().words)
        assertEquals("Head, Row 1, Row 2, Row 3, Row 4, Row 5", scene.words)
    }

    @Test fun `an empty list says what the design wrote for that`() {
        val list = """{"type":"list","source":"day","row":{"type":"text","text":"x"},
            "empty":{"type":"text","text":"Free"}}"""
        assertEquals("Free", scene(column(list), 158f, 158f).words)
    }

    @Test fun `a spacer in a row pushes the last part to the edge`() {
        val row = """{"type":"row","spacing":0,"children":[{"type":"text","text":"ab"},{"type":"spacer"},
            {"type":"text","text":"cd"}]}"""
        assertEquals(listOf(0f to 20f, 80f to 20f), scene(row, 100f, 50f).marks.words().map { it.left to it.width })
    }

    @Test fun `words in a row that ends below stand on one line`() {
        val row = """{"type":"row","align":"end","children":[{"type":"text","text":"3","size":50},
            {"type":"column","padding":2,"children":[{"type":"text","text":"open"}]}]}"""
        assertEquals(listOf(0f, 24f), scene(row, 200f, 80f).marks.words().map { it.top })
    }

    @Test fun `a growing column shares the row with one of a fixed width`() {
        val row = """{"type":"row","spacing":8,"grow":true,"align":"start","children":[
            {"type":"column","grow":true,"children":[{"type":"text","text":"ab"}]},
            {"type":"column","width":40,"align":"end","children":[{"type":"text","text":"cd"}]}]}"""
        assertEquals(listOf(0f, 80f), scene(row, 100f, 50f).marks.words().map { it.left })
    }

    @Test fun `aligned words stand across the whole column`() {
        val text = """{"type":"text","text":"abcd","align":"center"}"""
        assertEquals(30f, scene(column(text), 100f, 100f).marks.words().single().left)
    }

    @Test fun `a part whose condition does not hold takes no room`() {
        val parts = """{"type":"text","text":"a","when":"day.missing"},{"type":"text","text":"b"}"""
        assertEquals(listOf(10f), scene(column(parts), 100f, 100f).marks.words().map { it.top })
    }

    @Test fun `a link that leads nowhere cannot be tapped`() {
        assertTrue(scene("""{"type":"text","text":"a","link":"javascript:x"}""", 50f, 50f).areas.isEmpty())
    }

    @Test fun `a bar is as long as what is done`() {
        val bar = """{"type":"progress","shape":"bar","value":"1","total":"4","thickness":6}"""
        val grounds = scene(bar, 200f, 50f).marks.filterIsInstance<HomeWidgetMark.Ground>()
        assertEquals(listOf(200f, 50f), grounds.map { it.rect.width })
    }

    @Test fun `the layout that fills a place best is chosen`() {
        fun size(width: Float, height: Float, large: Boolean = false) = HomeWidgetSizes.fit(width, height, large).size
        assertEquals(HomeWidgetSize.Small, size(180f, 190f))
        assertEquals(HomeWidgetSize.Medium, size(380f, 190f))
        assertEquals(HomeWidgetSize.Large, size(380f, 400f))
        assertEquals(HomeWidgetSize.Large, size(380f, 290f))
        assertEquals(HomeWidgetSize.Small, size(110f, 110f))
        // A tablet: more room rather than larger words, and the largest layout where there is one.
        assertEquals(HomeWidgetSize.Large, size(800f, 400f))
        assertEquals(HomeWidgetSize.ExtraLarge, size(800f, 400f, large = true))
    }

    @Test fun `pictures get less sharp only when they take more than Android allows`() {
        assertEquals(1f, HomeWidgetSizes.sharpness(listOf(500f, 500f), 1000f))
        assertEquals(0.57f, HomeWidgetSizes.sharpness(listOf(2000f, 2000f), 1000f), 0.001f)
    }
}
