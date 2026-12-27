package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class AutoClassifierBandsTest {
    @Test fun newNamesSkipSurvivingPresetsAndNamesTypedByTheAuthor() {
        val kept = listOf(autoObject("label" to "Volba 4"), autoObject("label" to " Volba 3 "))
        assertEquals("Volba 5", AutoClassifier.nextName(kept) { "Volba $it" })
        assertEquals("範囲3", AutoClassifier.nextName(kept) { "範囲$it" })
    }

    @Test fun addRangeKeepsEveryExistingStartAndHasRoomThroughEightRanges() {
        val starts = mutableListOf(0, 50)
        while (starts.size < 8) {
            val (index, from) = AutoClassifier.bandInsertion(starts)
            starts.add(index, from)
        }
        assertEquals(listOf(0, 50, 75, 88, 94, 97, 98, 99), starts)
        assertEquals(1 to 50, AutoClassifier.bandInsertion(listOf(0, 99)))
        assertEquals(1 to 49, AutoClassifier.bandInsertion(listOf(0, 97, 98, 99)))
    }
}
