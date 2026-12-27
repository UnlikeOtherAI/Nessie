package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class AutoClassifierBandsTest {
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
