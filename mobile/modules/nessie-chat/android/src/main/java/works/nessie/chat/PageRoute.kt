package works.nessie.chat

import android.content.Context
import android.net.Uri
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.TimeZone
import java.util.Date
import java.util.Locale

internal data class PageRoute(val owner: String, val address: String, val team: String, val user: String,
                              val organization: String, val revision: Int)
internal class PageFailure(val code: String) : IOException(code)

internal fun JSONObject.text(name: String) = opt(name) as? String ?: ""
internal fun JSONObject.obj(name: String) = optJSONObject(name) ?: JSONObject()
internal fun JSONObject.rows(name: String): List<JSONObject> = optJSONArray(name)?.rows().orEmpty()
internal fun JSONArray.rows() = (0 until length()).mapNotNull { optJSONObject(it) }
internal val JSONObject.id get() = text("id")
internal fun segment(value: String) = Uri.encode(value).takeUnless { it == "." || it == ".." }.orEmpty()

// The Android host still supports API 24. API timestamps arrive in UTC with optional milliseconds.
internal fun parseTime(raw: String): Date? = runCatching {
    val format = if (raw.contains('.')) "yyyy-MM-dd'T'HH:mm:ss.SSSXXX" else "yyyy-MM-dd'T'HH:mm:ssXXX"
    SimpleDateFormat(format, Locale.ROOT).parse(raw)
}.getOrNull()

internal fun wireTime(date: Date): String = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.ROOT)
    .apply { timeZone = TimeZone.getTimeZone("UTC") }.format(date)

internal class PageCopy private constructor(val locale: Locale, private val data: JSONObject) {
    operator fun invoke(key: String, vararg values: Any): String {
        val text = data.text(key).ifEmpty { key }
        if (values.isEmpty()) return text
        var index = 0
        return token.replace(text) { match ->
            if (match.value == "%%") "%" else {
                val explicit = match.groupValues[1].toIntOrNull()
                values.getOrNull(if (explicit == null) index++ else explicit - 1)?.toString() ?: match.value
            }
        }
    }

    fun date(raw: String): String = runCatching {
        val date = parseTime(raw) ?: return ""
        DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, locale).format(date)
    }.getOrDefault("")

    companion object {
        private val token = Regex("""%%|%(?:(\d+)\$)?(?:lld|@)""")
        fun read(context: Context, language: String?, launch: Boolean): PageCopy {
            val tag = language?.takeIf { it in setOf("en-GB", "en-US", "cs", "de", "es", "fr", "it") } ?: "en-GB"
            val file = if (launch) "launch-$tag" else tag
            val data = context.assets.open("pages/$file.json").bufferedReader().use { JSONObject(it.readText()) }
            return PageCopy(Locale.forLanguageTag(tag), data)
        }
    }
}

internal class PageSession(
    val route: PageRoute,
    val copy: PageCopy,
    val active: () -> Boolean,
    private val request: suspend (String, JSONObject?) -> String,
    private val action: (String, String) -> Unit,
) {
    val uri: Uri = Uri.parse(route.address)
    private var renewing = false
    fun emit(name: String, value: String = "") {
        if (active()) action(name, value)
    }
    fun open(path: String) {
        if (path.startsWith("/") && !path.startsWith("//") && path.none { it == '\\' || it.isISOControl() }) {
            emit("navigate", path)
        }
    }

    suspend fun page(path: String, body: JSONObject? = null): JSONObject {
        try {
            val result = withContext(Dispatchers.IO) {
                val wire = request(path, body)
                if (wire.isBlank() && body != null) JSONObject() else JSONObject(wire)
            }
            if (!active()) throw CancellationException()
            return result
        } catch (error: PageFailure) {
            if (error.code == "HTTP_401" && !renewing) {
                renewing = true
                emit("renew")
            }
            throw error
        }
    }
    suspend fun get(path: String) = page(path).getJSONObject("data")
    suspend fun post(path: String, body: JSONObject) = page(path, body).obj("data")
}
