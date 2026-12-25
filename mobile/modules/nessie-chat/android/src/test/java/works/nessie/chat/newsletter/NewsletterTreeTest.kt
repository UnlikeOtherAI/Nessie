package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import works.nessie.ui.NessieEmailNode
import works.nessie.ui.nessieEmailPage

class NewsletterTreeTest {
    private fun block(type: String, id: String, layout: String = "", vararg lists: Pair<String, List<JSONObject>>) =
        JSONObject().put("type", type).put("props", JSONObject().put("id", id).put("layout", layout).apply {
            for ((name, list) in lists) put(name, JSONArray(list))
        })

    /** An email in one line: "title band(text)". */
    private fun line(content: List<JSONObject>?): String = content?.joinToString(" ") { block ->
        val props = block.obj("props")
        val inside = newsletterChildren(block.text("type"), props).map { line(props.rows(it)) }
        NewsletterTree.id(block) + if (inside.isEmpty()) "" else inside.joinToString("|", "(", ")")
    } ?: "refused"

    private val card = block("Card", "card", lists = arrayOf("blocks" to listOf(block("Button", "press"))))
    private val one = block("Text", "one")
    private val pair = block("Columns", "pair", "halves", "left" to listOf(one), "right" to listOf(card))
    private val email = listOf(
        block("Heading", "title"), block("Section", "band", lists = arrayOf("blocks" to listOf(pair))),
        block("Text", "last"),
    )

    @Test fun aBlockIsFoundWhereverItIsHeld() {
        assertEquals("title band(pair(one|card(press))) last", line(email))
        assertEquals(NewsletterPlace("card:blocks", 0), NewsletterTree.locate("press", email))
        assertNull(NewsletterTree.locate("nobody", email))
    }

    @Test fun aPlaceTakesOnlyWhatTheEmailAllowsThere() {
        val kinds = listOf("Text", "Card", "Columns", "Section")
        assertEquals(kinds, NewsletterTree.kinds(kinds, "root", email))
        assertEquals(listOf("Text", "Card", "Columns"), NewsletterTree.kinds(kinds, "band:blocks", email))
        assertEquals(listOf("Text", "Card"), NewsletterTree.kinds(kinds, "pair:left", email))
        assertEquals(listOf("Text"), NewsletterTree.kinds(kinds, "card:blocks", email))
        val added = NewsletterTree.insert(block("Text", "new"), NewsletterPlace("pair:left", 1), email)
        assertEquals("title band(pair(one new|card(press))) last", line(added))
        assertNull(NewsletterTree.insert(block("Card", "new"), NewsletterPlace("card:blocks", 0), email))
        assertNull(NewsletterTree.insert(block("Text", "new"), NewsletterPlace("gone:blocks", 0), email))
    }

    @Test fun aBlockMovesBetweenPlacesButNeverIntoItself() {
        fun move(id: String, slot: String, index: Int) =
            line(NewsletterTree.move(id, NewsletterPlace(slot, index), email))
        assertEquals("band(pair(one|card(press))) last title", move("title", "root", 3))
        assertEquals("title band(pair(one|card(press last)))", move("last", "card:blocks", 1))
        assertEquals("refused", move("title", "root", 1))
        assertEquals("refused", move("pair", "card:blocks", 0))
        assertEquals("refused", move("band", "band:blocks", 0))
    }

    @Test fun aStepFollowsTheOrderTheEmailIsReadIn() {
        fun step(id: String, by: Int) = line(NewsletterTree.step(id, by, email))
        assertEquals("title last band(pair(one|card(press)))", step("last", -1))
        assertEquals("title band(pair(|one card(press))) last", step("one", 1))
        assertEquals("title band(one pair(|card(press))) last", step("one", -1))
        assertEquals("title band(pair(one|card() press)) last", step("press", 1))
        assertEquals("title band() pair(one|card(press)) last", step("pair", 1))
        assertEquals("refused", step("title", -1))
        assertEquals("refused", step("last", 1))
    }

