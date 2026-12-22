package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test
import works.nessie.ui.NessieIconName

class ChannelsLaunchCacheTest {
    private fun row(id: Int) = DirectoryRow("Room $id", "/channels/$id", NessieIconName.Folder)

    @Test fun pageBoundariesIncludeUtf8CommasAndBrackets() {
        val entries = sequenceOf("\"á\"", "\"b\"", "\"c\"")
        assertEquals(listOf("[\"á\",\"b\"]", "[\"c\"]"), entries.menuPages(10).toList())
        assertEquals(listOf("[\"á\"]", "[\"b\",\"c\"]"), entries.menuPages(9).toList())
        assertEquals(emptyList<String>(), emptySequence<String>().menuPages().toList())
    }

    @Test fun aLargeSectionKeepsAllItsRowsAcrossPages() {
        val items = List(6000) { "\"$it-${"a".repeat(100)}\"" }
        val pages = items.asSequence().menuPages().toList()
        assertEquals(2, pages.size)
        assertEquals(items, pages.flatMap { it.removeSurrounding("[", "]").split(',') })
    }

    @Test fun launchIncludesEligibleRoomsAfterTheHundredthEntryInDirectoryOrder() {
        val rooms = (1..125).map(::row)
        val project = row(0).copy(path = "/projects/studio", children = rooms)
        val group = DirectoryGroup("Projects", listOf(project, row(126)))
        assertEquals(listOf(project) + rooms + row(126), group.launchRows().toList())
    }

    @Test fun excludedEntriesDoNotHideALaterShortcut() {
        val locked = (1..100).map { row(it).copy(locked = true) }
        val group = DirectoryGroup("Rooms", locked + listOf(
            row(101).copy(readScope = "channel"), row(102).copy(path = " "), row(103),
        ))
        assertEquals(listOf(row(103)), group.launchRows().toList())
    }
}
