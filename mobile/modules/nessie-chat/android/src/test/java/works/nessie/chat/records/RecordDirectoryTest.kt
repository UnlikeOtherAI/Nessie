package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class RecordDirectoryTest {
    @Test
    fun aFailedOrMissingScopeCannotConfirmAnEmptyRecordPicker() {
        assertEquals(false, recordPickerReady(emptyList()))
        assertEquals(false, recordPickerReady(listOf("CRM_MAPPING_INVALID")))
        assertEquals(false, recordPickerReady(listOf("ready", "CRM_UNAVAILABLE")))
        assertEquals(true, recordPickerReady(listOf("ready")))
    }

    @Test
    fun aFailedDirectoryExplainsWhoCanFinishSetupWithoutClaimingTheListIsEmpty() {
        for (code in listOf("CRM_MODEL_UNCONFIGURED", "CRM_MAPPING_INVALID", "CRM_MODEL_CONFLICT")) {
            for (admin in listOf(true, false)) {
                val key = if (admin) "fields.errors.$code" else "fields.memberErrors.$code"
                assertEquals(listOf(key), recordDirectoryMessages(
                    listOf(code), admin, false, "Harbour", "deleted", "profiles.noLocations"))
            }
        }
    }

    @Test
    fun aSearchWithNoMatchesDoesNotMeanTheDeletedListIsEmpty() {
        fun messages(query: String, state: String, hasRecords: Boolean = false) =
            recordDirectoryMessages(listOf("ready"), false, hasRecords, query, state, "profiles.noLocations")
        assertEquals(listOf("profiles.noMatch"), messages("Harbour", "deleted"))
        assertEquals(listOf("recordLifecycle.empty"), messages("", "deleted"))
        assertEquals(emptyList<String>(), messages("", "deleted", hasRecords = true))
        assertEquals(listOf("profiles.noLocations"), messages("", "active"))
    }
}
