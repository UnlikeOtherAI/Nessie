package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class DevBridgeReasonTest {
    @Test fun knownCodesHaveTheirOwnWordsAndTheRestShareOne() {
        assertEquals("native.bridge.offline", devBridgeReason("t3_offline"))
        assertEquals("native.bridge.unavailable", devBridgeReason("bridge_unavailable"))
        assertEquals("native.bridge.failed", devBridgeReason("t3_bridge_error"))
        assertEquals("native.bridge.failed", devBridgeReason(""))
    }
}
