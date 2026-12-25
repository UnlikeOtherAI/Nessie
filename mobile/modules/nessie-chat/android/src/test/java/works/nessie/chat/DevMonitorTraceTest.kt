package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class DevMonitorTraceTest {
    @Test fun aLongSilenceIsAGapOnASixtySecondScale() {
        val trace = devMonitorTrace(listOf(
            DevMonitorSample(0, 10.0, null), DevMonitorSample(30_000, 20.0, 5.0), DevMonitorSample(36_000, 30.0, 6.0),
        ))
        assertEquals(listOf(0L, 15_000L, 30_000L, 36_000L), trace.times)
        assertEquals(listOf(10.0, null, 20.0, 30.0), trace.cpu)
        assertEquals(listOf(null, null, 5.0, 6.0), trace.gpu)
        assertEquals(listOf(0.4, 0.65, 0.9, 1.0), trace.positions.map { Math.round(it * 100) / 100.0 })
    }

    @Test fun olderThanAMinuteSitsAtTheStartAndNothingIsNothing() {
        val trace = devMonitorTrace(listOf(DevMonitorSample(0, 1.0, 1.0), DevMonitorSample(90_000, 2.0, 2.0)))
        assertEquals(0.0, trace.positions.first(), 0.0)
        assertEquals(emptyList<Long>(), devMonitorTrace(emptyList()).times)
    }
}
