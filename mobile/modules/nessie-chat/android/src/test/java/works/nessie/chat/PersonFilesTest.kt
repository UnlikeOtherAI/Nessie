package works.nessie.chat

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class PersonFilesTest {
    @get:Rule val device = TemporaryFolder()
    private val files by lazy { PersonFiles(device.root) }

    private fun write(user: String, name: String, words: String = "words"): File =
        files.item(name, PersonShelf.ClientDrafts, user).also {
            files.open(it, user)
            it.writeText(words)
        }

    @Test fun whoLeavesTakesTheirFilesAndNobodyElses() {
        val mine = write("sam", "reply")
        val theirs = write("kim", "reply")
        val receipt = files.item("receipt", PersonShelf.Receipts, "sam")
        files.open(receipt, "sam")
        receipt.writeText("image")

        files.forget("sam")

        assertFalse(mine.exists() || receipt.exists())
        assertEquals("words", theirs.readText())
    }

    @Test fun aScreenThatClosesAfterItsPersonKeepsNothing() {
        files.forget("sam")
        assertThrows(PersonLeft::class.java) { write("sam", "reply") }
        files.arrived("sam")
        assertTrue(write("sam", "reply").exists())
    }

    @Test fun nobodyHasAPlace() {
        assertThrows(PersonLeft::class.java) { write("", "reply") }
    }

    @Test fun whatAnEarlierVersionKeptMovesToItsReader() {
        val earlier = File(device.root, "client-reply.json").apply { writeText("older words") }
        val moved = files.item("reply.json", PersonShelf.ClientDrafts, "sam", earlier)
        assertEquals("older words", moved.readText())
        assertFalse(earlier.exists())
    }

    @Test fun earlierFilesWithoutANameGoWithTheNextPersonWhoLeaves() {
        val draft = File(device.root, "client-0.json").apply { writeText("older words") }
        val call = File(device.root, "voice-0.json").apply { writeText("a transcript") }
        val operation = File(device.root, "finance-operations/0").apply {
            assertTrue(requireNotNull(parentFile).mkdirs())
            writeText("a request")
        }
        val menu = File(device.root, "channels-menu-v1").apply { writeText("the last list") }

        files.forget("sam")

        assertFalse(draft.exists() || call.exists() || operation.exists())
        assertTrue(menu.exists())
    }
}
