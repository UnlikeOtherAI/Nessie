package works.nessie.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DiagramLayoutTest {
    private fun layout(
        nodes: List<String>, links: List<NessieDiagramLink>,
        direction: NessieDiagramDirection = NessieDiagramDirection.Downward,
        groups: List<NessieDiagramGroup> = emptyList(), within: Map<String, String> = emptyMap(),
    ): DiagramLayout {
        val diagram = NessieDiagram("Test", nodes.map { NessieDiagramNode(it, it, group = within[it]) }, links,
            groups, direction)
        val labels = links.withIndex().filter { it.value.label.isNotEmpty() }.associate { it.index to Size(60f, 20f) }
        return DiagramLayout.of(diagram, DiagramSizes(nodes.associateWith { Size(100f, 40f) }, labels))
    }

    private fun DiagramLayout.node(id: String) = nodes.getValue(id)

    private fun Rect.holds(other: Rect) =
        other.left >= left && other.right <= right && other.top >= top && other.bottom <= bottom

    private fun apart(layout: DiagramLayout) {
        val boxes = layout.nodes.entries.toList()
        boxes.forEachIndexed { index, one ->
            boxes.drop(index + 1).forEach { other ->
                assertFalse("${one.key} over ${other.key}", one.value.overlaps(other.value))
            }
        }
    }

    @Test
    fun arrowsRunInEachDirection() {
        for (direction in NessieDiagramDirection.entries) {
            val placed = layout(listOf("a", "b"), listOf(NessieDiagramLink("a", "b")), direction)
            val from = placed.node("a")
            val into = placed.node("b")
            val points = placed.routes.single().points
            when (direction) {
                NessieDiagramDirection.Downward -> assertTrue(from.bottom < into.top)
                NessieDiagramDirection.Upward -> assertTrue(into.bottom < from.top)
                NessieDiagramDirection.Rightward -> assertTrue(from.right < into.left)
                NessieDiagramDirection.Leftward -> assertTrue(into.right < from.left)
            }
            assertTrue(from.inflate(1f).contains(points.first()))
            assertTrue(into.inflate(1f).contains(points.last()))
            assertEquals(1, points.size % 3)
        }
    }

    @Test
    fun branchesStandBesideEachOtherUnderTheirParent() {
        val placed = layout(listOf("a", "b", "c"), listOf(NessieDiagramLink("a", "b"), NessieDiagramLink("a", "c")))
        apart(placed)
        assertEquals(placed.node("b").center.y, placed.node("c").center.y, 0f)
        assertEquals(placed.node("a").center.x, (placed.node("b").center.x + placed.node("c").center.x) / 2, 0.5f)
    }

    @Test
    fun aCircleIsDrawnBothWaysAndNothingOverlaps() {
        val placed = layout(listOf("a", "b", "c"),
            listOf(NessieDiagramLink("a", "b"), NessieDiagramLink("b", "a", "back"), NessieDiagramLink("c", "c")))
        apart(placed)
        assertEquals(3, placed.routes.size)
        // The arrow back starts at the box it leaves, although the layout walked it the other way.
        val back = placed.routes.first { it.link == 1 }
        assertNotNull(back.label)
        assertEquals(placed.node("b").top, back.points.first().y, 0f)
        assertEquals(placed.node("a").bottom, back.points.last().y, 0f)
    }

    @Test
    fun aGroupHoldsItsNodesAndKeepsOthersOut() {
        val placed = layout(
            listOf("a", "b", "c"),
            listOf(NessieDiagramLink("a", "b"), NessieDiagramLink("b", "c"), NessieDiagramLink("c", "team")),
            groups = listOf(NessieDiagramGroup("team", "Team"), NessieDiagramGroup("inner", "", "team")),
            within = mapOf("a" to "team", "b" to "inner"),
        )
        apart(placed)
        val team = placed.rect("team")!!
        val inner = placed.rect("inner")!!
        assertTrue(team.holds(inner))
        assertTrue(team.holds(placed.node("a")))
        assertTrue(inner.holds(placed.node("b")))
        assertFalse(team.overlaps(placed.node("c")))
        assertEquals(listOf("team", "inner"), placed.groups.map { it.first })
        assertEquals(3, placed.routes.size)
    }

    @Test
    fun groupsThatHoldEachOtherAndLinksToNothingAreSurvived() {
        val placed = layout(
            listOf("a"), listOf(NessieDiagramLink("a", "missing"), NessieDiagramLink("one", "a")),
            groups = listOf(NessieDiagramGroup("one", "One", "two"), NessieDiagramGroup("two", "Two", "one")),
            within = mapOf("a" to "one"),
        )
        assertNotNull(placed.nodes["a"])
        assertTrue(placed.routes.isEmpty())
        assertEquals(Size.Zero, layout(emptyList(), emptyList()).size)
    }

    @Test
    fun nodesWithoutArrowsStandInRows() {
        val placed = layout(List(7) { "n$it" }, emptyList())
        apart(placed)
        assertEquals(3, placed.nodes.values.map { it.top }.toSet().size)
    }

    @Test
    fun anOrderWithFewerCrossingsWins() {
        val placed = layout(listOf("a", "b", "c", "d"),
            listOf(NessieDiagramLink("a", "d"), NessieDiagramLink("b", "c")))
        assertEquals(placed.node("a").left < placed.node("b").left, placed.node("d").left < placed.node("c").left)
    }

    @Test
    fun aFittedPictureIsNeverLargerThanLifeOrTallerThanACanvas() {
        assertEquals(64f, fittedHeight(Size(100f, 40f), 400f), 0f)
        assertEquals(74f, fittedHeight(Size(752f, 100f), 400f), 0f)
        assertEquals(NessieSize.workflowHeight.value, fittedHeight(Size(100f, 4000f), 400f), 0f)
    }

    @Test
    fun onlyABoxLargeEnoughToTapOpens() {
        val diagram = NessieDiagram("Test",
            listOf(NessieDiagramNode("a", "A", opens = true), NessieDiagramNode("b", "B")), emptyList())
        val placed = DiagramLayout.of(diagram, DiagramSizes(mapOf("a" to Size(100f, 48f), "b" to Size(100f, 48f))))
        assertEquals("a", placed.opening(diagram, Offset(10f, 10f), 1f))
        assertNull(placed.opening(diagram, Offset(10f, 10f), 0.4f))
        assertNull(placed.opening(diagram, Offset(130f, 10f), null))
    }
}
