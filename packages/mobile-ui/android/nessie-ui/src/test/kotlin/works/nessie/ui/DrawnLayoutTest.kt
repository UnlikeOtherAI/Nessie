package works.nessie.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every letter is 10 wide and every line 20 tall, so the sums can be done by hand. */
private object SquareRuler : DrawnRuler {
    override fun words(box: DrawnBox, width: Float?): DrawnMeasure {
        val text = box.runs.orEmpty().joinToString("") { it.text }
        val whole = text.length * 10f
        if (box.single || width == null || whole <= width) return DrawnMeasure(Size(whole, 20f), 15f)
        var lines = 1
        var used = 0f
        text.split(" ").forEach { word ->
            val own = word.length * 10f
            if (used > 0 && used + 10 + own > width) {
                lines += 1
                used = own
            } else {
                used += if (used > 0) own + 10 else own
            }
        }
        return DrawnMeasure(Size(width, lines * 20f), 15f)
    }

    override fun longestWord(box: DrawnBox): Float =
        box.runs.orEmpty().joinToString("") { it.text }.split(" ").maxOf { it.length } * 10f

    override fun picture(key: String): Size? = if (key == "wide") Size(200f, 100f) else null
}

class DrawnLayoutTest {
    private fun scene(root: DrawnBox, width: Float = 300f) = DrawnScene(DrawnPage(root), width, SquareRuler)

    private fun frames(root: DrawnBox, width: Float = 300f) = scene(root, width).root.children.map { it.frame }

    private fun words(text: String) = DrawnBox(runs = listOf(DrawnRun(text, 16f, "#000000")))

    private fun size(width: Float? = null, height: Float? = null) =
        DrawnBox(width = width?.let { DrawnLength.Fixed(it) }, height = height?.let { DrawnLength.Fixed(it) })

    private fun sides(vararg sides: Float?) = sides.map { side -> side?.let { DrawnLength.Fixed(it) } }

    private fun near(expected: Rect, actual: Rect) {
        listOf(
            expected.left to actual.left, expected.top to actual.top, expected.right to actual.right,
            expected.bottom to actual.bottom,
        ).forEach { (wanted, got) -> assertEquals("$expected $actual", wanted, got, 0.1f) }
    }

    private fun near(expected: List<Float>, actual: List<Float>) {
        assertEquals(expected.size, actual.size)
        expected.zip(actual).forEach { (wanted, got) -> assertEquals("$expected $actual", wanted, got, 0.1f) }
    }

    @Test
    fun blocksStandUnderEachOtherAndTheirMarginsMeet() {
        val frames = frames(DrawnBox(
            layout = DrawnFlow.Block, padding = sides(10f, 10f, 10f, 10f),
            children = listOf(
                words("one").copy(margin = sides(0f, 0f, 12f, 0f)),
                words("two").copy(margin = sides(20f, 0f, 0f, 0f)),
                size(100f, 30f).copy(margin = sides(0f, null, 0f, null)),
            ),
        ))
        near(Rect(10f, 10f, 290f, 30f), frames[0])
        assertEquals(50f, frames[1].top, 0.1f)
        near(Rect(100f, 70f, 200f, 100f), frames[2])
    }

    @Test
    fun aRowSharesOutWhatIsLeft() {
        val zero = DrawnLength.Fixed(0f)
        val frames = frames(DrawnBox(
            layout = DrawnFlow.Row, gaps = listOf(0f, 10f),
            children = listOf(
                size(50f, 40f).copy(shrink = 0f),
                DrawnBox(layout = DrawnFlow.Block, grow = 1f, basis = zero, children = listOf(words("a"))),
                DrawnBox(layout = DrawnFlow.Block, grow = 3f, basis = zero),
            ),
        ))
        near(listOf(50f, 57.5f, 172.5f), frames.map { it.width })
        near(listOf(0f, 60f, 127.5f), frames.map { it.left })
        // The shorter ones are as tall as the tallest.
        near(listOf(40f, 40f, 40f), frames.map { it.height })
    }

    @Test
    fun aRowNeverShrinksWordsBelowTheirLongest() {
        val row = DrawnBox(layout = DrawnFlow.Row, children = listOf(words("aaaaaaaaaa bb"), size(250f, 10f)))
        val frames = frames(row, 200f)
        near(listOf(100f, 100f), frames.map { it.width })
        assertEquals(40f, frames[0].height, 0.1f)
    }

    @Test
    fun aColumnShrinksABoxToWhatIsInIt() {
        val column = DrawnBox(
            layout = DrawnFlow.Column, height = DrawnLength.Fixed(100f),
            children = listOf(size(50f, 200f), words("foot")))
        near(listOf(80f, 20f), frames(column).map { it.height })
    }

