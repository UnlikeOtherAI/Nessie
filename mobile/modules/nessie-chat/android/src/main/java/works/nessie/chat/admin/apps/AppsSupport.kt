package works.nessie.chat

import android.text.format.DateUtils
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import java.text.DateFormat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

internal fun JSONObject.appsText(name: String): String? = text(name).takeIf(String::isNotEmpty)
internal fun JSONObject.appsBool(name: String): Boolean? = opt(name) as? Boolean
internal fun JSONObject.appsStrings(name: String): List<String> = optJSONArray(name)?.appsStrings().orEmpty()
internal fun JSONArray.appsStrings(): List<String> =
    (0 until length()).mapNotNull { (opt(it) as? String)?.takeIf(String::isNotEmpty) }
internal fun appsArray(values: Iterable<Any?>): JSONArray =
    JSONArray().also { array -> values.forEach { array.put(it) } }
internal fun appsBody(vararg pairs: Pair<String, Any?>): JSONObject =
    JSONObject().also { body -> pairs.forEach { (name, value) -> body.put(name, value ?: JSONObject.NULL) } }

/** The server's own sentence for a refusal. A failure's detail is the answer's `error` object. */
internal fun AdminSession.appsError(error: Throwable, fallback: String? = null): String {
    if (error is CancellationException) throw error
    val said = (error as? PageFailure)?.detail?.text("message").orEmpty()
    return said.ifEmpty { fallback ?: adminText("common.forms.actionFailed") }
}

/** The server's code for a refusal, or nothing when it gave none. */
internal val Throwable.appsCode: String get() = (this as? PageFailure)?.detail?.text("code").orEmpty()

/** The plural form of a key, chosen as English chooses it. */
internal fun AdminSession.adminPlural(key: String, count: Int, vararg values: Pair<String, Any?>): String =
    adminText(key + if (count == 1) "_one" else "_other", *values, "count" to count)

internal fun appsJoin(vararg parts: String?): String = parts.filterNot { it.isNullOrEmpty() }.joinToString(" · ")

internal data class AppsConnectionState(val label: String, val sentence: String, val tone: NessieTone)

/** The words everything connected is described in, and the tone they carry. */
internal fun AdminSession.appsConnectionState(status: String): AppsConnectionState {
    val known = listOf(
        "active", "connected", "connecting", "disabled", "disconnected", "error", "expired",
        "needs_reauthorization", "paused", "pending_setup",
    )
    val value = if (status in known) status else "error"
    val tone = when (value) {
        "active", "connected" -> NessieTone.Success
        "connecting", "pending_setup" -> NessieTone.Accent
        "error" -> NessieTone.Danger
        "expired", "needs_reauthorization" -> NessieTone.Warning
        else -> NessieTone.Neutral
    }
    return AppsConnectionState(
        adminText("statusSentences.connection.${value}.label"),
        adminText("statusSentences.connection.${value}.sentence"), tone,
    )
}

internal fun AdminSession.appsDate(iso: String): String = parseTime(iso)
    ?.let { DateFormat.getDateInstance(DateFormat.MEDIUM, page.copy.locale).format(it) }.orEmpty()

internal fun AdminSession.appsDateTime(iso: String): String = page.copy.date(iso)

internal fun appsRelative(iso: String): String = parseTime(iso)
    ?.let { DateUtils.getRelativeTimeSpanString(it.time).toString() }.orEmpty()

/** One read of the server: the spinner, the failure with its retry, or the content, kept while it reads again. */
@Composable
internal fun <T : Any> AppsRead(
    session: AdminSession, key: String, read: suspend () -> T, fallback: String? = null,
    content: @Composable (T, () -> Unit) -> Unit,
) {
    var value by remember(key) { mutableStateOf<T?>(null) }
    var failure by remember(key) { mutableStateOf<String?>(null) }
    var turn by remember(key) { mutableIntStateOf(0) }
    LaunchedEffect(key, turn) {
        failure = null
        try {
            value = read()
        } catch (error: CancellationException) {
            throw error
        } catch (error: Throwable) {
            failure = session.appsError(error, fallback)
        }
    }
    val shown = value
    val message = failure
    when {
        shown != null -> content(shown) { turn++ }
        message != null -> NessieErrorState(message, layout = NessieStateLayout.Inline, onRetry = { turn++ })
        else -> NessieSpinner()
    }
}

/** One write at a time, with the sentence that says why it did not happen. */
@Stable
internal class AppsWrite(private val session: AdminSession, private val scope: CoroutineScope) {
    var busy by mutableStateOf(false)
        private set
    var failure by mutableStateOf<String?>(null)

    fun run(fallback: String? = null, work: suspend () -> Unit) {
        if (busy) return
        busy = true
        failure = null
        scope.launch {
            try {
                work()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Throwable) {
                failure = session.appsError(error, fallback)
            } finally {
                busy = false
            }
        }
    }
}

@Composable
internal fun rememberAppsWrite(session: AdminSession): AppsWrite {
    val scope = rememberCoroutineScope()
    return remember(session, scope) { AppsWrite(session, scope) }
}

/** A group of blocks with the space the screen puts between its own. */
@Composable
internal fun AppsStack(content: @Composable ColumnScope.() -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16), content = content)
}

/** The sentence of a refused write, on the page margin; nothing when there is none. */
@Composable
internal fun AppsFailure(message: String?) {
    if (!message.isNullOrEmpty()) NessiePageMargin { NessieNotice(message, tone = NessieTone.Danger) }
}

/** A block of prose on the page margin. */
@Composable
internal fun AppsProse(text: String, muted: Boolean = true) {
    NessiePageMargin {
        NessieText(
            text, role = NessieTextRole.Label,
            color = if (muted) NessieColorRole.InkMuted else NessieColorRole.Ink,
        )
    }
}

/** A full-width button on the page margin. */
@Composable
internal fun AppsAction(
    title: String, variant: NessieButtonVariant = NessieButtonVariant.Secondary, destructive: Boolean = false,
    disabled: Boolean = false, loading: Boolean = false, onClick: () -> Unit,
) {
    NessiePageMargin {
        NessieButton(
            title, onClick, variant = variant, destructive = destructive, fullWidth = true,
            isLoading = loading, enabled = !disabled,
        )
    }
}
