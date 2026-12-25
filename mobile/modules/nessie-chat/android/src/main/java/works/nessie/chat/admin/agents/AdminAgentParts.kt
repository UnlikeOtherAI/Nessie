package works.nessie.chat

import android.icu.text.ListFormatter
import android.os.Build
import android.text.format.Formatter
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.platform.LocalContext
import java.text.DateFormat
import java.text.NumberFormat
import java.util.Date
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** Counted sentences, numbers, dates and lists in the reader's language, for the agent screens. */
internal class AdminAgentWords(private val copy: PageCopy) {
    /** The plural form the reader's language asks for, or the general form when that language has no other. */
    fun adminCount(key: String, count: Int, vararg values: Pair<String, Any?>): String {
        val language = copy.locale.language
        val form = when {
            count == 1 || language == "fr" && count == 0 -> "_one"
            language == "cs" && count in 2..4 -> "_few"
            else -> "_other"
        }
        val bindings = if (values.any { it.first == "count" }) values else arrayOf(*values, "count" to number(count))
        for (tail in listOf(form, "_other", "")) {
            val words = copy.text("Admin", key + tail, *bindings)
            if (words != key + tail) return words
        }
        return key
    }

    fun number(value: Number): String = NumberFormat.getInstance(copy.locale).format(value)

    fun date(raw: String): String = copy.date(raw)

    fun date(moment: Date): String =
        DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, copy.locale).format(moment)

    fun day(raw: String): String =
        parseTime(raw)?.let { DateFormat.getDateInstance(DateFormat.MEDIUM, copy.locale).format(it) }.orEmpty()

    fun list(words: List<String>): String = when {
        words.isEmpty() -> ""
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O -> ListFormatter.getInstance(copy.locale).format(words)
        else -> words.joinToString(", ")
    }
}

internal val AdminSession.agentWords: AdminAgentWords get() = AdminAgentWords(page.copy)

internal fun agentJoined(vararg parts: String?, separator: String = " · "): String =
    parts.filterNot { it.isNullOrEmpty() }.joinToString(separator)

@Composable
internal fun agentBytes(count: Long): String = Formatter.formatShortFileSize(LocalContext.current, count)

/** Texts of a list the API sends, without the holes. */
internal fun JSONObject.agentTexts(name: String): List<String> {
    val values = optJSONArray(name) ?: return emptyList()
    return (0 until values.length()).mapNotNull { values.opt(it) as? String }
}

internal fun JSONObject.agentWhole(name: String): Int = (opt(name) as? Number)?.toInt() ?: 0
internal fun JSONObject.agentHolds(name: String): Boolean = has(name) && !isNull(name)

/** The body of a write. A null value goes out as JSON null; a list and a map go out as themselves. */
internal fun agentBody(vararg values: Pair<String, Any?>): JSONObject = JSONObject().apply {
    for ((name, value) in values) put(name, agentWire(value))
}

private fun agentWire(value: Any?): Any = when (value) {
    null -> JSONObject.NULL
    is Map<*, *> -> JSONObject().apply { for ((name, inner) in value) put(name.toString(), agentWire(inner)) }
    is Collection<*> -> JSONArray().apply { for (inner in value) put(agentWire(inner)) }
    else -> value
}

/** Addresses of the agent API. */
internal object AdminAgentPath {
    fun agent(id: String, tail: String = ""): String = "/api/v1/agents/" + segment(id) + tail

    /** The path with the parameters that have a value. */
    fun query(path: String, vararg values: Pair<String, String>): String {
        val given = values.filter { it.second.isNotEmpty() }
            .joinToString("&") { adminQuery(it.first) + "=" + adminQuery(it.second) }
        if (given.isEmpty()) return path
        return path + (if ('?' in path) "&" else "?") + given
    }
}

/** The status an answer refused with, or 0 when there was no answer. */
internal val Throwable.agentStatus: Int
    get() = (this as? PageFailure)?.code?.removePrefix("HTTP_")?.toIntOrNull() ?: 0
