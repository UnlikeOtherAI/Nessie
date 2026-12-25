package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class InlinePicturesTest {
    private val id = "0d8a07b6-d079-4e81-8c41-697158131f5d"

    @Test
    fun aPictureStandsBetweenTheWordsAroundIt() {
        assertEquals(
            listOf(InlinePart.Words("Before\n"), InlinePart.Picture(id, "a [plan]"), InlinePart.Words("\nafter")),
            inlineParts("Before\n![a \\[plan\\]](/api/attachments/$id)\nafter"),
        )
        assertEquals(listOf(InlinePart.Picture(id, "")), inlineParts("![](/api/attachments/$id)\n"))
    }

    @Test
    fun onlyAnAttachmentOutsideCodeIsAPicture() {
        for (words in listOf(
            "![remote](https://example.com/a.png)", "[file](/api/attachments/$id)", "\\![no](/api/attachments/$id)",
            "`![code](/api/attachments/$id)`", "```\n![code](/api/attachments/$id)\n```",
            "~~~md\n![unfinished](/api/attachments/$id)", "![other](/api/attachments/$id/thumbnail)",
        )) assertEquals(listOf(InlinePart.Words(words)), inlineParts(words))
    }

    @Test
    fun aPictureAfterACodeBlockIsDrawn() {
        val code = "```\ncode\n```\n"
        assertEquals(listOf(InlinePart.Words(code), InlinePart.Picture(id, "x")),
            inlineParts("$code![x](/api/attachments/$id)"))
    }
}
