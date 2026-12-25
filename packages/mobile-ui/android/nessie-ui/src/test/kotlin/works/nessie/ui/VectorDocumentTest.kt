package works.nessie.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VectorDocumentTest {
    private fun read(inside: String, page: String = "viewBox='0 0 100 100'") =
        NessieVectorDocument.read("<svg xmlns='http://www.w3.org/2000/svg' $page>$inside</svg>".toByteArray())

    private fun shapes(items: List<VectorItem>): List<VectorItem.Shape> = items.flatMap {
        when (it) {
            is VectorItem.Shape -> listOf(it)
            is VectorItem.Group -> shapes(it.items)
            else -> emptyList()
        }
    }

    private fun near(wanted: Offset, found: Offset) =
        assertTrue("$found is not $wanted", abs(wanted.x - found.x) < 0.01f && abs(wanted.y - found.y) < 0.01f)

    private fun end(path: VectorPath): Offset = path.ends()!!.second.at

    @Test
    fun pathsReadEveryLetterAndStopAtAMistake() {
        assertTrue(VectorPath.read("M0 0h10v10H0z").isComplete)
        near(Offset(100f, 50f), end(VectorPath.read("M0 50 Q 25 10 50 50 T 100 50")))
        near(Offset(30f, 10f), end(VectorPath.read("m10,10c5,5 10,5 20,0")))
        near(Offset(20f, 0f), end(VectorPath.read("M0 0a10 10 0 0120 0")))
        val broken = VectorPath.read("M0 0L10 10 B 3")
        assertFalse(broken.isComplete)
        near(Offset(10f, 10f), end(broken))
        assertFalse(VectorPath.read("L10 10").isComplete)
    }

    @Test
    fun anArcBulgesTheWayItSweeps() {
        assertEquals(-10f, VectorPath.read("M0 0A10 10 0 0 1 20 0").bounds!!.top, 0.05f)
        assertEquals(10f, VectorPath.read("M0 0A10 10 0 0 0 20 0").bounds!!.bottom, 0.05f)
        // Radii too short to reach grow until they do.
        assertEquals(-30f, VectorPath.read("M20 0A5 5 0 0 1 80 0").bounds!!.top, 0.1f)
    }

    @Test
    fun coloursReadTheirForms() {
        assertEquals(Color(0xffff0000), VectorColors.read("red"))
        assertEquals(Color(0xffff0000), VectorColors.read("#f00"))
        assertEquals(Color(0x80ff0000), VectorColors.read("#ff000080"))
        assertEquals(Color(0xff0000ff), VectorColors.read("hsl(240, 100%, 50%)"))
        assertEquals(0.5f, VectorColors.read("rgb(0 0 0 / 50%)")!!.alpha, 0.01f)
        assertNull(VectorColors.read("nonsense"))
        assertNull(VectorColors.read("#ggg"))
    }

    @Test
    fun transformsApplyFromTheInsideOut() {
        near(Offset(12f, 24f), VectorMatrix.read("translate(10 20) scale(2)").place(Offset(1f, 2f)))
        near(Offset(10f, 0f), VectorMatrix.read("rotate(90 5 5)").place(Offset(0f, 0f)))
        val fitted = VectorMatrix.fit(Rect(0f, 0f, 10f, 10f), Rect(0f, 0f, 100f, 50f), null)
        near(Offset(25f, 0f), fitted.place(Offset.Zero))
    }

    @Test
    fun aPageFillsItsFrameWhereItAsksTo() {
        val asked = read("", "viewBox='0 0 10 10' preserveAspectRatio='xMidYMid slice'")
        val filled = VectorMatrix.fit(Rect(0f, 0f, 10f, 10f), Rect(0f, 0f, 100f, 50f), asked!!.ratio)
        near(Offset(0f, -25f), filled.place(Offset.Zero))
        assertNull(read("")!!.ratio)
    }

    @Test
    fun styleGoesFromAttributeToRuleToInline() {
        val sheet = "<style>.a{fill:#00f} #b{fill:lime} rect{fill:yellow}</style>"
        val fills = shapes(read(sheet + "<g fill='red'><path d='M0 0h1'/><rect width='1' height='1'/>" +
            "<rect class='a' width='1' height='1'/><rect id='b' class='a' width='1' height='1'/>" +
            "<rect id='c' style='fill:white' width='1' height='1'/></g>")!!.items).map { it.fill }
        val wanted = listOf("red", "yellow", "blue", "lime", "white")
        assertEquals(wanted.map { VectorPaint.Plain(VectorColors.read(it)!!) }, fills)
    }

    @Test
    fun referencesAreFollowedOnce() {
        val drawn = read("<defs><g id='x'><rect width='5' height='5'/></g></defs><use href='#x' x='10' y='20'/>")!!
        assertEquals(Rect(10f, 20f, 15f, 25f), VectorItem.bounds(drawn.items))
        assertTrue(drawn.isComplete)
        val endless = read("<g id='x'><rect width='5' height='5'/><use href='#x'/></g>")!!
        assertFalse(endless.isComplete)
        assertEquals(2, shapes(endless.items).size)
    }

    @Test
    fun gradientsTakeWhatTheyReferTo() {
        val drawn = read(
            "<linearGradient id='a'><stop offset='0' stop-color='red'/><stop offset='100%' stop-opacity='.5'/>" +
                "</linearGradient><linearGradient id='b' href='#a' x2='0' y2='1'/>" +
                "<rect width='9' height='9' fill='url(#b)'/>",
        )!!
        val gradient = (shapes(drawn.items).single().fill as VectorPaint.Gradient).gradient
        assertEquals(listOf(0f, 1f), gradient.stops.map { it.offset })
        assertEquals(Offset(0f, 1f), gradient.into)
        assertTrue(gradient.boxed)
    }

    @Test
    fun wordsKeepTheirPlacesAndOneSpaceBetween() {
        val drawn = read("<text x='5' y='9' text-anchor='middle'>\n Hello <tspan font-weight='bold'>big</tspan>" +
            "<tspan x='5' dy='1.2em'>world</tspan></text>")!!
        val runs = (drawn.items.single() as VectorItem.Words).runs
        assertEquals(listOf("Hello ", "big", "world"), runs.map { it.text })
        assertEquals(listOf(5f, null, 5f), runs.map { it.across })
        assertEquals(19.2f, runs[2].shift.y, 0.01f)
        assertEquals(700, runs[1].weight)
    }

    @Test
    fun arrowHeadsPointTheWayTheLineRuns() {
        val drawn = read("<marker id='m' orient='auto'><path d='M0 0h1'/></marker>" +
            "<path d='M0 0V10' stroke='red' marker-end='url(#m)'/>")!!
        val head = drawn.items.last() as VectorItem.Group
        near(Offset(0f, 11f), head.transform.place(Offset(1f, 0f)))
    }

    @Test
    fun whatIsLeftOutIsSaid() {
        assertTrue(read("<rect width='5' height='5'/>")!!.isComplete)
        assertFalse(read("<rect width='5' height='5' filter='url(#f)'/>")!!.isComplete)
        assertFalse(read("<image href='https://example.com/a.png' width='5' height='5'/>")!!.isComplete)
        assertFalse(read("<foreignObject/>")!!.isComplete)
    }

    @Test
    fun aPageHasTheSizeItAsksFor() {
        assertEquals(Size(100f, 100f), read("")!!.size)
        assertEquals(Size(50f, 25f), read("", "viewBox='0 0 200 100' width='50'")!!.size)
        assertEquals(Size(300f, 150f), read("", "")!!.size)
        assertEquals("A plan", read("<title> A plan </title>")!!.title)
    }

    @Test
    fun filesThatCouldHarmOrAreNoDrawingAreRefused() {
        assertNull(NessieVectorDocument.read("<html/>".toByteArray()))
        assertNull(NessieVectorDocument.read(ByteArray(0)))
        assertNull(NessieVectorDocument.read("<!DOCTYPE svg [<!ENTITY a 'b'>]><svg/>".toByteArray()))
        assertNotNull(NessieVectorDocument.read("<svg viewBox='0 0 1 1'><rect width='1'".toByteArray()))
    }
}
