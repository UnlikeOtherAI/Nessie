package works.nessie.chat

import kotlinx.coroutines.awaitCancellation
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

internal const val FAMILY_TEAM = "a0000000-0000-4000-8000-000000000001"
internal const val FAMILY_ORG = "a0000000-0000-4000-8000-000000000003"

/**
 * The family screens against the example server the iOS walk uses
 * (mobile/test/family-native/server.mjs), so both apps are walked over the same family. Start the
 * probe with `--es familyOrigin http://127.0.0.1:<port> --es familyToken parent|tom|mia` after
 * `adb reverse tcp:<port> tcp:<port>`. The token names who is asking, as it does there.
 */
internal class FamilyServer(private val origin: String, private val token: String) {
    val user = "a0000000-0000-4000-8000-0000000000" + mapOf("parent" to "11", "jo" to "12", "tom" to "13", "mia" to "14")
        .getOrDefault(token, "11")

    /** What the app core tells every family screen: a section's first screen, and who is looking. */
    val look = mapOf(
        "familyRoot" to "true", "view" to (mapOf("tom" to "child", "mia" to "young")[token] ?: "grown-up"),
    )

    suspend fun request(options: Map<String, String>, receive: ((PageEvent) -> Unit)?): String {
        // The example server sends no events: a screen reads again when it is shown.
        if (receive != null) awaitCancellation()
        if (options["kind"] != "json") throw PageFailure("HTTP_404")
        val connection = URL(origin + options.getValue("path")).openConnection() as HttpURLConnection
        try {
            connection.requestMethod = options["method"] ?: "GET"
            connection.setRequestProperty("authorization", "Bearer $token")
            // As the app sends it (PageJsonBody): anything but a read says it is JSON, with a body or without.
            if (connection.requestMethod != "GET") {
                connection.doOutput = true
                connection.setRequestProperty("content-type", "application/json")
                connection.outputStream.use { it.write(options["body"].orEmpty().toByteArray()) }
            }
            val status = connection.responseCode
            val text = (if (status < 400) connection.inputStream else connection.errorStream)
                ?.bufferedReader()?.use { it.readText() }.orEmpty()
            if (status >= 400) {
                throw PageFailure("HTTP_$status", runCatching { JSONObject(text).optJSONObject("error") }.getOrNull())
            }
            return text
        } finally {
            connection.disconnect()
        }
    }
}
