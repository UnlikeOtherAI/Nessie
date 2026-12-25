package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class MailPlainTest {
    private fun draft(body: String) = MailDraftFields(JSONObject().put("body", body))

    @Test fun plainSendsWhatWasTyped() {
        val draft = draft("Hello \\*there\\*\n1\\. one")
        draft.format(false)
        assertEquals("Hello *there*\n1. one", draft.payload("gmail").getString("body"))
        assertEquals("plain", draft.payload("gmail").getString("format"))
    }

    @Test fun turningPlainOffAgainKeepsTheFormatting() {
        val draft = draft("**Hi** ![Logo](https://example.com/logo.png)")
        draft.format(false)
        assertEquals("Hi ![Logo](https://example.com/logo.png)", draft.body)
        draft.format(true)
        assertEquals("**Hi** ![Logo](https://example.com/logo.png)", draft.body)
        draft.format(false)
        draft.body = "- *new*"
        draft.format(true)
        assertEquals("\\- \\*new\\*", draft.body)
    }

    @Test fun dictatedWordsReadAsTheyWereSpoken() {
        val draft = draft("a")
        draft.append("b * c")
        assertEquals("a b \\* c", draft.body)
    }
}
