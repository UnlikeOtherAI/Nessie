package works.nessie.chat

import java.util.Locale
import java.util.TimeZone
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The grid of a table: what a paste changes and adds, what a saved and a refused change leave on the
 * screen, and how wide and in what order the columns stand. The same is checked for iOS in
 * mobile/test/tables-native/grid.swift. */
class TableGridLogicTest {
    private val english = Locale.UK
    private val czech = Locale.forLanguageTag("cs-CZ")
    private val choices = listOf(TableChoiceOption("prague", "Prague"), TableChoiceOption("york", "York"))
    private val name = column("name", TableColumnType.TEXT)
    private val email = column("email", TableColumnType.EMAIL)
    private val spend = column("spend", TableColumnType.DECIMAL, unit = "£")
    private val done = column("done", TableColumnType.BOOLEAN)
    private val city = column("city", TableColumnType.CHOICE, choices = choices)
    private val columns = listOf(name, email, spend, done, city)
    private val rows = listOf(
        row("r1", 3, "name" to text("A"), "spend" to text("1")), row("r2", 5, "name" to text("B")),
    )

    @Test
    fun metadataChangesKeepDraftsAndViewSavesKeepSearch() {
        val parts = TableQueryParts(hidden = listOf("email"))
        val query = tableViewQuery("venues", parts, " Gull ")
        assertEquals("Gull", query.search)
        assertNull((query as TableQueryDocument.Records).query.select)
        val view = TableView(
            id = "view", tableId = "table", name = "To research", query = query,
            layout = TableViewLayout.PLAIN.copy(hiddenColumns = parts.hidden), position = 1.0,
            createdAt = "before", createdBy = "me", updatedAt = "now", updatedBy = "me", dropped = emptyList(),
        )
        val opened = TableViewSource(view)
        val layout = view.layout.copy(widths = mapOf("name" to 180.0), footer = mapOf("spend" to "sum"))
        assertEquals(opened, TableViewSource(view.copy(name = "Scout list", updatedAt = "later", layout = layout)))
        assertFalse(opened == TableViewSource(view.copy(layout = TableViewLayout.PLAIN)))
        assertFalse(opened == TableViewSource(view.copy(query = tableViewQuery("venues", parts, "Bay"))))
        assertFalse(opened == TableViewSource(view.copy(id = "other")))
    }

    @Test
    fun tickedRowsKeepTheLastIdOrRefuseTheEntireSelection() {
        val ids = List(1601) { "r-$it" }
        val filter = tableRowIdSets(ids) as TablePredicate.AnyOf
        assertEquals(17, filter.conditionCount)
        assertEquals(tableRowIdSets(listOf("r-1600")), filter.items.last())
        assertNull(tableRowIdSets(emptyList()))
        assertNull(tableRowIdSets(List(6001) { it.toString() }))
    }

    @Test
    fun exportCapturesTheSearchBeforeTheNextRead() {
        val parts = TableQueryParts(search = "Earlier")
        val view = TableExportView("venues", parts, " Gull ", listOf("name", "email"))
        assertTrue(view.parts.offersViewExport)
        assertEquals("Gull", view.query.search)
        val cleared = TableExportView("venues", view.parts, "", listOf("name", "email"))
        assertFalse(cleared.parts.offersViewExport)
        assertNull(cleared.query.search)
    }

    @Test
    fun deletionNeedsTheSameViewSearchAndSelection() {
        val first = TableQueryParts(search = "Gull")
        val second = TableQueryParts(search = "Bay")
        val all = TableRowSelection.All
        fun target(
            parts: TableQueryParts, selection: TableRowSelection?, view: String? = null,
            shown: TableQueryParts = parts, search: String = parts.search,
        ) = tableRowDeletion(view, parts, shown, search, selection, 75)
        val pending = target(first, all)
        assertEquals(75, pending?.count)
        assertNull(target(first, all, search = "Bay"))
        assertNull(target(second, null, shown = first))
        assertFalse(target(first, all, view = "another") == pending)
        assertFalse(target(second, all) == pending)
        assertFalse(target(first, null) == pending)
        val picked = TableRowSelection.Ids(setOf("r1"))
        assertFalse(target(first, picked) == target(first, TableRowSelection.Ids(setOf("r2"))))
        assertNull(target(TableQueryParts.EMPTY, null))
        assertEquals(1, target(TableQueryParts.EMPTY, picked)?.count)
    }

    @Test
    fun viewExportKeepsSortAndHiddenColumnsWithoutFiltering() {
        assertFalse(TableQueryParts.EMPTY.offersViewExport)
        val sorted = TableQueryParts(order = listOf(TableOrder("name", "asc")))
        assertFalse(sorted.isNarrowed)
        assertTrue(sorted.offersViewExport)
        assertTrue(TableQueryParts(hidden = listOf("email")).offersViewExport)
    }

