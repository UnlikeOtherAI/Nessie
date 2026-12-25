package works.nessie.chat

import android.icu.text.RelativeDateTimeFormatter
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlin.math.abs
import kotlin.math.roundToLong
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

internal val adminComputerOpenStatuses = setOf("starting", "working", "waiting_for_input")

/** The plural form a count takes, as the web's catalogs name them. */
internal fun AdminSession.computerForm(count: Int): String = when {
    count == 1 -> "one"
    page.copy.locale.language == "cs" && count in 2..4 -> "few"
    else -> "other"
}

internal fun adminComputerPath(id: String, tail: String = "") = "/api/v1/executors/${segment(id)}$tail"

internal fun JSONObject.strings(name: String): List<String> {
    val array = optJSONArray(name) ?: return emptyList()
    return (0 until array.length()).map { array.optString(it) }
}

internal suspend fun AdminSession.computerRows(path: String): List<JSONObject> = envelope(path).rows("data")

/** A read a screen can do without: nothing when the server refuses it, and never a swallowed cancellation. */
internal suspend fun <T> adminComputerOptional(load: suspend () -> T): T? = try {
    load()
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (error: Exception) {
    null
}

internal fun AdminSession.computerOs(os: String): String = when (os) {
    "linux", "macos", "windows" -> adminText("computersHome.os.${os}")
    else -> adminText("computersHome.os.unknown")
}

/** The list's presence of a computer record. */
internal fun adminComputerPresence(record: JSONObject): String = when (record.text("status")) {
    "online" -> if (record.text("ownerPausedAt").isEmpty()) "online" else "ownerPaused"
    "paused" -> "paused"
    "error" -> "error"
    "revoked" -> "disconnected"
    else -> "offline"
}

internal fun AdminSession.computerPresenceLabel(presence: String) =
    adminText("computersHome.presence.${presence}.label")

internal fun AdminSession.computerPresenceTitle(presence: String) =
    adminText("computersHome.presence.${presence}.title")

internal fun adminComputerTone(presence: String): NessieTone = when (presence) {
    "online" -> NessieTone.Success
    "error" -> NessieTone.Danger
    "paused", "ownerPaused" -> NessieTone.Warning
    else -> NessieTone.Neutral
}

internal fun adminComputerConnected(presence: String) = presence == "online" || presence == "ownerPaused"

internal fun AdminSession.computerAgo(iso: String): String {
    val date = parseTime(iso) ?: return adminText("computersHome.ago.never")
    var amount = (System.currentTimeMillis() - date.time) / 60_000.0
    if (abs(amount) < 1) return adminText("computersHome.ago.now")
    val format = RelativeDateTimeFormatter.getInstance(page.copy.locale)
    val direction = if (amount >= 0) RelativeDateTimeFormatter.Direction.LAST
    else RelativeDateTimeFormatter.Direction.NEXT
    amount = abs(amount)
    var unit = RelativeDateTimeFormatter.RelativeUnit.MINUTES
    if (amount >= 60) {
        amount /= 60
        unit = RelativeDateTimeFormatter.RelativeUnit.HOURS
        if (amount >= 48) {
            amount /= 24
            unit = RelativeDateTimeFormatter.RelativeUnit.DAYS
        }
    }
    return format.format(amount.roundToLong().toDouble(), direction, unit)
}

internal fun AdminSession.computerDate(iso: String): String = page.copy.date(iso)

internal fun AdminSession.unknownUser(): String = adminText("common.unknownUser")

internal fun adminComputerPlain(text: String): String = text.replace("<strong>", "").replace("</strong>", "")
    .replace("<code>", "").replace("</code>", "")

/** Writes a screen makes: one at a time, with the web's sentence when one fails, and a read again after. */
internal fun PageActions.computerWrite(id: String, failure: String, work: suspend () -> Unit) {
    submit(id, failure) {
        try {
            work()
        } finally {
            refresh()
        }
    }
}

/**
 * Reads something for part of a screen, keeps the last answer while reading again and says when it failed.
 * `key` names what is read; `every` reads again after that many milliseconds.
 */
@Composable
internal fun <T : Any> AdminComputerLoad(
    session: AdminSession,
    key: Any,
    failure: String = session.adminText("common.forms.actionFailed"),
    every: Long? = null,
    load: suspend () -> T,
    content: @Composable (T) -> Unit,
) {
    var value by remember { mutableStateOf<T?>(null) }
    var failed by remember { mutableStateOf(false) }
    var reading by remember { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(key, attempt) {
        reading = true
        try {
            value = load()
            failed = false
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            failed = true
        } finally {
            reading = false
        }
    }
    if (every != null) RefreshVisiblePage(session.page, reading, every) { attempt++ }
    if (failed) NessieErrorState(failure, layout = NessieStateLayout.Inline, onRetry = { attempt++ })
    val current = value
    if (current != null) content(current) else if (!failed) NessieSpinner()
}

/** A sentence inside a screen's margin, quieter than its rows. */
@Composable
internal fun AdminComputerNote(text: String) {
    NessiePageMargin { NessieText(text, role = NessieTextRole.Caption) }
}

/** The one button that finishes a step, full width inside the margin. */
@Composable
internal fun AdminComputerButton(
    title: String,
    variant: NessieButtonVariant = NessieButtonVariant.Primary,
    destructive: Boolean = false,
    busy: Boolean = false,
    onClick: () -> Unit,
) {
    NessiePageMargin {
        NessieButton(
            title, onClick, variant = variant, destructive = destructive, fullWidth = true, isLoading = busy,
        )
    }
}
