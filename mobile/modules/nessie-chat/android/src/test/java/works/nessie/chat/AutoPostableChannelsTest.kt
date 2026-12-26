package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class AutoPostableChannelsTest {
    @Test fun aMessageStepOffersOnlyRoomsTheSenderCanPostTo() {
        val rooms = listOf(
            autoObject("id" to "joined", "viewerCanPost" to true),
            autoObject("id" to "not-joined", "viewerCanPost" to false),
            autoObject("id" to "announcements", "viewerCanPost" to true, "adminOnlyPosting" to true),
            autoObject("id" to "assistant", "viewerCanPost" to true, "systemChannelType" to "personal_assistant"),
        )
        assertEquals(listOf("joined"), postableChannels(rooms).map { it.id })
    }
}