    private fun column(
        key: String, type: TableColumnType, unit: String? = null, choices: List<TableChoiceOption> = emptyList(),
    ) = TableColumn(
        id = key, key = key, name = key, description = "", isRequired = false, isUnique = false, position = 0.0,
        removedAt = null, kind = type.kind,
        style = TableColumnStyle(type, unit, if (type == TableColumnType.DECIMAL) 2 else null, choices),
    )

    private fun text(value: String): TableCell = TableCell.Text(value)

    private fun row(id: String, version: Int, vararg values: Pair<String, TableCell>) =
        TableRow(id, version, mapOf(*values))

    private fun pasted(column: TableColumn, text: String, locale: Locale): TableCell? =
        when (val input = tablePastedInput(column.style, text, locale, TableYesNo("Ano", "Ne"))) {
            is TableCellInput.Value -> input.cell
            is TableCellInput.Refused -> null
        }

    private fun plan(block: List<List<String>>, target: TablePasteTarget): TablePastePlan =
        tablePastePlan(block, target, rows, columns) { style, text ->
            tablePastedInput(style, text, english, TableYesNo("Yes", "No"))
        }

    @Test
    fun aClipboardSplitsIntoCellsAndPastesBackAsItWas() {
        assertEquals(
            listOf(listOf("a", "b"), listOf("c \"d\"\te", "f")),
            tableClipboardBlock("a\tb\r\n\"c \"\"d\"\"\te\"\tf\n"),
        )
        assertEquals(listOf(listOf("two\nlines")), tableClipboardBlock("\"two\nlines\""))
        assertEquals(listOf(listOf("a"), listOf(""), listOf("b")), tableClipboardBlock("a\n\nb"))
        assertTrue(tableClipboardBlock("").isEmpty())
        val block = listOf(listOf("plain", "with \"quotes\""), listOf("two\nlines", ""))
        assertEquals(block, tableClipboardBlock(tableClipboardText(block)))
    }

    @Test
    fun aPastedCellIsReadTheWayPeopleWriteIt() {
        assertEquals(text("1234.50"), pasted(spend, "£1,234.50", english))
        assertEquals(text("1234.5"), pasted(spend, "1234,5", czech))
        assertNull(pasted(spend, "a lot", english))
        assertEquals(TableCell.Flag(true), pasted(done, "ANO", czech))
        assertEquals(TableCell.Flag(false), pasted(done, "0", czech))
        assertNull(pasted(done, "perhaps", english))
        assertEquals(text("york"), pasted(city, "york", english))
        assertEquals(text("prague"), pasted(city, " PRAGUE ", english))
        assertNull(pasted(city, "Paris", english))
        assertEquals(TableCell.Empty, pasted(name, "  ", english))
    }

    @Test
    fun aDayIsReadInTheOrderOfTheReadersLanguage() {
        assertEquals("2026-11-17", tableWrittenDay("17/11/2026", english))
        assertEquals("2026-11-17", tableWrittenDay("11/17/26", Locale.US))
        assertEquals("2026-11-17", tableWrittenDay("17. 11. 2026", czech))
        assertEquals("2026-11-17", tableWrittenDay("2026-11-17", czech))
        assertNull(tableWrittenDay("31/02/2026", english))
        val prague = TimeZone.getTimeZone("Europe/Prague")
        assertEquals("2026-11-17T08:30:00Z", tableWrittenInstant("17/11/2026 09:30", english, prague))
        assertEquals("2026-11-17T08:30:00Z", tableWrittenInstant("2026-11-17T08:30:00Z", english))
        assertNull(tableWrittenInstant("17/11/2026 25:00", english))
    }

    @Test
    fun aCellIsCopiedAsItReads() {
        val words = TableYesNo("Yes", "No")
        assertEquals("York", tableCopyText(city.style, text("york"), words))
        assertEquals("", tableCopyText(done.style, TableCell.Empty, words))
        assertEquals("No", tableCopyText(done.style, TableCell.Flag(false), words))
    }

    @Test
    fun aBlockChangesTheRowsThereAreAndAddsTheRest() {
        val two = plan(
            listOf(listOf("C", "c@example.com", "lots"), listOf("D", "d@example.com", "4")), TablePasteTarget(0, 0),
        )
        assertEquals(listOf("r1", "r2"), two.updates.map { it.row.id })
        assertEquals(mapOf("name" to text("C"), "email" to text("c@example.com")), two.updates.first().values)
        assertEquals(1, two.skipped)
        assertTrue(two.inserts.isEmpty())

        val lines = listOf("X", "Y", "Z", "", "W").map { listOf(it) }
        val longer = plan(lines, TablePasteTarget(top = 1, left = 0, room = 10))
        assertEquals(listOf("r2"), longer.updates.map { it.row.id })
        assertEquals(listOf("Y", "Z", "W").map { mapOf("name" to text(it)) }, longer.inserts)

        val full = plan(lines.take(3), TablePasteTarget(top = 1, left = 0, room = 1))
        assertEquals(1, full.inserts.size)
        assertEquals(1, full.leftOut)
    }

