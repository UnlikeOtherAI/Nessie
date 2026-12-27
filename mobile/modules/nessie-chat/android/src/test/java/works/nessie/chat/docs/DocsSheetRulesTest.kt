package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import works.nessie.ui.NessieSheetCell
import works.nessie.ui.NessieSheetRange
import works.nessie.ui.NessieSheetValue

/** The same cases run on iOS in mobile/test/docs-native/sheets.swift. */
class DocsSheetRulesTest {
    private val first = NessieSheetCell(1, 1)
    private val block = NessieSheetRange(2, 2, 4, 3)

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

    @Test fun theGridOffersRoomAfterWhatIsInUseAndNeverShrinks() {
        assertEquals(100, DocsSheetRules.offered(0, 0, 0, 100, 1_000))
        assertEquals(530, DocsSheetRules.offered(480, 90, 100, 100, 1_000))
        assertEquals(700, DocsSheetRules.offered(10, 10, 700, 100, 1_000))
        assertEquals(1_000, DocsSheetRules.offered(990, 0, 100, 100, 1_000))
    }

    @Test fun cellsAreReadInTheBlocksOnTheScreen() {
        val seen = DocsSheetRules.blocks(listOf(NessieSheetRange(95, 20, 105, 30)))
        val want = setOf(DocsSheetBlock(0, 0), DocsSheetBlock(0, 1), DocsSheetBlock(1, 0), DocsSheetBlock(1, 1))
        assertEquals(want, seen)
        assertEquals("AA101:AZ200", DocsSheetBlock(1, 1).range.name)
    }

    @Test fun aWholeColumnRunsToTheEndOfTheSheet() {
        val column = NessieSheetRange(1, 3, 150, 3)
        assertEquals(DocsSheetRules.LAST_ROW, DocsSheetRules.wire(column, 150, 40).bottom)
        assertEquals(150, DocsSheetRules.wire(column, 200, 40).bottom)
        assertEquals("C1:C12", DocsSheetRules.used(column, 12, 9).name)
        assertEquals("C1", DocsSheetRules.used(column, 0, 0).name)
    }

    @Test fun aCopyTakesTheEmptyCellsThatWereSelected() {
        fun copied(range: NessieSheetRange) = DocsSheetRules.copied(range, 150, 40, 1, 1).name
        assertEquals("A1:B2", copied(NessieSheetRange(1, 1, 2, 2)))
        assertEquals("C1", copied(NessieSheetRange(1, 3, 150, 3)))
        assertEquals("A3", copied(NessieSheetRange(3, 1, 3, 40)))
    }

    @Test fun aTableGoesThroughTheClipboardWhole() {
        val table = listOf(listOf("a", "b"), listOf("x\ny", "say \"hi\""), listOf("last", ""))
        assertEquals(table, DocsSheetRules.table("a\tb\r\n\"x\ny\"\t\"say \"\"hi\"\"\"\nlast\n"))
        assertEquals(table, DocsSheetRules.table(DocsSheetRules.text(table)))
        assertEquals(listOf(listOf("5\" pipe")), DocsSheetRules.table("5\" pipe"))
        assertTrue(DocsSheetRules.table("").isEmpty())
    }

    @Test fun decimalsChangeInTheFirstSectionOnly() {
        assertEquals("0.0", DocsSheetRules.decimals("general", 1))
        assertEquals("0.0", DocsSheetRules.decimals("0", 1))
        assertEquals("#,##0.000", DocsSheetRules.decimals("#,##0.00", 1))
        assertEquals("#,##0.0", DocsSheetRules.decimals("#,##0.00", -1))
        assertEquals("#,##0", DocsSheetRules.decimals("#,##0.0", -1))
        assertNull(DocsSheetRules.decimals("0", -1))
        assertEquals("0.000%", DocsSheetRules.decimals("0.00%", 1))
        assertEquals("\"0.0\" 0.0", DocsSheetRules.decimals("\"0.0\" 0", 1))
        assertEquals("0.0;[Red]0.00", DocsSheetRules.decimals("0.00;[Red]0.00", -1))
        assertNull(DocsSheetRules.decimals("@", 1))
    }

