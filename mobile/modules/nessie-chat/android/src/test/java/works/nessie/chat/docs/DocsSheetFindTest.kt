package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import works.nessie.ui.NessieSheetCell
import works.nessie.ui.NessieSheetRange

/** The same cases run on iOS in mobile/test/docs-native/sheets.swift. */
class DocsSheetFindTest {
    private val first = NessieSheetCell(1, 1)
    private val block = NessieSheetRange(2, 2, 4, 3)

    @Test fun editsRetireTheOldMatchBeforeTheNextRead() {
        val found = DocsSheetFind(
            isOpen = true, query = DocsSheetQuery(words = "west"), replacement = "east",
            matches = listOf(DocsSheetMatch(0, first)), place = 0, result = "one", isTruncated = true,
        )
        assertTrue(found.marks(first, 0))
        assertEquals(found, found.asking(found.query))
        for (next in listOf(
            found.query.copy(words = "north"), found.query.copy(scope = DocsSheetScope.Workbook),
            found.query.copy(inFormulas = true), found.query.copy(isPattern = true),
            found.query.copy(scope = DocsSheetScope.Range, range = block),
        )) {
            val edited = found.asking(next)
            assertTrue(edited.matches.isEmpty())
            assertFalse(edited.marks(first, 0))
            assertNull(edited.place)
            assertNull(edited.result)
            assertFalse(edited.isTruncated)
            assertTrue(edited.waiting)
            assertEquals("east", edited.replacement)
        }
        assertFalse(found.asking(DocsSheetQuery()).waiting)
    }

    @Test fun replacementsDistinguishTheExactLimitFromMoreMatchesAndRefusedCells() {
        fun message(key: String, values: Map<String, String>) =
            listOfNotNull(key, values["replaced"], values["refused"], values["details"]).joinToString(" ")
        val full = DocsSheetReplacement(200, emptyList(), false)
        val partial = DocsSheetReplacement(200, emptyList(), true)
        val mixed = DocsSheetReplacement(196, listOf("A!B6", "B!B6", "B!C1", "B!C2"), true)
        assertEquals("find.replaced 200", full.message(::message))
        assertEquals("find.replaced 200 find.remainingMatches", partial.message(::message))
        assertEquals("find.replacedSome 196 4 A!B6, B!B6, B!C1 find.remainingMatches", mixed.message(::message))
    }
}
