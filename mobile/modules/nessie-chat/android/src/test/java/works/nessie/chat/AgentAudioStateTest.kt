package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class AgentAudioStateTest {
    @Test fun completingOrInterruptingAnAnswerClearsTheTickerAndSpeakingIndicatorOnly() {
        val state = AgentAudioState(live = true, muted = true, caption = "Almost done", speaking = true, startedAt = 42)
        val finished = state.finishTurn()
        assertEquals(AgentAudioState(live = true, muted = true, startedAt = 42), finished)
        assertEquals(finished, finished.finishTurn())
    }
}
