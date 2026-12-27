package works.nessie.chat

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AutoPlanPublicationTest {
    private val saved = AutoPlanModel.Draft("Review", AutoValue(emptyMap<String, Any>()), "a", 2)

    @Test fun onlyAnUnchangedSavedDefinitionCanBePublished() {
        assertFalse(saved.needsSave(saved.copy(), null))
        assertFalse(saved.needsSave(saved, "{}"))
        assertTrue(saved.needsSave(null, null))
        assertTrue(saved.needsSave(saved, "{"))
        assertTrue(saved.copy(name = "Check").needsSave(saved, null))
        assertTrue(saved.copy(graph = autoObject("title" to "Inspect release")).needsSave(saved, null))
        assertTrue(saved.copy(id = "b").needsSave(saved, null))
        assertTrue(saved.copy(version = 3).needsSave(saved, null))
    }

    @Test fun aReceiptBlocksOnlyItsOwnVersionEvenBeforeTheRevisionListRefreshes() {
        assertTrue(saved.alreadyPublished("a" to 2, emptyList()))
        assertTrue(saved.alreadyPublished(null, listOf(autoObject("version" to 2))))
        assertFalse(saved.alreadyPublished("b" to 2, listOf(autoObject("version" to 1))))
        assertFalse(saved.copy(version = 3).alreadyPublished("a" to 2, listOf(autoObject("version" to 2))))
    }
}
