package works.nessie.chat

import android.content.Context
import android.content.res.AssetManager
import android.net.Uri
import android.util.JsonReader
import android.util.LruCache
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.trySendBlocking
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.flow.takeWhile
import kotlinx.coroutines.withContext
import kotlin.coroutines.AbstractCoroutineContextElement
import kotlin.coroutines.CoroutineContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.TimeZone
import java.util.Date
import java.util.Locale

internal data class PageRoute(val owner: String, val address: String, val team: String, val user: String,
    val organization: String, val revision: Int, val generation: String = "", val origin: String = "",
    val messageLinkEntry: String = "", val teams: List<JSONObject> = emptyList(),
    val accounts: List<JSONObject> = emptyList(),
    val adminOrigin: String = origin, val teamGoogleReviewURL: String? = null, val highlightMessageId: String = "",
    val nativeBrowserClientId: String? = null, val intent: String? = null) {
    // Finance settings live under /admin but render from the Finance API.
    val isAdminPage: Boolean
        get() {
            val clean = address.substringBefore('?').substringBefore('#')
            if (clean == "/admin/finance" || clean.startsWith("/admin/finance/")) return false
            return clean == "/admin" || clean.startsWith("/admin/") ||
                clean == "/settings" || clean.startsWith("/settings/")
        }
}
/** The route a grant describes. What the page was told after an earlier grant stays with it. */
internal fun pageRoute(data: Map<String, String>, origin: String, revision: Int, previous: PageRoute?): PageRoute {
    val path = data.getValue("path")
    return PageRoute(data.getValue("owner"), path, data.getValue("teamId"), data.getValue("userId"),
        data.getValue("organizationId"), revision, data.getValue("generation"), origin,
        data["messageLinkEntry"].orEmpty(),
        runCatching { JSONArray(data["teams"] ?: "[]").rows() }.getOrDefault(emptyList()),
        previous?.accounts.orEmpty(), data["adminOrigin"] ?: origin, data["teamGoogleReviewURL"],
        data["highlightMessageId"].orEmpty(), data["nativeBrowserClientId"], data["intent"])
}
/** The app's own session (modules/nessie-session). */
interface PageSessionAuthority {
    fun issued(bearer: String): Boolean
    /** A newer bearer for the same person and team, or null. */
    suspend fun renew(rejected: String): String?
}
object PageSessionSource {
    @Volatile var authority: PageSessionAuthority? = null
    internal fun of(bearer: String): PageSessionAuthority? = authority?.takeIf { it.issued(bearer) }
}
/** [settled] when the app's own session already answered a refused bearer, so it is not asked again. */
internal class PageFailure(val code: String, val detail: JSONObject? = null, val settled: Boolean = false) :
    IOException(code) {
    val details get() = detail?.optJSONObject("details")
}
internal data class PageReadMode(val cacheOnly: Boolean = false, val forceNetwork: Boolean = false) :
    AbstractCoroutineContextElement(Key) {
    companion object Key : CoroutineContext.Key<PageReadMode>
}
internal data class PageEvent(val name: String, val cursor: String, val data: String)

internal const val UPLOAD_PROGRESS = "upload.progress"
internal typealias PageRequest = suspend (Map<String, String>, ((PageEvent) -> Unit)?) -> String

internal fun JSONObject.text(name: String) = opt(name) as? String ?: ""
/** A document can be readable even without access to its agent or project's settings. */
internal fun JSONObject.permitsTeamSection(team: String, section: String): Boolean =
    text("teamId") == team && text("teamInterface") != "family" &&
        (isNull("allowedSections") || section in cardStrings("allowedSections"))
internal fun JSONObject.obj(name: String) = optJSONObject(name) ?: JSONObject()
internal fun JSONObject.rows(name: String): List<JSONObject> = optJSONArray(name)?.rows().orEmpty()
internal fun JSONArray.rows() = (0 until length()).mapNotNull { optJSONObject(it) }
internal val JSONObject.id get() = text("id")
internal fun segment(value: String) = Uri.encode(value).takeUnless { it == "." || it == ".." }.orEmpty()

// The Android host still supports API 24. API timestamps arrive in UTC with optional milliseconds.
private val parseTimeFractional = object : ThreadLocal<SimpleDateFormat>() {
    override fun initialValue() = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.ROOT)
}
private val parseTimeWhole = object : ThreadLocal<SimpleDateFormat>() {
    override fun initialValue() = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX", Locale.ROOT)
}
private val wireTimeFormat = object : ThreadLocal<SimpleDateFormat>() {
    override fun initialValue() = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.ROOT)
        .apply { timeZone = TimeZone.getTimeZone("UTC") }
}

