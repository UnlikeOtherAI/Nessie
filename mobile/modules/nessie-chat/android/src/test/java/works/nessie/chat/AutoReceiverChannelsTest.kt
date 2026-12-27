package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class AutoReceiverChannelsTest {
    @Test fun aReceiverIsOfferedOnlyRoomsItsOwnerAndAgentAreBothIn() {
        val rooms = listOf(
            autoObject("id" to "both", "viewerIsMember" to true),
            autoObject("id" to "owner-only", "viewerIsMember" to true),
            autoObject("id" to "agent-only", "viewerIsMember" to false),
        )
        val agent = autoObject("id" to "agent", "channelIds" to listOf("both", "agent-only"))

        assertEquals(listOf("both"), AutoBatchDraft.receiverChannels(rooms, agent).map { it.id })
        assertEquals(emptyList<String>(), AutoBatchDraft.receiverChannels(rooms, null).map { it.id })
    }
}
