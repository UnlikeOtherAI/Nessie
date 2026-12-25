package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test

/** A message said in passing. mobile/test/docs-native/main.swift holds the same cases. */
class DocsContentLineTest {
    @Test
    fun aMessageIsOneLineCutBetweenWords() {
        fun line(message: String, longest: Int) = DocsContent.read(message).line(longest)
        assertEquals(
            "Done. The heading is bigger: hours below a map",
            line("**Done.** The heading is bigger:\n\n- hours below\n- a [map](https://example.com)", 80),
        )
        assertEquals("one two three", line("one two three", 13))
        assertEquals("one two…", line("one two three", 12))
        assertEquals("Donaudampfschifffahrt", line("Donaudampfschifffahrt", 5))
        assertEquals("", line("  \n ", 10))
    }
}
