package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class AdminAgentProposalTest {
    @Test fun pendingSuggestionsStayOutOfAutosaveAndRetryUntilApplied() {
        val personal = AdminAgentDraft(name = "Parcel desk", instructions = "Check the date.")
        val preview = personal.copy(name = "Dispatcher", instructions = "Ask for a code.", role = "Track parcels")
        val suggested = setOf(AdminAgentSetting.Name, AdminAgentSetting.Instructions)
        assertEquals(personal.copy(role = "Track parcels"), preview.withoutProposals(suggested, personal))
        val edited = preview.copy(name = "Dispatch")
        assertEquals(
            edited.copy(instructions = personal.instructions),
            edited.withoutProposals(suggested - AdminAgentSetting.Name, personal),
        )
        assertEquals(edited, edited.withoutProposals(emptySet(), personal))
    }
}