    @Test fun theBlocksBesideOneOfferTheirPlaces() {
        val above = NewsletterInside("band", "Section", false, null, NewsletterPlace("band:blocks", 1))
        assertEquals(listOf(above), NewsletterTree.inside("last", email))
        val columns = NewsletterTree.inside("text", listOf(block("Text", "text"), block("Columns", "three", "thirds")))
        assertEquals(listOf(1, 2, 3), columns.map { it.column })
        assertEquals(listOf("three:left", "three:middle", "three:right"), columns.map { it.place.slot })
    }

    @Test fun aCopyHoldsBlocksOfItsOwn() {
        assertEquals("title band(pair(one|)) last", line(NewsletterTree.remove("card", email)))
        val (content, id) = requireNotNull(NewsletterTree.duplicate("band", email))
        assertEquals(id, NewsletterTree.id(content[2]))
        assertTrue(id.startsWith("Section-"))
        assertNull(NewsletterTree.locate("press", listOf(content[2])))
        val changed = NewsletterTree.update("one", JSONObject().put("id", "one").put("html", "<p>Hi</p>"), email)
        assertEquals("<p>Hi</p>", NewsletterTree.find("one", changed.orEmpty())?.obj("props")?.text("html"))
        assertEquals("", NewsletterTree.find("one", email)?.obj("props")?.text("html"))
    }

    @Test fun typingWithoutAPauseIsOneStepBack() {
        var history = NewsletterHistory<String>().record("a", "title", 0).record("ab", "title", 500)
        assertEquals(listOf("a"), history.past)
        history = history.record("abc", "title", 3_000).record("abcd", "last", 3_100)
        assertEquals(listOf("a", "abc", "abcd"), history.past)
        history = history.undone("e")
        assertEquals(listOf("e"), history.future)
        assertEquals(listOf("a", "abc", "abcd"), history.redone("abcd").past)
        repeat(100) { history = history.record("$it", null, 0) }
        assertEquals(40, history.past.size)
        assertTrue(history.future.isEmpty())
    }

    @Test fun aPageIsReadAsTheRendererWritesIt() {
        val words = """"align":"left","color":"#111827","edit":null,"face":"heading","letterSpacing":0,
            "lineHeight":1.2,"size":28,"weight":700,"uppercase":false,"paragraphs":[
            {"before":0,"indent":0,"runs":[{"text":"Hello "},{"text":"there","weight":400,"color":"#ff0000"}]}]"""
        val frame = """{"background":{"source":"stock:food/hero-1","veil":"#000000","veilOpacity":0.4},"border":null,
            "fill":"#e4e9f0","minHeight":0,"padding":[24,32,24,16],"radius":0,"valign":"middle","nodes":[
            {"kind":"slot","id":"band:blocks","refuses":["Section"],"blocks":[
            {"id":"title","type":"Heading","wide":false,"nodes":[{"kind":"text",$words}]}]}]}"""
        val page = nessieEmailPage(JSONObject("""{"background":"#f3f4f6","cardColor":"#ffffff","cardPadding":32,
            "cardPaddingPhone":16,"cardRadius":8,"footerPaddingX":16,"gap":16,"marginX":12,"marginY":24,
            "bodyFont":{"family":"Inter","category":"sans-serif"},"headingFont":{"family":"Lora","category":"serif"},
            "phoneWidth":360,"width":600,"footer":{"kind":"text",$words},"blocks":[
            {"id":"band","type":"Section","wide":true,"nodes":[
            {"kind":"box","align":"left","hug":false,"width":null,"frame":$frame}]}]}"""))
        assertEquals(listOf("stock:food/hero-1"), page.sources)
        val band = page.blocks.single()
        assertTrue(band.isWide)
        val box = band.nodes.single() as NessieEmailNode.Box
        assertEquals(16f, box.frame.padding.left, 0f)
        assertNull(box.width)
        val slot = box.frame.nodes.single() as NessieEmailNode.Slot
        assertEquals(listOf("Section"), slot.refuses)
        val title = slot.blocks.single()
        assertFalse(title.isWide)
        assertEquals("Hello there", (title.nodes.single() as NessieEmailNode.Text).paragraphs.single().words)
    }
}