    @Test
    fun oneValueFillsEverySelectedCell() {
        val filled = plan(listOf(listOf("York")), TablePasteTarget(top = 0, left = 4, rows = 2))
        assertEquals(List(2) { mapOf("city" to text("york")) }, filled.updates.map { it.values })
        assertEquals(TablePastePlan(), plan(listOf(listOf("a")), TablePasteTarget(top = 0, left = 5)))
        val cleared = plan(listOf(listOf("")), TablePasteTarget(top = 0, left = 0, columns = 3))
        assertEquals(listOf("name", "email", "spend").associateWith { TableCell.Empty }, cleared.updates.first().values)
    }

    @Test
    fun aSelectionFollowsOnlyAnIntactBlock() {
        val before = listOf("a", "b", "c", "d")
        fun start(vararg after: String) = TableGridShape.spanStart(2, 4, before, after.toList()) { it }
        assertEquals(1, start("b", "c", "d"))
        assertNull(start("a", "b", "other", "d"))
        assertNull(start("a", "b", "c"))
        assertNull(start("a", "c", "b", "d"))
    }

    @Test
    fun aLiveReadCannotGrantAnOpenEditorPermissionToOverwriteANewerVersion() {
        val old = row("r1", 3, "name" to text("Old"))
        val latest = row("r1", 4, "name" to text("Theirs"))
        assertEquals(old, tableEditBase(old, latest, "name", text("Mine")))
        assertNull(tableEditBase(old, latest, "name", text("Old")))
        assertNull(tableEditBase(old, latest, "name", text("Theirs")))
        assertNull(tableEditBase(old, row("r2", 1), "name", text("Mine")))
    }

    @Test
    fun aRefusedChangeShowsTheOldValueAgain() {
        val changed = TableCellOverlay().put("r1", "name", text("New"), 1)
        assertEquals(text("New"), changed.appliedTo(rows).first().values["name"])
        assertTrue(changed.isWaiting("r1", "name"))
        val refused = changed.drop("r1", "name", 1)
        assertEquals(rows, refused.appliedTo(rows))
        assertTrue(refused.isEmpty)

        val later = changed.put("r1", "name", text("Second"), 2).drop("r1", "name", 1)
        assertEquals(text("Second"), later.appliedTo(rows).first().values["name"])
    }

    @Test
    fun aSavedChangeStaysUntilAReadCatchesUp() {
        val saved = TableCellOverlay().put("r1", "name", text("New"), 1).saved("r1", "name", 1, version = 4)
        assertFalse(saved.isWaiting("r1", "name"))
        assertEquals(4, saved.appliedTo(rows).first().version)
        assertEquals(text("New"), saved.pruned(rows).appliedTo(rows).first().values["name"])
        assertTrue(saved.pruned(listOf(row("r1", 4, "name" to text("New")))).isEmpty)

        val theirs = TableCellOverlay().put("r1", "name", text("Mine"), 1)
            .yieldTo(row("r1", 7, "name" to text("Theirs")), "name", 1).appliedTo(rows).first()
        assertEquals(text("Theirs"), theirs.values["name"])
        assertEquals(7, theirs.version)
    }

    @Test
    fun aColumnHasRoomForItsNameWithinItsLimits() {
        assertEquals(108.0, TableGridShape.firstWidth(TableColumnType.BOOLEAN, "Done"), 0.0)
        assertEquals(200.0, TableGridShape.firstWidth(TableColumnType.TEXT, "Name"), 0.0)
        assertEquals(320.0, TableGridShape.firstWidth(TableColumnType.TEXT, "n".repeat(90)), 0.0)
        assertEquals(60.0, TableGridShape.width(12.0, TableColumnType.TEXT, "Name"), 0.0)
    }

    @Test
    fun aColumnMovesPastHiddenOnesAndANewOneStandsBesideAnother() {
        val order = listOf("a", "b", "c", "d")
        assertEquals(listOf("b", "c", "a", "d"), TableGridShape.moved(order, "a", onto = "c"))
        assertEquals(listOf("a", "d", "b", "c"), TableGridShape.moved(order, "d", onto = "b"))
        assertEquals(order, TableGridShape.moved(order, "a", onto = "gone"))
        val made = order + "new"
        assertEquals(
            listOf("a", "new", "b", "c", "d"), TableGridShape.inserted(made, "new", beside = "b", after = false),
        )
        assertEquals(
            listOf("a", "b", "new", "c", "d"), TableGridShape.inserted(made, "new", beside = "b", after = true),
        )
    }

    @Test
    fun anAddedRowShowsOnceAndALinkOpensOnlyTheWeb() {
        assertEquals(
            listOf("r1", "r2", "r3"), TableGridShape.rows(rows, listOf(row("r1", 1), row("r3", 1))).map { it.id },
        )
        assertEquals("https://example.com", TableGridShape.address(TableColumnType.URL, text("example.com")))
        assertNull(TableGridShape.address(TableColumnType.URL, text("javascript:alert(1)")))
        assertEquals("mailto:a@b.cz", TableGridShape.address(TableColumnType.EMAIL, text("a@b.cz")))
        assertNull(TableGridShape.address(TableColumnType.TEXT, text("example.com")))
    }
}
