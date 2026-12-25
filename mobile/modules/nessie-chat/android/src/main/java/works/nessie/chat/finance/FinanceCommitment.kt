package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest

internal object FinanceCommitment {
    fun hash(action: String, command: JSONObject): String {
        val value = JSONObject().put("commitmentVersion", "finance-native-command-v1").put("contractVersion", 1)
            .put("action", action).put("command", command)
        return sha256(canonical(value).toByteArray())
    }

    fun sha256(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes)
        .joinToString("") { "%02x".format(it) }

    // JSON strings follow the shared protocol. A slash is literal, even inside a file or CRM reference.
    private fun quote(value: String) = buildString {
        append('"')
        for (character in value) when (character) {
            '"' -> append("\\\"")
            '\\' -> append("\\\\")
            '\b' -> append("\\b")
            '\u000c' -> append("\\f")
            '\n' -> append("\\n")
            '\r' -> append("\\r")
            '\t' -> append("\\t")
            else -> if (character.code < 32) append("\\u%04x".format(character.code)) else append(character)
        }
        append('"')
    }

    fun canonical(value: Any?): String = when (value) {
        is JSONObject -> value.keys().asSequence().sorted().joinToString(",", "{", "}") { quote(it) + ":" + canonical(value.get(it)) }
        is JSONArray -> (0 until value.length()).joinToString(",", "[", "]") { canonical(value.get(it)) }
        is String -> quote(value)
        is Boolean -> value.toString()
        is Number -> {
            val integer = value.toLong()
            require(integer in -9007199254740991L..9007199254740991L && value.toDouble() == integer.toDouble())
            integer.toString()
        }
        else -> { require(value == null || value == JSONObject.NULL); "null" }
    }

    fun observation(team: String, reference: String): JSONObject {
        val text = java.text.Normalizer.normalize(reference.trim(), java.text.Normalizer.Form.NFC)
        require(text.length in 1..500)
        val json = canonical(JSONArray().put("nessie.finance.observed-reference.v1").put(team).put(text))
        val bytes = MessageDigest.getInstance("SHA-256").digest(json.toByteArray())
        bytes[6] = ((bytes[6].toInt() and 15) or 128).toByte()
        bytes[8] = ((bytes[8].toInt() and 63) or 128).toByte()
        val buffer = java.nio.ByteBuffer.wrap(bytes)
        val key = java.util.UUID(buffer.long, buffer.long)
        return JSONObject().put("kind", "manual").put("sourceKey", key.toString()).put("reference", text).put("attachmentId", JSONObject.NULL)
    }

    fun matches(receipt: JSONObject, action: String, command: JSONObject) =
        receipt.text("ledgerId") == command.text("ledgerId") && receipt.text("key") == command.text("key") &&
            receipt.text("action") == action && receipt.text("inputHash") == hash(action, command) &&
            receipt.text("outcome") == "committed" && receipt.optInt("contractVersion") == 1 &&
            financeId(receipt.id) && financeId(receipt.text("resultId"))
}
