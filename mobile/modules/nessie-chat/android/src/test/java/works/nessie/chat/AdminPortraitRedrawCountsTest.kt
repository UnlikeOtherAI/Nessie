package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class AdminPortraitRedrawCountsTest {
    @Test fun onlyNewAndStockPortraitsCountTowardsRedraw() {
        val counts = AdminPortraitRedrawCounts(JSONObject(
            """{"free":2,"billed":3,"uploaded":1,"current":4,"style":{"preset":"woodland-guides"}}""",
        ))
        assertEquals(5, counts.count)
        assertEquals(3, counts.billed)
        assertEquals(2, counts.free)
        assertEquals(1, counts.uploaded)
    }

    @Test fun uploadedAndCurrentPicturesAloneOfferNoRedraw() {
        val counts = AdminPortraitRedrawCounts(JSONObject(
            """{"free":0,"billed":0,"uploaded":2,"current":6,"style":{"preset":"retro-helpers"}}""",
        ))
        assertEquals(0, counts.count)
    }
}
