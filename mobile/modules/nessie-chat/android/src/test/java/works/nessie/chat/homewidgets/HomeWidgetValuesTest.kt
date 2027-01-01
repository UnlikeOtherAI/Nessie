package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale
import java.util.TimeZone

class HomeWidgetValuesTest {
    private val utc = TimeZone.getTimeZone("UTC")
    private val now = 1_778_585_400_000 // 12 May 2026, 11:30
    private val clock = HomeWidgetClock(now)
    private val answer = """{"fetchedAt":"2026-05-12T11:00:00.250Z","sources":{
        "next":{"values":{"title":"Ada Byron King","start":"2026-05-12T12:30:00Z","due":"2026-05-13","nothing":null,
            "share":0.4,"whole":40,"price":1234.6,"cents":9.5,"done":3,"total":4,"late":false},
            "rows":[{"title":"One"},{"title":"Two"}]},
        "broken":{"error":"TOOL_FAILED"}}}"""
    private val content = requireNotNull(HomeWidgetContent.read(requireNotNull(HomeWidgetJson.read(answer))))
    private val values = HomeWidgetValues(content, clock, HomeWidgetWords(Locale.UK, utc))

    private fun shows(expected: String, template: String) = assertEquals(expected, values.text(template))

    @Test fun `dates are written in the form a design asks for`() {
        shows("12:30", "{{next.start | time}}")
        shows("Tuesday 12", "{{next.start | weekday}} {{ next.start|day }}")
        shows("13 May", "{{next.due | date}}")
        shows("Tuesday", "{{now | weekday}}")
        assertEquals(1_778_583_600_250, content.fetchedAt)
    }

    @Test fun `amounts are written in the form a design asks for`() {
        shows("40%", "{{next.share | percent}}")
        shows("40%", "{{next.whole | percent}}")
        shows("€1,235", "{{next.price | currency:EUR}}")
        shows("1,234.6", "{{next.price}}")
        shows("2", "{{next.count}}")
    }

    @Test fun `words stand between values and what is missing is a dash`() {
        shows("Hi AB!", "Hi {{next.title | initials}}!")
        shows("", "{{next.nothing}}")
        shows("–", "{{next.unknown}}")
        shows("–", "{{broken.total}}")
        shows("\$1 \\", "\$1 \\")
        assertEquals("One", values.at(values.rows("next")[0]).text("{{row.title}}"))
    }

    @Test fun `a condition on what could not be read holds neither way`() {
        assertTrue(values.allows(null))
        assertTrue(values.allows("next.title"))
        assertFalse(values.allows("!next.title"))
        assertTrue(values.allows("!next.late"))
        assertTrue(values.allows("!next.nothing"))
        assertFalse(values.allows("broken.total"))
        assertFalse(values.allows("!broken.total"))
    }

    @Test fun `progress stays between nothing and all`() {
        assertEquals(0.75f, values.fraction("{{next.done}}", "{{next.total}}"))
        assertEquals(0.4f, values.fraction("{{next.share}}", null))
        assertEquals(1f, values.fraction("{{next.whole}}", "4"))
        assertEquals(0f, values.fraction("{{broken.a}}", "4"))
        assertEquals(0f, values.fraction("{{next.done}}", "0"))
    }

    @Test fun `time that is left is rounded down and says when it changes`() {
        val minute = 60_000L
        fun span(minutes: Int) = HomeWidgetClock(now).let { it.span(now + minutes * minute) to (it.nextChange - now) }
        assertEquals(HomeWidgetSpan(minutes = 10) to 2 * minute + 1, span(12))
        assertEquals(HomeWidgetSpan(hours = 1) to 4 * minute + 1, span(64))
        assertEquals(HomeWidgetSpan(hours = 2, minutes = 15), span(140).first)
        assertEquals(HomeWidgetSpan(hours = 7), span(7 * 60 + 40).first)
        assertEquals(HomeWidgetSpan(days = 2), span(2 * 24 * 60 + 300).first)
        assertNull(span(3).first)
        // Afterwards more has passed instead.
        assertEquals(HomeWidgetSpan(minutes = 10) to 3 * minute, span(-12))
        shows("1 h", "{{next.start | relative}}")
        shows("1 h", "{{next.start | timer}}")
    }
}
