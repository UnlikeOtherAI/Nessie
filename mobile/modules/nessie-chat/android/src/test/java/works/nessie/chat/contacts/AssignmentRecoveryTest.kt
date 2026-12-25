package works.nessie.chat

import org.junit.Assert.*
import org.junit.Test

class AssignmentRecoveryTest {
    @Test fun retryIsBoundToOriginalContactIdentityAndProvider() {
        val state = AssignmentRecovery()
        val target = AssignmentTarget("location", "deepcrm", "location-id", "pond")
        state.created("client", "email", target, 12, null)
        val request = requireNotNull(state.forAddress("client", "email", "deepcrm"))
        assertNull(state.forAddress("client", "phone", "deepcrm"))
        assertNull(state.forAddress("other", "email", "deepcrm"))
        assertNull(state.forAddress("client", "email", "hubspot"))
        state.resolved("stale")
        assertEquals(request, state.pending)
        state.resolved(request.requestId)
        assertNull(state.pending)
    }
}
