package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class OpenAiProtocolTest {
    @Test fun readsTheWordsOfEitherSide() {
        assertEquals(OpenAiEvent.Started, openAiEvent("""{"type":"session.started","session":{"id":"s"}}"""))
        assertEquals(OpenAiEvent.Heard("Ahoj", false),
            openAiEvent("""{"type":"session.input_transcript.delta","delta":"Ahoj"}"""))
        assertEquals(OpenAiEvent.Heard("Ahoj", true),
            openAiEvent("""{"type":"session.input_transcript.delta","text":"Ahoj","final":true}"""))
        assertEquals(OpenAiEvent.Heard("Ahoj světe", true),
            openAiEvent("""{"type":"session.input_transcript.completed","transcript":"Ahoj světe"}"""))
        assertNull(openAiEvent("""{"type":"session.input_transcript.delta","delta":""}"""))
        assertEquals(OpenAiEvent.Said("Hi", false),
            openAiEvent("""{"type":"session.output_transcript.delta","delta":"Hi"}"""))
        assertEquals(OpenAiEvent.Said("", true), openAiEvent("""{"type":"session.output_transcript.done"}"""))
    }

    @Test fun findsTheHandOverInAnyOfItsThreePlaces() {
        val type = "\"type\":\"session.delegation.created\""
        assertEquals(OpenAiEvent.Delegation("a"), openAiEvent("""{$type,"delegation":{"id":"a"},"id":"c"}"""))
        assertEquals(OpenAiEvent.Delegation("b"), openAiEvent("""{$type,"delegation_id":"b","id":"c"}"""))
        assertEquals(OpenAiEvent.Delegation("c"), openAiEvent("""{$type,"id":"c"}"""))
        assertNull(openAiEvent("{$type}"))
    }

    @Test fun readsSecondsAndNothingElseAsUsage() {
        val type = "\"type\":\"session.usage.updated\""
        assertEquals(OpenAiEvent.Usage(12.5, 3.0),
            openAiEvent("""{$type,"usage":{"active_seconds":12.5,"standby_seconds":3}}"""))
        assertEquals(OpenAiEvent.Usage(0.0, null), openAiEvent("""{$type,"seconds":0}"""))
        assertEquals(OpenAiEvent.Usage(7.0, null),
            openAiEvent("""{$type,"active_seconds":-1,"seconds":true,"total_seconds":7}"""))
    }

    @Test fun passesOverWhatItDoesNotRead() {
        assertEquals(OpenAiEvent.Closed, openAiEvent("""{"type":"session.closed"}"""))
        for (raw in listOf("""{"type":"error","error":{"message":"v=0"}}""", """{"type":"new"}""", "[]", "words")) {
            assertNull(raw, openAiEvent(raw))
        }
    }

    @Test fun writesTheFramesOpenAiExpects() {
        val answer = JSONObject(checkNotNull(openAiCommentary(" Done. ", "d")))
        assertEquals("session.commentary.append", answer.getString("type"))
        assertEquals("Done.", answer.getJSONObject("item").getString("content"))
        assertEquals("d", answer.getJSONObject("item").getString("delegation_id"))
        val farewell = JSONObject(checkNotNull(openAiCommentary("Bye"))).getJSONObject("item")
        assertEquals(false, farewell.has("delegation_id"))
        assertNull(openAiCommentary("  "))
        assertEquals("session.input_audio.mute", JSONObject(openAiMute(true)).getString("type"))
        assertEquals("session.input_audio.unmute", JSONObject(openAiMute(false)).getString("type"))
        assertEquals("session.close", JSONObject(openAiClose()).getString("type"))
    }

    private fun CallTranscript.said() = (0 until lines.length()).map {
        lines.getJSONObject(it).run { "${getString("speaker")}: ${getString("text")}" }
    }

    @Test fun aTurnEachWayIsTwoLines() {
        val record = CallTranscript()
        var closed = 0
        fun take(event: OpenAiEvent) = record.record(event, 10) { closed++ }
        assertEquals(false, take(OpenAiEvent.Heard("What is", false)))
        assertEquals("user", record.speaking)
        assertEquals(0, closed)
        take(OpenAiEvent.Heard("What is new?", true))
        assertEquals(true, take(OpenAiEvent.Said("Two", false)))
        assertEquals(false, take(OpenAiEvent.Said("", true)))
        assertEquals(listOf("user: What is new?", "assistant: Two"), record.said())
        assertEquals(2, closed)
        assertNull(take(OpenAiEvent.Usage(1.0, null)))
    }

    @Test fun talkingOverAnAnswerKeepsWhatWasSaidOfIt() {
        val record = CallTranscript()
        val sent = mutableListOf<List<String>>()
        fun take(event: OpenAiEvent) = record.record(event, 10) { sent.add(record.said()) }
        take(OpenAiEvent.Said("The first", false))
        assertEquals(false, take(OpenAiEvent.Heard("Stop", false)))
        // The new words are not in what is sent: they are not finished, and a sent line is never sent again.
        assertEquals(listOf(listOf("assistant: The first")), sent)
        take(OpenAiEvent.Said("Right", false))
        assertEquals(listOf("assistant: The first", "user: Stop"), sent.last())
    }

    @Test fun aHandOverClosesTheRequestFirst() {
        val record = CallTranscript()
        val sent = mutableListOf<List<String>>()
        record.record(OpenAiEvent.Heard("Book it", false), 1) { sent.add(record.said()) }
        record.record(OpenAiEvent.Delegation("d"), 2) { sent.add(record.said()) }
        assertEquals(listOf(listOf("user: Book it")), sent)
        assertEquals("", record.speaking)
    }

    @Test fun aLongTurnThatRanOverIsNotReplaced() {
        val record = CallTranscript()
        record.append("user", "a".repeat(3999), 0)
        record.append("user", "bb", 0)
        record.replace("user", "a".repeat(3999) + "bb", 0)
        assertEquals(listOf(3999, 2), (0..1).map { record.lines.getJSONObject(it).getString("text").length })
    }
}
