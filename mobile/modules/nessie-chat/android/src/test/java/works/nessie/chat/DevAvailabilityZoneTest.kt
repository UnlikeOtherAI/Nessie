package works.nessie.chat

import java.util.TimeZone
import org.junit.Assert.*
import org.junit.Test

class DevAvailabilityZoneTest {
    @Test fun optionsUseValidIdsAndReadableNames() {
        val options = devAvailabilityZoneOptions("America/New_York")
        val ids = options.map { it.value }
        assertEquals(ids.sorted().distinct(), ids)
        assertTrue(TimeZone.getAvailableIDs().toSet().containsAll(ids))
        assertTrue("UTC" in ids)
        assertEquals("America/New York", options.single { it.value == "America/New_York" }.title)
    }

    @Test fun optionsKeepSavedAliasesAndExcludeUnknownIds() {
        assertTrue(devAvailabilityZoneOptions("GMT").any { it.value == "GMT" })
        assertFalse(devAvailabilityZoneOptions("Unknown/Zone").any { it.value == "Unknown/Zone" })
    }
}
