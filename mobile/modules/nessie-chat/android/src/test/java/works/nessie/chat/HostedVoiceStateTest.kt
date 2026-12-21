package works.nessie.chat

import org.junit.Assert.*
import org.junit.Test

class HostedVoiceStateTest {
    @Test fun completingOrInterruptingAnAnswerClearsTheTickerAndSpeakingIndicatorOnly() {
        val state = AgentAudioState(live = true, muted = true, caption = "Almost done", speaking = true, startedAt = 42)
        val finished = state.finishTurn()
        assertEquals(AgentAudioState(live = true, muted = true, startedAt = 42), finished)
        assertEquals(finished, finished.finishTurn())
    }

    @Test fun aReconnectedObserverAcknowledgesOnlyTheMatchingFault() {
        val faults = VoiceCallFaults()
        faults.record("audio")
        faults.record("connection")
        val first = faults.snapshot()
        assertEquals(listOf("audio", "connection"), first.map { it["code"] })
        assertTrue(first.all { it.keys == setOf("id", "code") })
        assertEquals(first, faults.snapshot())
        faults.acknowledge(first.first().getValue("id"))
        assertEquals(first.drop(1), faults.snapshot())
        faults.acknowledge(first.first().getValue("id"))
        assertEquals(first.drop(1), faults.snapshot())
        repeat(40) { faults.record("controller") }
        assertEquals(32, faults.snapshot().size)
        assertTrue(faults.snapshot().all { it["code"] == "controller" })
    }
}
