package works.nessie.ui

import org.junit.Assert.assertEquals
import org.junit.Test
import works.nessie.ui.NessieTextChangeKind.Added
import works.nessie.ui.NessieTextChangeKind.Formatting
import works.nessie.ui.NessieTextChangeKind.Removed
import works.nessie.ui.NessieTextChangeKind.Same

class TextDiffTest {
    private val signs = mapOf(Same to "", Removed to "−", Added to "+", Formatting to "~")

    private fun lines(vararg changes: Pair<NessieTextChangeKind, String>) =
        textDiffLines(changes.map { (kind, text) -> NessieTextChange(kind, NessieRichRun(text)) })

    private fun shown(vararg changes: Pair<NessieTextChangeKind, String>) = lines(*changes).map { line ->
        line.parts.joinToString("|") { (if (it.isSigned) signs.getValue(it.kind) else "") + it.run.text }
    }

    @Test fun aSignStandsOnceBeforeAPassage() {
        assertEquals(
            listOf("Due |−Monday|+Tuesday| noon"),
            shown(Same to "Due ", Removed to "Monday", Added to "Tuesday", Same to " noon"),
        )
        assertEquals(listOf("+one| |two"), shown(Added to "one", Same to " ", Added to "two"))
        assertEquals(listOf("+one| or |+two"), shown(Added to "one", Same to " or ", Added to "two"))
    }

    @Test fun eachLineOfAPassageHasItsSign() {
        assertEquals(listOf("a", "+b", "+c", "d"), shown(Same to "a\n", Added to "b\nc\n", Same to "d"))
    }

    @Test fun aChangedLineBreakIsShownWhereNoWordShowsIt() {
        assertEquals(listOf("a|+↵", "b"), shown(Same to "a", Added to "\n", Same to "b"))
        assertEquals(listOf("−a", "−↵", "b"), shown(Removed to "a\n\n", Same to "b"))
        assertEquals(listOf("a", "", "b"), shown(Same to "a\n\nb"))
    }

    @Test fun aScreenReaderHearsWhatHappenedToEachPassage() {
        val names = NessieTextDiffNames("Removed", "Added", "Formatting")
        val heard = lines(
            Same to "Due ", Removed to "Monday", Added to "Tuesday", Same to " ", Added to "noon", Added to "\n",
        ).map { it.spoken(names) }
        assertEquals(listOf("Due, Removed: Monday, Added: Tuesday noon"), heard)
        assertEquals(listOf("Added"), lines(Added to "\n").map { it.spoken(names) })
    }
}
