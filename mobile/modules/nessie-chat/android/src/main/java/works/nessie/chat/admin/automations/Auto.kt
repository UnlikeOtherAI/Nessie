package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.util.UUID

/** What the Automations screens share: addresses and calls that answer with [AutoValue]. */
internal object Auto {
    /** A query value: unlike a path, it may hold no separator of its own. */
    fun query(value: String): String = Uri.encode(value)

    fun trigger(id: String) = "/admin/automations/triggers/" + segment(id)
    fun batch(id: String) = "/admin/automations/batch-jobs/" + segment(id)
    fun document(id: String) = "/knowledge-base?pageId=" + query(id)

    fun filled(text: String?): String? = text?.takeIf { it.isNotEmpty() }

    fun joined(vararg parts: String?, separator: String = " · "): String =
        parts.mapNotNull { filled(it) }.joinToString(separator)

    fun toggled(list: List<String>, id: String, on: Boolean): List<String> =
        if (on) (if (id in list) list else list + id) else list - id

    /** A key chosen in code. It keeps the key where the catalogue's generator finds it. */
    fun adminKey(key: String): String = key

    fun uuid(): String = UUID.randomUUID().toString()
}

private val autoScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

/** Work that is not the view's own: a sheet that closes still saves what was typed in it. */
internal fun autoLaunch(work: suspend () -> Unit): Job = autoScope.launch { work() }

/** Reads when a key changes, and again whenever the page comes back into view. */
@Composable
internal fun AutoLoad(vararg keys: Any?, read: suspend () -> Unit) {
    val visible = visibleReadKey()
    val current by rememberUpdatedState(read)
    LaunchedEffect(visible, *keys) { if (visible != null) current() }
}

// MARK: Calls

/** The whole answer. A list's page needs the `meta` beside its `data`. */
internal suspend fun AdminSession.autoWhole(path: String): AutoValue = AutoValue.of(page.exchange(path, "GET"))

internal suspend fun AdminSession.autoRead(path: String): AutoValue = autoWhole(path)["data"]

internal suspend fun AdminSession.autoSend(
    method: String, path: String, body: AutoValue? = null, ifMatch: String? = null,
): AutoValue = AutoValue.of(page.exchange(path, method, body?.wire, ifMatch))["data"]

/** What the server says went wrong: the failure's `detail` is the answer's `error` itself. */
internal fun AdminSession.autoError(error: Throwable, fallback: String? = null): String {
    if (error is CancellationException) throw error
    val said = (error as? PageFailure)?.detail?.text("message").orEmpty()
    return said.ifEmpty { fallback ?: adminText("common.forms.actionFailed") }
}

internal val Throwable.autoCode: String get() = (this as? PageFailure)?.detail?.text("code").orEmpty()
internal val Throwable.autoDetails: AutoValue get() = AutoValue.of((this as? PageFailure)?.details)