internal val Throwable.agentCode: String
    get() = (this as? PageFailure)?.detail?.obj("error")?.text("code").orEmpty()
internal val Throwable.agentDetails: JSONObject
    get() = (this as? PageFailure)?.detail?.obj("error")?.obj("details") ?: JSONObject()

/** One write at a time for a screen, with what went wrong. Raising `version` reads the screen again. */
internal class AdminAgentActions(private val session: AdminSession, private val scope: CoroutineScope) {
    var busy by mutableStateOf<String?>(null)
        private set
    var failed by mutableStateOf<String?>(null)
        private set
    var problem by mutableStateOf<String?>(null)
        private set
    var refusal by mutableStateOf<Throwable?>(null)
        private set
    var version by mutableIntStateOf(0)
        private set

    fun refresh() { version++ }

    fun clear() {
        failed = null
        problem = null
        refusal = null
    }

    fun fail(id: String, words: String) {
        failed = id
        problem = words
    }

    fun run(id: String, fallback: String? = null, work: suspend () -> Unit) {
        if (busy != null) return
        busy = id
        clear()
        scope.launch {
            try {
                work()
            } catch (gone: CancellationException) {
                throw gone
            } catch (error: Exception) {
                refusal = error
                fail(id, session.errorMessage(error, fallback))
            } finally {
                busy = null
            }
        }
    }
}

@Composable
internal fun rememberAdminAgentActions(session: AdminSession): AdminAgentActions {
    val scope = rememberCoroutineScope()
    return remember(session, scope) { AdminAgentActions(session, scope) }
}

/** What the last write ran into, wherever on the screen it belongs. */
@Composable
internal fun AdminAgentProblem(actions: AdminAgentActions, only: String? = null) {
    val problem = actions.problem ?: return
    if (only == null || only == actions.failed) {
        AdminAgentNote(problem, tone = NessieTone.Danger, onDismiss = { actions.clear() })
    }
}

private const val GONE = "agentGone"

/** Reads one address and draws its whole answer. Keeps what it had while it reads again. */
@Composable
internal fun AdminAgentLoad(
    session: AdminSession,
    path: String,
    version: Int = 0,
    /** Seconds between quiet reads, for what changes by itself. */
    poll: Int? = null,
    failure: String? = null,
    /** Says what a refusal means, where its code says more than its words. */
    explain: ((PageFailure) -> String)? = null,
    /** Draws nothing until there is an answer, for a part the screen can do without. */
    quiet: Boolean = false,
    /** What to say when there is no such thing, or not for this reader. */
    missing: String? = null,
    content: @Composable (JSONObject) -> Unit,
) {
    var attempt by remember(path) { mutableIntStateOf(0) }
    var said by remember(path) { mutableStateOf<String?>(null) }
    val presented = LocalPagePresented.current
    if (poll != null) {
        LaunchedEffect(path, presented) {
            while (presented) {
                delay(poll * 1000L)
                attempt++
            }
        }
    }
    val read = readPage(path, version + attempt) {
        try {
            session.envelope(path)
        } catch (error: PageFailure) {
            said = explain?.invoke(error)
            if (missing == null || error.agentStatus != 404) throw error
            JSONObject().put(GONE, true)
        }
    }
    val value = read.value
    when {
        value != null && missing != null && value.optBoolean(GONE) -> NessieEmptyState(missing)
        value != null -> content(value)
        quiet -> Unit
        read.failed -> NessieErrorState(
            said ?: failure ?: session.adminText("common.forms.actionFailed"), layout = NessieStateLayout.Inline,
            onRetry = { attempt++ },
        )
        else -> NessieSkeleton(count = 3)
    }
}

/** A page of rows and where the next one starts. */
internal class AdminAgentSlice(val rows: List<JSONObject>, val next: String) {
    companion object {
        /** The two shapes the API pages with: rows in `data`, or in `data.items` with the cursor beside them. */
        fun of(answer: JSONObject): AdminAgentSlice {
            val data = answer.obj("data")
            val rows = answer.optJSONArray("data")?.rows() ?: data.rows("items")
            val meta = answer.obj("meta")
            val more = meta.opt("hasMore") != false && data.opt("hasMore") != false
            val next = meta.text("nextCursor").ifEmpty { data.text("nextCursor") }
            return AdminAgentSlice(rows, if (more) next else "")
        }
    }
}

