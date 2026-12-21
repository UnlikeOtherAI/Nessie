package works.nessie.chat

import org.junit.Assert.*
import org.junit.Test

class EmojiEntryTest {
    private val hand = EmojiEntry("✋", "hand", "high five raised hand", listOf("✋🏻", "✋🏼", "✋🏽", "✋🏾", "✋🏿"))

    @Test fun searchAndToneChooseTheSameGlyphForDraftsAndReactions() {
        assertTrue(hand.matches("High Five"))
        assertEquals("✋", hand.display(0, ""))
        assertEquals("✋🏽", hand.display(3, "hand"))
        assertTrue(hand.matches("✋🏿"))
        assertEquals("✋🏿", hand.display(1, "✋🏿"))
        assertFalse(hand.matches("✋🏼✋🏾"))
    }

    @Test fun emojiWithoutVariantsKeepTheirBaseGlyph() {
        val entry = EmojiEntry("🎉", "party popper", "celebration", emptyList())
        assertTrue(entry.matches("PARTY"))
        assertEquals("🎉", entry.display(5, "party"))
    }
}
