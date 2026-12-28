package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AutoPlanRunTest {
    @Test fun aWaitingStepCannotInviteDecisionsAfterPauseOrCancellation() {
        val step = autoObject("state" to "waiting", "outcome" to "human_approval")
        val run = autoObject("status" to "waiting", "version" to 3, "results" to autoObject("review" to step))
        assertTrue(run.acceptsWorkflowDecisions)

        val paused = run.withWorkflowControlReceipt(autoObject("status" to "paused", "version" to 4))
        assertFalse(paused.acceptsWorkflowDecisions)
        assertEquals(4, paused["version"].count)
        val cancellable = AutoPlanModel.CONTROLS.single { it.first == "workflow_cancel" }.second
        assertTrue(paused["status"].text in cancellable)

        val cancelled = paused.withWorkflowControlReceipt(autoObject("status" to "cancelled", "version" to 5))
        assertEquals(step, cancelled["results"]["review"])
        assertEquals(5, cancelled["version"].count)
        assertFalse(cancelled.acceptsWorkflowDecisions)
        assertFalse(AutoPlanModel.CONTROLS.any { cancelled["status"].text in it.second })
    }
}