/** A list that grows a page at a time. */
@Composable
internal fun AdminAgentFeed(
    session: AdminSession,
    /** The address without its cursor. */
    path: String,
    version: Int = 0,
    failure: String? = null,
    /** Says what a refusal means, where its code says more than its words. */
    explain: ((PageFailure) -> String)? = null,
    slice: (JSONObject) -> AdminAgentSlice = AdminAgentSlice::of,
    content: @Composable ColumnScope.(List<JSONObject>) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val refused = failure ?: session.adminText("common.forms.actionFailed")
    var attempt by remember(path) { mutableIntStateOf(0) }
    var said by remember(path) { mutableStateOf<String?>(null) }
    var further by remember(path) { mutableStateOf<List<JSONObject>>(emptyList()) }
    var next by remember(path) { mutableStateOf<String?>(null) }
    var paging by remember(path) { mutableStateOf<NessiePagingState>(NessiePagingState.More) }
    val read = readPage(path, version + attempt) {
        try {
            session.envelope(path)
        } catch (error: PageFailure) {
            said = explain?.invoke(error)
            throw error
        }
    }
    val value = read.value
    val first = remember(value) { value?.let(slice) }
    LaunchedEffect(value) {
        further = emptyList()
        next = null
        paging = NessiePagingState.More
    }
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
        when {
            first != null -> {
                val rows = remember(first, further) {
                    val known = first.rows.map { it.id }.toSet()
                    first.rows + further.filter { it.id.isEmpty() || it.id !in known }
                }
                content(rows)
                val cursor = next ?: first.next
                if (cursor.isNotEmpty()) NessieLoadMore(paging, onClick = {
                    if (paging != NessiePagingState.Loading) {
                        paging = NessiePagingState.Loading
                        scope.launch {
                            paging = try {
                                val page = slice(session.envelope(AdminAgentPath.query(path, "cursor" to cursor)))
                                further = further + page.rows
                                next = page.next
                                NessiePagingState.More
                            } catch (gone: CancellationException) {
                                throw gone
                            } catch (error: Exception) {
                                NessiePagingState.Failed(
                                    (error as? PageFailure)?.let { explain?.invoke(it) }
                                        ?: session.errorMessage(error, refused),
                                )
                            }
                        }
                    }
                })
            }
            read.failed -> NessieErrorState(said ?: refused, layout = NessieStateLayout.Inline, onRetry = { attempt++ })
            else -> NessieSkeleton(count = 5)
        }
    }
}

/** An agent's own picture, or null when it has none or the reader may not see it. */
@Composable
internal fun adminAgentPicture(session: AdminSession, attachment: String): Painter? {
    val cache = LocalTranscriptPictures.current ?: rememberPictures(session.page)
    val paths = if (attachment.isEmpty()) emptyList() else listOf("/api/attachments/" + segment(attachment))
    return menuPicture(rememberPersonPicture(cache, paths))
}

/** A list row led by an agent's picture. */
@Composable
internal fun AdminAgentRow(
    session: AdminSession,
    name: String,
    modifier: Modifier = Modifier,
    attachment: String = "",
    subtitle: String? = null,
    meta: String? = null,
    subtitleLines: Int = 3,
    accessory: NessieRowAccessory? = NessieRowAccessory.Chevron,
    onClick: (() -> Unit)? = null,
) {
    NessieListRow(
        name, modifier, subtitle = subtitle, meta = meta,
        leading = NessieRowLeading.Avatar(
            name, image = adminAgentPicture(session, attachment), icon = NessieIconName.Bot,
            shape = NessieAvatarShape.Tile,
        ),
        accessory = accessory, subtitleLines = subtitleLines, onClick = onClick,
    )
}
