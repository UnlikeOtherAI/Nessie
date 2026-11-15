package expo.modules.nessiephonekeyboard

import org.junit.Assert.*
import org.junit.Test

class PairingTransitionTest {
    @Test fun retainsOnlyTheSystemTransition() {
        val state = PairingTransition()
        assertTrue(state.pause())
        state.begin()
        val deadline = state.generation
        assertFalse(state.pause())
        state.resume()
        assertFalse(state.expire(deadline))
        assertTrue(state.pause())
    }
    @Test fun expiresAnAbandonedPromptAndIgnoresOldResults() {
        val state = PairingTransition()
        state.begin()
        val old = state.generation
        assertTrue(state.expire(old))
        assertTrue(state.pause())
        state.begin()
        assertFalse(state.expire(old))
        assertFalse(state.pause())
        assertTrue(state.expire(state.generation))
    }
}
