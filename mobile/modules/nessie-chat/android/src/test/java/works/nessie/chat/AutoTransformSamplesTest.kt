package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AutoTransformSamplesTest {
    private val feed = autoObject("result" to listOf(mapOf("title" to "Release")))
    private val outputs = mapOf("read-feed" to feed, "score" to AutoValue.of(12))

    @Test fun pickedFieldsUseTheSameStepOutputPathsAsARun() {
        val context = requireNotNull(AutoJMESPath.samples(outputs, null))
        val tree = AutoJMESPath.tree("read-feed", feed, context.relative)
        val title = tree.children.single().children.single().children.single().expression
        assertEquals("steps.\"read-feed\".output.result[0].title", title)
        assertEquals("Release", AutoJMESRun.value(AutoJMESParser(title).whole(), context.document).text)
        val score = AutoJMESParser("steps.score.output").whole()
        assertEquals(12, AutoJMESRun.value(score, context.document).count)
    }

    @Test fun quotedFieldNamesPreservePunctuationAndEscapedQuotes() {
        val document = autoObject("a.\"b\"" to "Release")
        val expression = AutoJMESParser("\"a.\\\"b\\\"\"").whole()
        assertEquals("Release", AutoJMESRun.value(expression, document).text)
    }

    @Test(expected = AutoJMESRefusal::class)
    fun unescapedLineBreakInFieldNameIsInvalid() {
        AutoJMESParser("\"a\nb\"").whole()
    }

    @Test fun explicitOutputSourcesStartAtTheSelectedValue() {
        val source = AutoValue.of("{{ steps.read-feed.output.result.0 }}")
        val context = requireNotNull(AutoJMESPath.samples(outputs, source))
        assertEquals(setOf("read-feed"), context.outputs.keys)
        val tree = AutoJMESPath.tree("read-feed", context.outputs.getValue("read-feed"), context.relative)
        assertEquals("@", tree.expression)
        val title = tree.children.single().expression
        assertEquals("title", title)
        assertEquals("Release", AutoJMESRun.value(AutoJMESParser(title).whole(), context.document).text)
        assertNull(AutoJMESPath.samples(outputs, AutoValue.of("{{workflow.input}}")))
        assertNull(AutoJMESPath.samples(outputs, AutoValue.of("{{steps.unknown.output}}")))
    }
}
