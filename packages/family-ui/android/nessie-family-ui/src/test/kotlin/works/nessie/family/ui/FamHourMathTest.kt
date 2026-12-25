package works.nessie.family.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** The cases of `tests/hours.json`, which the web and iOS halves are checked with too. */
class FamHourMathTest {
    private val span = Regex("""\["(\w+)", *(-?\d+), *(-?\d+)]""")
    private val place = Regex("""\["(\w+)", *(\d+), *(\d+), *(\d+), *(\d+)]""")
    private val shown = Regex(""""shown": *\[(\d+), *(\d+)]""")
    private val whole = Regex(""""whole": *\[(\d+), *(\d+)]""")
    private val earlier = Regex(""""earlier": *(\d+)""")
    private val now = Regex(""""now": *(\d+)""")

    @Test
    fun everySharedCase() {
        val cases = File(System.getProperty("family.hours")!!).readText().split("\"name\": ").drop(1)
        assertTrue(cases.isNotEmpty())
        for (case in cases) {
            val name = case.substringBefore(',')
            val spans = span.findAll(case).map { found ->
                val (key, start, end) = found.destructured
                FamHourMath.Span(key, start.toInt(), end.toInt())
            }.toList()
            val places = place.findAll(case).map { found ->
                val (key, start, end, lane, lanes) = found.destructured
                FamHourMath.Place(key, start.toInt(), end.toInt(), lane.toInt(), lanes.toInt())
            }.toList()
            val (from, until) = shown.find(case)!!.destructured
            assertEquals(name, places, FamHourMath.place(spans))
            val present = now.find(case)?.groupValues?.get(1)?.toInt()
            val hours = FamHourMath.shown(spans, present)
            assertEquals(name, from.toInt() until until.toInt(), hours)
            val over = earlier.find(case)?.groupValues?.get(1)?.toInt() ?: 0
            assertEquals(name, over, places.size - FamHourMath.places(spans, hours).size)
            val (wholeFrom, wholeUntil) = (whole.find(case) ?: shown.find(case)!!).destructured
            assertEquals(name, wholeFrom.toInt() until wholeUntil.toInt(), FamHourMath.shown(spans, present, true))
        }
    }
}
