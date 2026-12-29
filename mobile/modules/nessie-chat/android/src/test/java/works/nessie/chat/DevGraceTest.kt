package works.nessie.chat

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DevGraceTest {
    @Test fun aShortGapStandsAndALongOneDoesNot() {
        val grace = DevGrace()
        assertTrue(grace.covers(1_000))
        assertTrue(grace.covers(10_999))
        assertFalse(grace.covers(11_000))
        assertFalse(grace.covers(15_000))
        grace.end()
        assertTrue("an answer starts the count again", grace.covers(20_000))
    }
}