    @Test fun aTapNamesACellOnlyWhereAFormulaTakesOne() {
        for (draft in listOf("=", "=SUM(", "=A1 + ", "=\"a\"&")) assertTrue(draft, DocsSheetRules.takesReference(draft))
        for (draft in listOf("=A1", "=\"a,", "a=", "")) assertFalse(draft, DocsSheetRules.takesReference(draft))
        assertNull(DocsSheetDraft().pick(block))
        val named = checkNotNull(DocsSheetDraft(isEditing = true, cell = first, text = "=SUM(").pick(block))
        assertEquals("=SUM(B2:C4", named.text)
        val replaced = checkNotNull(named.pick(NessieSheetRange(first)))
        assertEquals("=SUM(A1", replaced.text)
        assertNull(replaced.copy(text = replaced.text + "+1").pick(block))
    }

    @Test fun aChangeCarriesTheStateItWasMadeIn() {
        val change = DocsSheetChange.Edit(emptyList())
        var queue = DocsSheetQueue().read(7).add(change, 0, id = "a").add(change, 0, id = "b")
        assertEquals(listOf(7, 7), queue.waiting.map { it.base })
        assertEquals(listOf(emptyList(), listOf("a")), queue.waiting.map { it.own })
        assertTrue(queue.isNext(8))
        queue = queue.sending().land("a", 8).remove("a")
        // Somebody else wrote as 9, and it has not been read.
        assertFalse(queue.isNext(10))
        queue = queue.land("b", 10).remove("b").add(DocsSheetChange.Undo, 0, moves = true, id = "c")
        assertEquals(8, queue.waiting.single().base)
        assertEquals(listOf("b"), queue.waiting.single().own)
        assertTrue(queue.isMoving && queue.isStepping)
        assertTrue(queue.read(10).landed.isEmpty())
        assertTrue(checkNotNull(queue.takeBack()).isEmpty)
        assertNull(queue.sending().takeBack())
    }

    @Test fun aCellShowsWhatIsOnItsWay() {
        val change = DocsSheetChange.Edit(emptyList())
        var queue = DocsSheetQueue()
            .add(change, 0, DocsSheetPreview.Styled(block, DocsSheetStyle(bold = true, fontSize = 20.0)))
            .add(change, 0, DocsSheetPreview.Typed(mapOf(block.first to "5")))
            .add(change, 0, DocsSheetPreview.Styled(block, DocsSheetStyle(bold = false)))
        assertNull(queue.preview(first, 0))
        assertNull(queue.preview(block.first, 1))
        val style = DocsSheetStyle(bold = false, fontSize = 20.0)
        assertEquals(DocsSheetOverlay("5", style), queue.preview(block.first, 0))
        queue = queue.add(change, 0, DocsSheetPreview.Cleared(block, "formatting"))
        assertEquals(DocsSheetOverlay("5", isPlain = true), queue.preview(block.first, 0))
        queue = queue.add(change, 0, DocsSheetPreview.Cleared(block, "all"))
        assertEquals(DocsSheetOverlay("", isPlain = true), queue.preview(block.last, 0))
    }

    @Test fun aRefusalHasItsOwnWords() {
        assertEquals("refused.nameTaken", DocsSheetRules.refusal("SPREADSHEET_SHEET_NAME_TAKEN", 409))
        assertEquals("refused.access", DocsSheetRules.refusal("", 403))
        assertEquals("refused.other", DocsSheetRules.refusal("NEW", 400))
    }

    @Test fun aFilterIsReadAndWrittenWhole() {
        val filter = DocsSheetFilter(
            NessieSheetRange(1, 1, 9, 3),
            mapOf(
                1 to DocsSheetCriterion.Values(listOf("Praha", "Brno"), blanks = true),
                3 to DocsSheetCriterion.Condition(DocsSheetCondition.Between, "1", "5"),
            ),
        )
        assertEquals(filter, DocsSheetFilter.of(JSONObject(filter.json().toString())))
        assertNull(DocsSheetFilter.of(JSONObject()))
    }

    @Test fun aWindowHoldsTheCellsAsTheServerCalculatedThem() {
        val window = DocsSheetWindow.of(
            JSONObject(
                """{"headSeq":4,"sheet":1,"range":{"r0":1,"c0":1,"r1":9,"c1":9},"looks":[{"bold":true}],
                "cells":[{"row":2,"column":3,"value":"12","content":"=A1*2","type":"number","look":0},
                {"row":3,"column":3,"value":"","type":"empty"}]}""",
            ),
            fontSize = 13.0,
        )
        val cell = checkNotNull(window.cells[NessieSheetCell(2, 3)])
        assertEquals("=A1*2", cell.content)
        assertEquals("=A1*2", cell.shown.formula)
        assertEquals(NessieSheetValue.Kind.Number, cell.shown.kind)
        assertTrue(cell.shown.look.bold)
        assertEquals("", window.cells[NessieSheetCell(3, 3)]?.text)
    }
}
