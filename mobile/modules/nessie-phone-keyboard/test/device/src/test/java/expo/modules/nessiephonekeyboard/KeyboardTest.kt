package expo.modules.nessiephonekeyboard

import org.junit.Assert.*
import org.junit.Test

class KeyboardTest {
    @Test fun allPrintableCharactersAndModifiers() {
        val reports = KeyboardReports.text((' '..'~').joinToString(""))
        assertEquals(95, reports.size)
        assertTrue(reports.all { it.size == 8 && it[2].toInt() in 4..56 && it.drop(3).all { byte -> byte == 0.toByte() } })
        assertArrayEquals(byteArrayOf(2, 0, 4, 0, 0, 0, 0, 0), KeyboardReports.text("A").single())
        assertArrayEquals(byteArrayOf(0, 0, 4, 0, 0, 0, 0, 0), KeyboardReports.text("a").single())
        assertEquals(listOf(30,31,32,33,34,35,36,37,38,39), KeyboardReports.text("!@#$%^&*()").map { it[2].toInt() })
        assertEquals(listOf(45,46,47,48,49,51,52,53,54,55,56), KeyboardReports.text("_+{}|:\"~<>?").map { it[2].toInt() })
        assertTrue(KeyboardReports.text("_+{}|:\"~<>?").all { it[0] == 2.toByte() })
    }
    @Test fun rejectsEntireUnsupportedTranscript() {
        listOf("valid then č", "hi\n", "hi\t", "🙂", "\u0000", "\u007f", "", "a".repeat(2001)).forEach {
            assertThrows(IllegalArgumentException::class.java) { KeyboardReports.text(it) }
        }
        assertEquals(2000, KeyboardReports.text("a".repeat(2000)).size)
        assertEquals(40, KeyboardReports.control("enter").single()[2].toInt())
        assertThrows(IllegalStateException::class.java) { KeyboardReports.control("paste") }
    }
    private class Harness {
        val reports = mutableListOf<ByteArray>()
        val scheduled = ArrayDeque<() -> Unit>()
        var fail = false
        var lost = false
        var outcome: String? = "pending"
        val pump = ReportPump({ if (fail) false else { reports.add(it.copyOf()); true } },
            { _, next -> scheduled.add(next) }, { lost = true })
        fun drain() { while (scheduled.isNotEmpty()) scheduled.removeFirst()() }
    }
    @Test fun sendsReleaseBetweenRepeatedKeysAndAtCompletion() {
        val h = Harness(); h.pump.start(KeyboardReports.text("aaA")) { h.outcome = it }; h.drain()
        assertNull(h.outcome); assertFalse(h.pump.busy)
        assertEquals(7, h.reports.size)
        listOf(0,2,4,6).forEach { assertArrayEquals(ByteArray(8), h.reports[it]) }
        assertEquals(2, h.reports[5][0].toInt())
    }
    @Test fun cancelMidPressInvalidatesQueueAndReleasesModifiers() {
        val h = Harness(); h.pump.start(KeyboardReports.text("AAAA")) { h.outcome = it }
        h.scheduled.removeFirst()(); h.pump.cancel(); val count = h.reports.size; h.drain()
        assertEquals(count, h.reports.size); assertEquals("cancelled", h.outcome)
        assertArrayEquals(ByteArray(8), h.reports.last())
        h.pump.start(KeyboardReports.text("b")) { h.outcome = it }; h.drain(); assertNull(h.outcome)
    }
    @Test fun failedReleaseDisconnectsAndNeverResumesQueue() {
        val h = Harness(); h.pump.start(KeyboardReports.text("AAAA")) { h.outcome = it }
        h.scheduled.removeFirst()(); h.fail = true; h.drain()
        assertTrue(h.lost); assertEquals("transport", h.outcome); assertFalse(h.pump.busy)
    }
    @Test fun overlappingSendsCannotReplaceInFlightInput() {
        val h = Harness(); h.pump.start(KeyboardReports.text("a")) { h.outcome = it }
        assertThrows(IllegalStateException::class.java) { h.pump.start(KeyboardReports.text("b")) { } }
        h.drain(); assertNull(h.outcome)
    }
}
