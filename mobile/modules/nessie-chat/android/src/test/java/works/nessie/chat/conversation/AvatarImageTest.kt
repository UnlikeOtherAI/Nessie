package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AvatarImageTest {
    @Test fun identityArtworkKeepsItsViewportAndColour() {
        val icon = """<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="24" fill="#036"/></svg>"""
        assertEquals(icon, avatarDrawing(("\uFEFF" + icon).toByteArray()))
    }

    @Test fun onlyBoundedStandalonePicturesReachTheRenderer() {
        for (input in listOf("", "<!DOCTYPE svg><svg/>", "<!ENTITY a 'text'><svg/>",
            "<?xml-stylesheet href='theme.css'?><svg/>", "<g/>".repeat(2049), "x".repeat(262145))) {
            assertNull(avatarDrawing(input.toByteArray()))
        }
    }
}