internal fun parseTime(raw: String): Date? = if (raw.isEmpty()) null else runCatching {
    (if (raw.contains('.')) parseTimeFractional else parseTimeWhole).get()!!.parse(raw)
}.getOrNull()

internal fun wireTime(date: Date): String = wireTimeFormat.get()!!.format(date)

internal class PageCopy private constructor(
    val locale: Locale,
    private val core: Map<String, String>,
    val launch: Boolean,
    private val assets: AssetManager?,
    private val tag: String,
) {
    private val tableLock = Any()
    private val tables = object : LruCache<String, Map<String, String>>(MAX_CACHED_TABLES) {}

    private fun tableData(table: String): Map<String, String> {
        val manager = assets
        if (launch || manager == null) return emptyMap()
        synchronized(tableLock) { tables.get(table) }?.let { return it }
        val loaded = runCatching {
            manager.open("pages/$tag/$table.json").use(::readStringMap)
        }.getOrDefault(emptyMap())
        synchronized(tableLock) { tables.put(table, loaded) }
        return loaded
    }

    internal fun evictTables() {
        synchronized(tableLock) { tables.evictAll() }
    }

    fun text(table: String, key: String, vararg values: Pair<String, Any?>): String {
        val raw = if (table == "NativeChat") {
            core[key]
        } else {
            tableData(table)[key] ?: core["$table:$key"]
        }
        val label = raw?.takeIf { it.isNotEmpty() } ?: key
        if (values.isEmpty()) return label
        val bindings = values.toMap()
        return substitution.replace(label) { bindings[it.groupValues[1]]?.toString() ?: it.value }
    }

    operator fun invoke(key: String, vararg values: Any): String {
        val resolved = core[key] ?: run {
            val split = key.indexOf(':')
            if (split > 0 && key[0].isUpperCase()) tableData(key.substring(0, split))[key.substring(split + 1)]
            else null
        }
        val text = resolved?.takeIf { it.isNotEmpty() } ?: key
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

    /** The hour alone, where the day is already said above, as in a conversation. */
    fun clock(raw: String): String =
        parseTime(raw)?.let { DateFormat.getTimeInstance(DateFormat.SHORT, locale).format(it) }.orEmpty()

    companion object {
        private const val MAX_CACHED_TABLES = 6
        private val substitution = Regex("""\{\{\s*([\w.-]+)\s*(?:,\s*number\s*)?\}\}""")
        private val token = Regex("""%%|%(?:(\d+)\$)?(?:lld|@)""")
        @Volatile private var last: PageCopy? = null
        @Volatile private var lastLaunch: PageCopy? = null
        /** The languages the apps speak, in the order of the web's list. */
        val languages = listOf("en-GB", "en-US", "cs", "de", "fr", "it", "es")
        private fun languageTag(language: String?) = language?.takeIf { it in languages } ?: "en-GB"

        private fun readStringMap(stream: java.io.InputStream): Map<String, String> {
            val map = HashMap<String, String>()
            JsonReader(stream.bufferedReader(Charsets.UTF_8)).use { reader ->
                reader.beginObject()
                while (reader.hasNext()) {
                    val name = reader.nextName()
                    if (reader.peek() == android.util.JsonToken.STRING) map[name] = reader.nextString()
                    else reader.skipValue()
                }
                reader.endObject()
            }
            return map
        }

        // The first composition of a newly mounted owner can reuse already parsed
        // copy immediately. This lookup must never open the assets on the UI thread.
        fun cached(language: String?, launch: Boolean): PageCopy? =
            (if (launch) lastLaunch else last)?.takeIf { it.locale.toLanguageTag() == languageTag(language) }

        fun read(context: Context, language: String?, launch: Boolean): PageCopy {
            cached(language, launch)?.let { return it }
            val tag = languageTag(language)
            val assets = context.applicationContext.assets
            val assetPath = if (launch) "pages/launch-$tag.json" else "pages/$tag/core.json"
            val data = assets.open(assetPath).use(::readStringMap)
            return PageCopy(Locale.forLanguageTag(tag), data, launch, assets, tag).also {
                if (launch) lastLaunch = it else last = it
            }
        }

        fun trimMemory(evictCore: Boolean = false) {
            last?.evictTables()
            if (evictCore) {
                last = null
                lastLaunch = null
            }
        }
    }
}

internal const val RENEWAL_TIMEOUT_MS = 12_000L

/** Coalesce simultaneous 401s, but allow Retry after a lost bridge event. */
internal class RenewalWindow {
    private var requestedAt: Long? = null

    @Synchronized fun acquire(nowNanos: Long): Boolean {
        val previous = requestedAt
        if (previous != null && nowNanos - previous < RENEWAL_TIMEOUT_MS * 1_000_000) return false
        requestedAt = nowNanos
        return true
    }
}

/** A session for work that outlives the page it started on, until released or the sign-in or team ends. */
internal class KeptPage(val session: PageSession, val release: () -> Unit)

internal class PageSession(
    val route: PageRoute,
    val copy: PageCopy,
    val active: () -> Boolean,
    private val request: PageRequest,
    private val keeper: (() -> KeptPage?)? = null,
    private val action: (String, String) -> Unit,
) {
    fun keep(): KeptPage? = keeper?.invoke()

    val uri: Uri = Uri.parse(route.address)
    private val renewal = RenewalWindow()
    fun emit(name: String, value: String = "") {
        if (active()) action(name, value)
    }
    /** This session with a say over where a page asks to go: true keeps the person where they are. */
    fun intercepting(stays: (String) -> Boolean): PageSession =
        PageSession(route, copy, active, request, keeper) { name, value ->
            if (name != "navigate" || !stays(value)) action(name, value)
        }
    fun open(path: String) {
        if (path.startsWith("/") && !path.startsWith("//") && path.none { it == '\\' || it.isISOControl() }) {
            emit("navigate", path)
        }
    }
    /** A web address in what somebody wrote: the app's own pages open here, any other in the browser. */
    fun follow(url: String): Boolean {
        if (cardExternalUrl(url) == null) return false
        emit("follow", url)
        return true
    }

    private suspend fun perform(
        options: Map<String, String>, received: ((String) -> Unit)? = null, receive: ((PageEvent) -> Unit)? = null,
    ): String {
        try {
            if (!active()) throw CancellationException()
            val result = withContext(Dispatchers.IO) { request(options, receive).also { received?.invoke(it) } }
            if (!active()) throw CancellationException()
            return result
        } catch (error: PageFailure) {
            if (!active()) throw CancellationException()
            if (error.code == "HTTP_401" && !error.settled && renewal.acquire(System.nanoTime())) {
                emit("renew", route.revision.toString())
            }
            throw error
        }
    }

    val cacheScope: String
        get() = ReadScopes.of(route)

    val allowsDeltaCache: Boolean
        get() = !route.isAdminPage && !NativeDeltaHttp.isExcludedAddress(route.address)

    fun cachedRecord(path: String, method: String = "GET", bodyJson: String? = null): NativeReadCache.Record? =
        if (allowsDeltaCache) NativeReadCache.shared.record(cacheScope, path, method, bodyJson) else null

    fun syncAt(path: String): String? =
        if (allowsDeltaCache) NativeReadCache.shared.syncAt(cacheScope, path) else null

    suspend fun exchange(
        path: String, method: String = "GET", body: Any? = null, ifMatch: String? = null,
    ): JSONObject {
        require(method in setOf("GET", "POST", "PATCH", "PUT", "DELETE"))
        val readMode = currentCoroutineContext()[PageReadMode]
        val options = mutableMapOf("kind" to "json", "path" to path, "method" to method)
        if (body != null) options["body"] = body.toString()
        if (!ifMatch.isNullOrEmpty()) options["ifMatch"] = ifMatch
        if (readMode?.cacheOnly == true) options["cacheMode"] = "cache-only"
        else if (readMode?.forceNetwork == true) options["cacheMode"] = "force-network"
        if (method != "GET" && !NativeReadCache.isReadOnlyPost(path, method)) {
            PageReadCache.noteMutation(route.generation)
            NativeReadCache.shared.noteMutation(route.generation)
        }
        val wire = perform(options)
        return withContext(Dispatchers.Default) {
            (if (wire.isBlank()) JSONObject() else JSONObject(wire)).also { AgentDisplayName.relabel(it, path, copy) }
        }
    }

    suspend fun pageConditional(path: String, ifNoneMatch: String?): JSONObject? {
        val options = mutableMapOf("kind" to "json", "path" to path, "method" to "GET", "trackEtag" to "1")
        if (!ifNoneMatch.isNullOrEmpty()) options["ifNoneMatch"] = ifNoneMatch
        val wire = perform(options)
        if (wire == NativeDeltaHttp.NOT_MODIFIED_SENTINEL) return null
        return withContext(Dispatchers.Default) {
            (if (wire.isBlank()) JSONObject() else JSONObject(wire)).also { AgentDisplayName.relabel(it, path, copy) }
        }
    }

    /** A write the server applies only while the record is still at [revision]. Answers its `data`. */
    suspend fun fenced(path: String, method: String, body: JSONObject, revision: Int): JSONObject =
        exchange(path, method, body, ifMatch = "\"$revision\"").getJSONObject("data")

    suspend fun page(path: String, body: JSONObject? = null) =
        exchange(path, if (body == null) "GET" else "POST", body)
    suspend fun get(path: String) = page(path).getJSONObject("data")
    suspend fun post(path: String, body: JSONObject) = page(path, body).obj("data")
    suspend fun upload(
        uri: String, name: String, mimeType: String, path: String = "/api/v1/knowledge/uploads", maxBytes: Long = Long.MAX_VALUE,
        method: String = "POST", fields: Map<String, String> = emptyMap(),
        size: Long = -1, progress: ((Float) -> Unit)? = null,
    ): JSONObject {
        require(method == "POST" || method == "PUT")
        val options = mutableMapOf("kind" to "upload", "path" to path, "method" to method, "uri" to uri,
            "name" to name, "mimeType" to mimeType, "maxBytes" to maxBytes.toString())
        if (fields.isNotEmpty()) options["fields"] = JSONObject(fields).toString()
        if (size > 0) options["size"] = size.toString()
        val wire = if (progress == null) perform(options) else perform(options) { event ->
            if (event.name == UPLOAD_PROGRESS) progress(event.data.toFloat())
        }
        return JSONObject(wire).getJSONObject("data")
    }
    suspend fun download(path: String, name: String, maxBytes: Long = Long.MAX_VALUE) =
        perform(mapOf("kind" to "download", "path" to path, "method" to "GET", "name" to name, "maxBytes" to maxBytes.toString()))
    suspend fun <T> previewAttachment(
        path: String, cache: File, maxBytes: Long, payload: JSONObject? = null, useFile: suspend (File) -> T,
    ): T {
        var file: File? = null
        try {
            val request = mutableMapOf("kind" to "attachmentPreview", "path" to path, "method" to "GET",
                "maxBytes" to maxBytes.toString())
            if (payload != null) {
                request["method"] = "POST"
                request["body"] = payload.toString()
            }
            perform(request, received = { file = pageCacheFile(it, cache) })
            val result = useFile(checkNotNull(file))
            currentCoroutineContext().ensureActive()
            if (!active()) throw CancellationException()
            return result
        } finally {
            file?.delete()
        }
    }
    suspend fun avatar(path: String) =
        perform(mapOf("kind" to "avatar", "path" to path, "method" to "GET"))

    suspend fun render(action: String, vararg args: Any): Any = withContext(Dispatchers.Default) {
        val result = perform(mapOf("kind" to "render", "action" to action, "args" to JSONArray(args.toList()).toString()))
        JSONObject(result).opt("value") ?: throw PageFailure("RENDER_FAILED")
    }

    /** The person's activity, and one [dashboard]'s while it is on screen. */
    suspend fun inboxActivity(dashboard: String? = null, signal: (String) -> Unit) {
        val options = mapOf("kind" to "inboxActivity", "path" to "/api/v1/messaging/activity", "method" to "GET")
        perform(if (dashboard == null) options else options + ("dashboard" to dashboard)) {
            if (active() && it.name != SESSION_CHANGED) signal(it.name)
        }
    }

    /** A cloud browser's frames until the socket ends. A gesture goes out through [BrowserCanvasSockets]. */
    suspend fun browserCanvas(path: String, event: (String, String) -> Unit) {
        perform(mapOf("kind" to "browserCanvas", "path" to path, "method" to "GET")) {
            if (active()) event(it.name, it.data)
        }
    }

    fun events(path: String, after: String = "", body: JSONObject? = null): Flow<PageEvent> = channelFlow {
        val options = mutableMapOf("kind" to "stream", "path" to path, "method" to "GET", "after" to after)
        if (body != null) {
            options["method"] = "POST"
            options["body"] = body.toString()
        }
        perform(options) {
            if (active()) trySendBlocking(it)
        }
    }.takeWhile { active() }
}

internal fun pageCacheFile(value: String, cache: File): File {
    val uri = Uri.parse(value)
    require(uri.scheme == "file")
    return File(requireNotNull(uri.path)).canonicalFile.also { require(it.parentFile == cache.canonicalFile) }
}
