package works.nessie.ui

import androidx.compose.ui.text.TextRange
import org.junit.Assert.assertEquals
import org.junit.Test

class AnnotatedTextTest {
    @Test fun aTapOpensTheLinkOrTheMarkUnderIt() {
        val runs = listOf(NessieRichRun("Ask "), NessieRichRun("Ana", target = "page:1"), NessieRichRun(" today"))
        val marks = listOf(
            NessieTextMark("wide", TextRange(0, 13), "View note"),
            NessieTextMark("last", TextRange(8, 10), "View note"),
        )
        assertEquals(TextTarget("wide", isMark = true), textTarget(0, runs, marks))
        assertEquals(TextTarget("page:1", isMark = false), textTarget(4, runs, marks))
        assertEquals(TextTarget("last", isMark = true), textTarget(9, runs, marks))
        assertEquals(TextTarget("wide", isMark = true), textTarget(10, runs, marks))
        assertEquals(null, textTarget(9, runs, emptyList()))
        assertEquals(null, textTarget(13, runs, marks))
    }
}
