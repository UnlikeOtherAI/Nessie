package works.nessie.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class EmailCanvasTest {
    @Test
    fun anEmailIsDrawnSmallerToFitAndNeverLarger() {
        assertEquals(0.5f, emailScale(324f, 648f), 0f)
        assertEquals(1f, emailScale(900f, 648f), 0f)
        assertEquals(1f, emailScale(0f, 648f), 0f)
    }

    @Test
    fun aWideBlockMeetsItsNeighboursAndTheCard() {
        val spaces = emailRowSpaces(listOf(false, false, true, false), 32f, 16f)
        val expected = listOf(
            EmailRowSpace(32f, 0f, 32f), EmailRowSpace(16f, 32f, 32f), EmailRowSpace(0f, 0f, 0f),
            EmailRowSpace(32f, 32f, 32f),
        )
        assertEquals(expected, spaces)
        assertEquals(emptyList<EmailRowSpace>(), emailRowSpaces(emptyList(), 32f, 16f))
    }

    @Test
    fun cellsShareWhatFixedOnesLeave() {
        val fixed = EmailCellSize(NessieEmailCellWidth.Fixed, 72f)
        val fill = EmailCellSize(NessieEmailCellWidth.Fill, 0f)
        val hug = EmailCellSize(NessieEmailCellWidth.Hug, 0f)
        val widths = emailCellWidths(listOf(fixed, fill, hug), listOf(0f, 0f, 60f), 300f, 0f)
        assertEquals(listOf(72f, 168f, 60f), widths)
        val shares = listOf(0.25f, 0.5f).map { EmailCellSize(NessieEmailCellWidth.Share, it) }
        assertEquals(listOf(50f, 100f), emailCellWidths(shares, listOf(0f, 0f), 200f, 20f))
        // Words longer than the room wrap in what is left.
        assertEquals(listOf(72f, 128f), emailCellWidths(listOf(fixed, hug), listOf(0f, 900f), 200f, 0f))
    }

    private val slots = listOf(
        EmailSlotFrame(
            "root", emptyList(), emptyList(), Rect(0f, 0f, 300f, 400f),
            listOf(Rect(0f, 0f, 300f, 100f), Rect(0f, 100f, 300f, 300f)),
        ),
        EmailSlotFrame(
            "band:blocks", listOf("Section"), listOf("band"), Rect(20f, 120f, 280f, 280f),
            listOf(Rect(20f, 120f, 280f, 160f)),
        ),
    )

    @Test
    fun aBlockLandsInTheInnermostPlaceThatTakesIt() {
        val point = Offset(100f, 200f)
        assertEquals(NessieEmailPlace("band:blocks", 1), emailDropPlace(point, "a", "Text", slots))
        assertEquals(NessieEmailPlace("root", 1), emailDropPlace(point, "b", "Section", slots))
        // Never into itself, and never nowhere: outside every place it is the email's own.
        assertEquals(NessieEmailPlace("root", 1), emailDropPlace(point, "band", "Card", slots))
        assertEquals(NessieEmailPlace("root", 2), emailDropPlace(Offset(100f, 900f), "a", "Text", slots))
    }

    @Test
    fun aBlockKnowsWhatItHoldsAndSays() {
        val title = NessieEmailBlock("title", "Heading", nodes = listOf(text("Hello  there")))
        val slot = NessieEmailNode.Slot(listOf(title), "band:blocks", listOf("Section"))
        val band = NessieEmailBlock("band", "Section", true, listOf(slot))
        assertTrue(band.holds("title"))
        assertFalse(band.holds("other"))
        assertFalse(band.holds(null))
        assertEquals("Hello there", title.words)
        assertEquals("", band.words)
        assertFalse(title.isTyped)
    }

    @Test
    fun hearingItsOwnWordsBackLateKeepsWhatWasTypedSince() {
        val typing = EmailTyping("").typed("H").typed("Ho").typed("How")
        assertEquals("How", typing.heard("H").words)
        assertEquals(EmailTyping("How"), typing.heard("H").heard("How"))
        assertEquals(EmailTyping("Undone"), typing.heard("Undone"))
    }

    @Test
    fun aPageNamesEveryPictureItDrawsOnce() {
        val font = NessieEmailFont("Inter", "sans-serif")
        val none = NessieEmailEdges(0f, 0f, 0f, 0f)
        val photo = NessieEmailNode.Picture(NessieEmailAlign.Left, "", null, null, 0f, null, 1f, "dog", null)
        val slot = NessieEmailNode.Slot(
            listOf(NessieEmailBlock("a", "Image", nodes = listOf(photo, photo.copy(source = null)))), "band:blocks",
            emptyList(),
        )
        val frame = NessieEmailFrame(
            NessieEmailBackground("sky", "#000000", 0.4f), null, null, 0f, listOf(slot, photo), none, null, 0f,
            NessieEmailValign.Top,
        )
        val band = NessieEmailBlock(
            "band", "Section", true, listOf(NessieEmailNode.Box(NessieEmailAlign.Left, frame, false, null)),
        )
        val page = NessieEmailPage(
            "#ffffff", listOf(band), font, "#ffffff", 0f, 0f, 0f, text(""), 0f, 0f, font, 0f, 0f, 360f, 600f,
        )
        assertEquals(listOf("sky", "dog"), page.sources)
    }

    private fun text(words: String) = NessieEmailNode.Text(
        NessieEmailAlign.Left, "#111827", null, NessieEmailFace.Heading, 0f, 1.2f,
        listOf(NessieEmailParagraph(listOf(NessieEmailRun(words)))), null, 28f, false, 700,
    )
}
