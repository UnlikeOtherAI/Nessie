package works.nessie.chat

import androidx.compose.runtime.*
import java.util.Date
import java.util.TimeZone
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** The server's own sentence when it sent one. A refusal's detail is the reply's `error` object. */
internal fun adminPersonalFailure(session: AdminSession, error: Throwable): String {
    if (error is CancellationException) throw error
    val message = (error as? PageFailure)?.detail?.text("message").orEmpty()
    return message.ifEmpty { session.adminText("common.forms.actionFailed") }
}

/** One write at a time; a write that lands makes the screen read again. */
internal fun PageActions.adminSave(
    session: AdminSession, id: String = "save", failure: String? = null, reload: Boolean = true,
    work: suspend () -> Unit,
) {
    submitRecovering(id, { failure ?: adminPersonalFailure(session, it) }) {
        work()
        if (reload) refresh()
    }
}

/** The rows of a reply whose `data` is a list. */
internal suspend fun adminPersonalList(session: AdminSession, path: String): List<JSONObject> =
    session.envelope(path).rows("data")

/** One read of a screen. The old answer stays on screen while a newer one loads. */
@Composable
internal fun <T> AdminPersonalLoad(
    session: AdminSession, key: Any, version: Int, load: suspend () -> T, failure: String? = null,
    requireCurrent: Boolean = false,
    content: @Composable (T) -> Unit,
) {
    var attempt by remember(key) { mutableIntStateOf(0) }
    val read = readPageWithPolicy(key, version + attempt, clearOnAccessLoss = requireCurrent, load)
    val value = read.value?.takeUnless { requireCurrent && (read.loading || read.failed) }
    when {
        value != null -> content(value)
        read.failed -> NessiePageMargin {
            NessieErrorState(
                failure ?: session.adminText("common.forms.actionFailed"), layout = NessieStateLayout.Inline,
                onRetry = { attempt++ })
        }
        else -> NessieSpinner()
    }
}

/** The inline danger notice every screen uses for a failed write. */
@Composable
internal fun AdminPersonalProblem(message: String?) {
    if (message != null) NessiePageMargin { NessieNotice(message, tone = NessieTone.Danger) }
}

/** A quiet explanatory line under a heading. */
@Composable
internal fun AdminPersonalHint(text: String) {
    NessiePageMargin { NessieText(text, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted) }
}

@Composable
internal fun AdminPersonalButtons(content: @Composable () -> Unit) {
    NessiePageMargin { NessieButtonRow { content() } }
}

@Composable
internal fun AdminPersonalField(label: String, help: String? = null, content: @Composable () -> Unit) {
    NessiePageMargin { NessieFormField(label, help = help, content = content) }
}

/** `/settings/...` stays under `/settings`, and the admin spelling stays under `/admin/personal`. */
internal fun adminPersonalPath(session: AdminSession, rest: String): String =
    (if (session.route.isSettings) "/settings/" else "/admin/personal/") + rest

/** The rows of one client-side page. */
internal fun <T> adminPersonalSlice(rows: List<T>, page: Int, size: Int = 25): List<T> =
    rows.drop(maxOf(0, page - 1) * size).take(size)

internal fun adminPersonalPages(count: Int, size: Int = 25): Int = maxOf(1, (count + size - 1) / size)

internal fun adminPersonalWhen(session: AdminSession, raw: String): String =
    session.page.copy.date(raw).ifEmpty { raw }

internal fun adminPersonalDate(raw: String): Date? = parseTime(raw)

/** JSON `null` for a cleared field. */
internal fun adminPersonalValue(value: String?): Any = value ?: JSONObject.NULL

internal fun adminZoneName(zone: String): String = zone.replace('_', ' ')

internal fun adminDeviceZone(): String = TimeZone.getDefault().id

/** The region and city zones a person picks from, without the legacy aliases. */
internal fun adminPersonalZones(): List<String> = listOf("UTC") +
    TimeZone.getAvailableIDs().filter { '/' in it && !it.startsWith("SystemV/") && !it.startsWith("Etc/") }.sorted()

/** A time zone as a row that opens the searchable list of zones. */
@Composable
internal fun AdminZoneRow(label: String, zone: String, onChange: (String) -> Unit) {
    var choosing by remember { mutableStateOf(false) }
    val options = remember { adminPersonalZones().map { NessieOption(it, adminZoneName(it)) } }
    NessieSection {
        NessieListRow(
            label, subtitle = adminZoneName(zone), accessory = NessieRowAccessory.Chevron,
            onClick = { choosing = true })
    }
    NessieSelectSheet(label, choosing, { choosing = false }, options, label, zone, onChange)
}