    @Test
    fun aRowWrapsJustifiesAndSpringsApart() {
        val row = DrawnBox(layout = DrawnFlow.Row)
        val wrapped = frames(row.copy(
            wrap = true, gaps = listOf(5f, 10f), children = listOf(size(140f, 20f), size(140f, 30f), size(140f, 20f))))
        assertEquals(Offset(0f, 35f), wrapped[2].topLeft)
        val between = frames(row.copy(
            justify = DrawnJustify.Between, align = DrawnAlign.Center,
            children = listOf(size(50f, 20f), size(50f, 40f))))
        assertEquals(Offset(0f, 10f), between[0].topLeft)
        assertEquals(250f, between[1].left, 0.1f)
        val sprung = frames(row.copy(
            children = listOf(size(50f, 20f), size(50f, 20f).copy(margin = sides(0f, 0f, 0f, null)))))
        assertEquals(250f, sprung[1].left, 0.1f)
    }

    @Test
    fun aColumnFillsTheHeightItMustHave() {
        val frames = frames(DrawnBox(
            layout = DrawnFlow.Column, minHeight = DrawnLength.Fixed(200f),
            children = listOf(
                size(height = 20f), DrawnBox(layout = DrawnFlow.Row, grow = 1f, basis = DrawnLength.Part(0f)),
                words("foot"),
            ),
        ))
        near(listOf(20f, 160f, 20f), frames.map { it.height })
        assertEquals(180f, frames[2].top, 0.1f)
    }

    @Test
    fun gridsDivideFitAndSpan() {
        val share = DrawnTrack(share = 1f)
        val spanned = frames(DrawnBox(
            layout = DrawnFlow.Grid, gaps = listOf(10f, 10f),
            tracks = listOf(share, share, DrawnTrack(size = DrawnLength.Fixed(80f))),
            children = listOf(
                size(height = 20f).copy(span = 2), size(height = 30f), size(height = 10f).copy(column = 2)),
        ))
        near(Rect(0f, 0f, 210f, 20f), spanned[0])
        near(Rect(220f, 0f, 300f, 30f), spanned[1])
        assertEquals(Offset(110f, 40f), spanned[2].topLeft)
        val fitted = frames(DrawnBox(
            layout = DrawnFlow.Grid, columns = DrawnColumns(DrawnLength.Fixed(90f)),
            children = List(4) { size(height = 1f) }))
        near(listOf(0f, 100f, 200f, 0f), fitted.map { it.left })
    }

    @Test
    fun aGridSharesOutTheLeastHeightItMustHave() {
        val frames = frames(DrawnBox(
            layout = DrawnFlow.Grid, minHeight = DrawnLength.Fixed(100f), tracks = listOf(DrawnTrack(share = 1f)),
            children = List(2) { size(height = 20f) }))
        near(listOf(0f, 50f), frames.map { it.top })
    }

    @Test
    fun nothingThatCanGiveWayMakesAGridWiderThanItsRoom() {
        fun widths(box: DrawnBox) = frames(DrawnBox(
            layout = DrawnFlow.Grid, tracks = List(2) { DrawnTrack(share = 1f) }, children = listOf(box, words("a"))),
            200f).map { it.width }
        val picture = DrawnBox(picture = DrawnPicture("wide"), maxWidth = DrawnLength.Part(1f))
        val wide = DrawnBox(layout = DrawnFlow.Block, children = listOf(size(300f, 10f)))
        near(listOf(100f, 100f), widths(DrawnBox(layout = DrawnFlow.Block, children = listOf(picture))))
        near(listOf(100f, 100f), widths(wide.copy(clips = true)))
        near(listOf(100f, 100f), widths(wide.copy(minWidth = DrawnLength.Fixed(0f))))
        near(listOf(150f, 50f), widths(DrawnBox(layout = DrawnFlow.Block, children = listOf(size(150f, 10f)))))
    }

    @Test
    fun aTableGivesRoomToTheColumnsThatNeedIt() {
        val table = DrawnBox(
            layout = DrawnFlow.Grid, table = true, tracks = listOf(DrawnTrack(), DrawnTrack()),
            children = listOf(words("ab"), words("aaaa bbbb cccc dddd eeee ffff gggg")))
        val frames = frames(table, 200f)
        near(listOf(20f, 180f), frames.map { it.width })
        assertTrue(frames[1].height > 20f)
    }

    @Test
    fun mixedLinesWrapAndShareABaseline() {
        val line = DrawnBox(
            layout = DrawnFlow.Line,
            children = listOf(words("aaaaa"), size(40f, 30f).copy(stand = DrawnAlign.Center), words("bbbbbb")))
        val frames = frames(line, 100f)
        assertEquals(5f, frames[0].top, 0.1f)
        assertEquals(50f, frames[1].left, 0.1f)
        assertEquals(Offset(0f, 30f), frames[2].topLeft)
    }

