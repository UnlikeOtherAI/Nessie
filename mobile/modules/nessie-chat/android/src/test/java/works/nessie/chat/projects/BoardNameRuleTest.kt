package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class BoardNameRuleTest {
    @Test fun blankRenamesAreInvalidButTheUnusedAddFieldIsQuiet() {
        assertEquals("boardSettings.nameRequired", BoardNameRule.Board.errorKey("  "))
        assertEquals("boardSettings.columnNameRequired", BoardNameRule.Column.errorKey("\t"))
        assertNull(BoardNameRule.Column.errorKey(" ", required = false))
    }

    @Test fun boardAndColumnLimitsCountTrimmedUtf16Units() {
        val board = "a".repeat(120)
        val column = "🧭".repeat(40)
        assertNull(BoardNameRule.Board.errorKey(" $board "))
        assertNull(BoardNameRule.Column.errorKey(" $column "))
        assertEquals("boardSettings.nameLimit", BoardNameRule.Board.errorKey(board + "B"))
        assertEquals("boardSettings.nameLimit", BoardNameRule.Column.errorKey(column + "C"))
        assertEquals("boardSettings.nameLimit", BoardNameRule.Column.errorKey(column + "C", required = false))
    }
}
