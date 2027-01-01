package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HomeWidgetDesignTest {
    private fun design(layouts: String, background: String = """{"color":"#102030"}""") =
        HomeWidgetDesign.read(
            """{"name":"Tickets","description":"Mine","ink":"#FFFFFF","background":$background,"layouts":$layouts}""")

    @Test fun `colours are read with and without transparency`() {
        assertEquals(HomeWidgetColor(0xFF102030.toInt(), 0xFF102030.toInt()), color(""""#102030""""))
        assertEquals(HomeWidgetColor(0x80102030.toInt(), 0x80102030.toInt()), color(""""#10203080""""))
        assertEquals(
            HomeWidgetColor(0xFFFFFFFF.toInt(), 0xFF000000.toInt()), color("""{"light":"#FFFFFF","dark":"#000000"}"""))
        assertNull(color(""""red""""))
        assertNull(color("""{"light":"#FFFFFF"}"""))
    }

    private fun color(json: String) =
        HomeWidgetColor.read(requireNotNull(HomeWidgetJson.read("""{"color":$json}"""))["color"])

    @Test fun `a part this app does not know is left out and the rest stays`() {
        val read = requireNotNull(design(
            """{"small":{"type":"column","children":[{"type":"hologram"},{"type":"text","text":"Hi"},
                {"type":"list","source":"a"}]}}""",
            """{"color":"#102030","layers":[{"type":"fog"},{"type":"shade","from":"#000000","to":"#00000000"}]}"""))
        val column = read.layout(HomeWidgetSize.Small).kind as HomeWidgetNode.Column
        assertEquals("Hi", (column.stack.children.single().kind as HomeWidgetNode.Words).text)
        assertEquals(90f, (read.background.layers.single() as HomeWidgetBackground.Shade).angle)
    }

    @Test fun `what is not written has the value an iPhone gives it`() {
        val read = requireNotNull(design("""{"small":{"type":"text","text":"Hi"}}"""))
        val words = read.layout(HomeWidgetSize.Small).kind as HomeWidgetNode.Words
        assertEquals(14f, words.size)
        assertEquals(2, words.lines)
        assertEquals(HomeWidgetNode.Weight.Regular, words.weight)
        assertEquals(HomeWidgetNode.Face.Default, words.face)
        assertFalse(read.readsData)
    }

    @Test fun `extra large falls back to large`() {
        val read = requireNotNull(design(
            """{"small":{"type":"text","text":"S"},"large":{"type":"text","text":"L"}}"""))
        fun text(size: HomeWidgetSize) = (read.layout(size).kind as HomeWidgetNode.Words).text
        assertEquals("L", text(HomeWidgetSize.ExtraLarge))
        assertFalse(read.has(HomeWidgetSize.ExtraLarge))
        assertEquals("S", text(HomeWidgetSize.Small))
    }

    @Test fun `a document without a look or a layout is no design`() {
        assertNull(HomeWidgetDesign.read("not json"))
        assertNull(HomeWidgetDesign.read("""{"name":"x"}"""))
        assertNull(design("{}"))
        assertNotNull(design("""{"small":{"type":"spacer"}}"""))
    }

    @Test fun `only a design with colours of its own for dark is drawn twice`() {
        val node = { color: String -> """{"small":{"type":"column","children":[{"type":"divider","color":$color}]}}""" }
        assertFalse(requireNotNull(design(node(""""#FFFFFF""""))).changesInDark)
        assertFalse(requireNotNull(design(node("""{"light":"#FFFFFF","dark":"#FFFFFF"}"""))).changesInDark)
        assertTrue(requireNotNull(design(node("""{"light":"#FFFFFF","dark":"#000000"}"""))).changesInDark)
    }

    @Test fun `an icon is found by the first parts of its name`() {
        val cloud = HomeWidgetIcons.glyph("cloud")
        assertEquals(cloud, HomeWidgetIcons.glyph("cloud.fill"))
        assertEquals(HomeWidgetIcons.glyph("cloud.sun"), HomeWidgetIcons.glyph("cloud.sun.bolt.circle.fill"))
        assertEquals(HomeWidgetIcons.glyph("nothing.at.all"), HomeWidgetIcons.glyph(""))
    }

    @Test fun `a kept widget comes back as it was`() {
        val design = requireNotNull(design("""{"small":{"type":"text","text":"Hi"}}"""))
        val record = HomeWidgetRecord("w1", "ada", "team", "Studio", 1_700_000_000_000, design, "p1")
        val read = requireNotNull(HomeWidgetRecord.read(record.document()))
        assertEquals(listOf("w1", "ada", "team", "Studio", "p1"),
            listOf(read.id, read.user, read.team, read.teamName, read.picture))
        assertEquals(1_700_000_000_000, read.updatedAt)
        assertEquals("Tickets", read.design.name)
        assertNull(HomeWidgetRecord.read(record.document().replace("\"ink\"", "\"tint\"")))
    }
}
