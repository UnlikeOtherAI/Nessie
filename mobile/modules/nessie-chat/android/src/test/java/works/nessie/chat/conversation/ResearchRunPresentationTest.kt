package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ResearchRunPresentationTest {
    @Test fun recordedRefusalDoesNotKeepTheActionInFlight() {
        assertTrue(researchActionInFlight(hasAction = true, hasError = false))
        assertFalse(researchActionInFlight(hasAction = true, hasError = true))
        assertFalse(researchActionInFlight(hasAction = false, hasError = false))
    }

    @Test fun budgetAndIdentityRefusalsHaveSpecificRecoveryCopy() {
        assertEquals("Your organisation does not have enough credit left for this research.",
            researchActionErrorKey("budget_exceeded"))
        assertEquals("Sign in again to continue this brief.", researchActionErrorKey("identity_required"))
        assertEquals(
            "Your sign-in could not be confirmed, so this research was not cancelled. Sign in again, then try again.",
            researchCancelErrorKey("identity_required"),
        )
    }
}