    @Test
    fun boxesOutOfTheFlowGoByTheOneThatHoldsThem() {
        val half = DrawnLength.Part(0.5f)
        val holder = DrawnBox(
            layout = DrawnFlow.Block, holds = true, height = DrawnLength.Fixed(100f),
            children = listOf(
                size(10f, 10f).copy(place = sides(null, 5f, 5f, null)),
                DrawnBox(place = sides(0f, 0f, 0f, 0f), depth = -1),
                size(40f, 10f).copy(
                    place = listOf(half, null, null, half),
                    shift = listOf(DrawnLength.Part(-0.5f), DrawnLength.Fixed(0f))),
            ))
        val page = DrawnBox(layout = DrawnFlow.Block, padding = sides(20f, 20f, 20f, 20f), children = listOf(holder))
        val places = scene(page).root.children[0].children
        near(Rect(20f, 20f, 280f, 120f), places[0].frame)
        near(Rect(265f, 105f, 275f, 115f), places[1].frame)
        assertEquals(Offset(130f, 70f), places[2].frame.topLeft)
    }

    @Test
    fun picturesKeepTheirShape() {
        val frames = frames(DrawnBox(layout = DrawnFlow.Block, children = listOf(
            DrawnBox(picture = DrawnPicture("wide"), maxWidth = DrawnLength.Part(1f)),
            DrawnBox(picture = DrawnPicture("none", width = 60f, height = 40f)),
        )), 100f)
        assertEquals(Size(100f, 50f), frames[0].size)
        assertEquals(Size(60f, 40f), frames[1].size)
    }

    @Test
    fun layersOpenBesideTheirBoxAndTakeTheTap() {
        val root = DrawnBox(layout = DrawnFlow.Block, children = listOf(
            size(50f, 20f).copy(id = "menu", action = "open"), size(height = 300f).copy(action = "below")))
        val menu = DrawnLayer(size(80f, 60f).copy(action = "pick"), "menu")
        val scene = DrawnScene(DrawnPage(root, 200f, 200f, layers = listOf(menu)), 300f, SquareRuler)
        near(Rect(8f, 28f, 88f, 88f), scene.layers[0].frame)
        fun tap(x: Float, y: Float) = scene.action(Offset(x, y), 0f) { _, _ -> null }
        assertEquals("pick", tap(20f, 40f))
        assertEquals("open", tap(20f, 10f))
        assertEquals("below", tap(150f, 150f))
    }

    @Test
    fun aBoxCoversWhatLiesUnderIt() {
        val dialog = size(100f, 100f).copy(
            holds = true, layout = DrawnFlow.Block, children = listOf(size(20f, 20f).copy(action = "yes")))
        val whole = sides(0f, 0f, 0f, 0f)
        val sheet = DrawnBox(
            place = whole, layout = DrawnFlow.Column, align = DrawnAlign.Center, justify = DrawnJustify.Center,
            children = listOf(DrawnBox(place = whole, action = "close"), dialog))
        val page = DrawnPage(DrawnBox(layout = DrawnFlow.Block), 200f, 200f, layers = listOf(DrawnLayer(sheet)))
        val scene = DrawnScene(page, 300f, SquareRuler)
        fun tap(x: Float, y: Float) = scene.action(Offset(x, y), 0f) { _, _ -> null }
        assertEquals("close", tap(5f, 5f))
        assertEquals("yes", tap(60f, 60f))
        assertNull(tap(120f, 120f))
    }

    @Test
    fun aNearMissStillCounts() {
        val scene = scene(DrawnBox(
            layout = DrawnFlow.Block, padding = sides(20f, 20f, 20f, 20f),
            children = listOf(size(20f, 20f).copy(action = "small"))))
        assertEquals("small", scene.action(Offset(45f, 30f), 8f) { _, _ -> null })
        assertNull(scene.action(Offset(60f, 30f), 8f) { _, _ -> null })
    }

    @Test
    fun aScreenReaderGetsHeadingsWordsAndButtonsInOrder() {
        val block = DrawnBox(layout = DrawnFlow.Block)
        val spots = DrawnSpot.read(scene(block.copy(children = listOf(
            block.copy(role = DrawnRole.Heading, level = 2, children = listOf(words("Plan"))),
            DrawnBox(layout = DrawnFlow.Row, action = "go", children = listOf(words("Go on"))),
            block.copy(silent = true, children = listOf(words("x"))),
            words("Then this"),
        ))))
        assertEquals(listOf("Plan", "Go on", "Then this"), spots.map { it.label })
        assertEquals(2, spots[0].level)
        assertEquals("go", spots[1].action)
    }

    @Test
    fun cornersThatMeetShrinkTogether() {
        val box = DrawnBox(corners = sides(999f, 999f, 999f, 999f))
        near(listOf(10f, 10f, 10f, 10f), DrawnPainter.corners(box, Rect(0f, 0f, 100f, 20f)))
    }

    @Test
    fun aBlendRunsAlongItsAngle() {
        val (from, into) = DrawnPainter.blendLine(90f, Rect(0f, 0f, 100f, 20f))
        assertEquals(0f, from.x, 0.01f)
        assertEquals(100f, into.x, 0.01f)
        assertEquals(10f, into.y, 0.01f)
    }

    @Test
    fun aPageThatIsReadOpensAtItsTop() {
        val view = WorkflowViewport.top(Size(1280f, 5000f), Offset(320f, 600f))
        assertEquals(0.25f, view.zoom, 0.001f)
        assertEquals(Offset.Zero, view.offset)
    }
}
