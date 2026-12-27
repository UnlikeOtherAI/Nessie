package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class DeadlineSaveFailureTest {
    @Test fun aDeadlineWriteIsNotARegisterCheckOrPageRead() {
        for (key in listOf("unavailable", "adapterUnavailable", "fetchFailed")) {
            assertEquals("employee.uncertain", deadlineSaveFailure("compliance.errors.$key"))
        }
    }

    @Test fun keepsSpecificRefusals() {
        for (key in listOf("invalid", "conflict", "denied", "notFound")) {
            assertEquals("compliance.errors.$key", deadlineSaveFailure("compliance.errors.$key"))
        }
    }
}
