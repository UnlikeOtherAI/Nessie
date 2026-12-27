package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/**
 * Confirmation on a post that requires it. Whoever receives it reports that they have seen it once most
 * of the control is on screen, and acknowledges with one press. The author, or an announcement manager,
 * reads who has confirmed and reminds whoever has not. The server decides every press.
 */
@Composable
internal fun ConversationConfirmation(session: PageSession, message: JSONObject, channel: JSONObject) {
    val t = session.copy
    val id = message.id
    val author = message.text("userId") == session.route.user
    val canViewStatus = author || channel.optBoolean("viewerCanConfigureAnnouncements")
    val path = "/api/v1/messaging/messages/${segment(id)}"
    val scope = rememberCoroutineScope()
    val actions = rememberActions()
    var open by remember(id) { mutableStateOf(false) }
    val receipt = readPage(id, actions.version) {
        if (author) null else session.page("$path/confirmation").optJSONObject("data")
    }
    val status = readPage(id to "status" to open, actions.version) {
        if (open && canViewStatus) session.get("$path/confirmation-status") else null
    }
    var reported by remember(id) { mutableStateOf(false) }
    var sending by remember(id) { mutableStateOf(false) }
    var seenFailed by remember(id) { mutableStateOf(false) }
    var acknowledging by remember(id) { mutableStateOf(false) }
    var acknowledgeFailed by remember(id) { mutableStateOf(false) }
    var acknowledged by remember(id) { mutableStateOf(false) }
    var reminding by remember(id) { mutableStateOf(false) }
    var reminderResult by remember(id) { mutableStateOf<String?>(null) }
    var reminderFailed by remember(id) { mutableStateOf(false) }
    var frame by remember(id) { mutableStateOf<Rect?>(null) }
    val own = receipt.value
    val eligible = own?.optBoolean("eligible") == true
    val seen = own?.optBoolean("seen") == true || reported
    val confirmed = own?.optBoolean("acknowledged") == true || acknowledged
    // On screen and readable: at least half of the control lies in the transcript, and the app is in front.
    val reading = pageCanAcknowledge() &&
        transcriptVisibleFraction(frame, LocalTranscriptViewport.current) >= 0.5f
    val valid = cardUuid.matches(id)
    LaunchedEffect(id, valid, eligible, seen, sending, seenFailed, reading) {
        if (!valid || !eligible || seen || sending || seenFailed || !reading) return@LaunchedEffect
        sending = true
        try {
            session.post("$path/seen", JSONObject())
            reported = true
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            sending = false
            seenFailed = true
        }
    }
    // An open status panel follows who has confirmed, as the web panel does.
    LaunchedEffect(id, open, canViewStatus) {
        while (open && canViewStatus && session.active()) {
            delay(10_000)
            actions.refresh()
        }
    }
    fun acknowledge() {
        if (acknowledging || confirmed || !valid) return
        acknowledging = true
        acknowledgeFailed = false
        scope.launch {
            try {
                session.post("$path/acknowledge", JSONObject())
                acknowledged = true
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                acknowledgeFailed = true
            }
            acknowledging = false
        }
    }
    fun remind() {
        if (reminding || !valid) return
        reminding = true
        reminderFailed = false
        reminderResult = null
        scope.launch {
            try {
                val queued = session.post("$path/remind-unconfirmed", JSONObject()).optInt("queued")
                reminderResult = t(if (queued > 0) "Reminders queued for eligible people."
                    else "No new reminders were needed.")
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                reminderFailed = true
            }
            reminding = false
            actions.refresh()
        }
    }
    Column(Modifier.onGloballyPositioned { frame = it.boundsInWindow() },
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s6)) {
        if (receipt.failed && !author) {
            NessieErrorState(t("Confirmation status is unavailable."), layout = NessieStateLayout.Inline,
                onRetry = actions::refresh)
        }
        if (canViewStatus) NessieLink(t(if (open) "Hide confirmations" else "View confirmations"), onClick = {
            open = !open
            reminderResult = null
            reminderFailed = false
            actions.refresh()
        })
        if (open && canViewStatus) {
            ConfirmationStatus(t, status, actions::refresh, reminding, ::remind, reminderResult, reminderFailed)
        }
        if (!author && eligible) {
            Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                verticalAlignment = Alignment.CenterVertically) {
                NessieButton(t(if (confirmed) "Acknowledged" else "Acknowledge"), onClick = ::acknowledge,
                    variant = NessieButtonVariant.Primary, enabled = !confirmed, isLoading = acknowledging)
                NessieText(t("Opening this post reports that you have seen it."), role = NessieTextRole.Caption,
                    color = NessieColorRole.InkMuted)
            }
            if (seenFailed && !seen) {
                NessieText(t("Could not report this post as seen. Reopen it to retry."),
                    role = NessieTextRole.Caption, color = NessieColorRole.DangerText)
            }
            if (acknowledgeFailed) {
                NessieText(t("Could not acknowledge. Try again."), role = NessieTextRole.Caption,
                    color = NessieColorRole.DangerText)
            }
        }
    }
}

/** A room whose administrators' posts always reach everybody says so above the conversation, as the web does. */
@Composable
internal fun ConversationAnnouncementNote(t: PageCopy, channel: JSONObject) {
    if (channel.text("type") != "standard" || !channel.optBoolean("mandatoryAnnouncements")) return
    NessiePageMargin {
        NessieNotice(t("Admin announcements alert the team, except guests and the author. These alerts are always on."),
            tone = NessieTone.Info)
    }
}

/** Who has confirmed, who has seen the post, who has not, and what became of their reminders. */
@Composable
private fun ConfirmationStatus(
    t: PageCopy, status: Read<JSONObject?>, retry: () -> Unit, reminding: Boolean, remind: () -> Unit,
    result: String?, failed: Boolean,
) {
    val value = status.value
    NessieCard {
        when {
            value != null -> {
                val outstanding = value.rows("seen") + value.rows("unseen")
                listOf("Acknowledged" to "acknowledged", "Seen, awaiting confirmation" to "seen",
                    "Not seen" to "unseen").forEach { (title, group) ->
                    val people = value.rows(group)
                    NessieText("${t(title)} (${people.size})", role = NessieTextRole.CaptionStrong)
                    if (people.isEmpty()) NessieText(t("Nobody"), color = NessieColorRole.InkMuted)
                    people.forEach { person ->
                        var line = person.text("displayName").ifBlank { t("Unknown user") }
                        if (person.optBoolean("reminderSent")) line += " · " + t("reminded")
                        if (!person.isNull("reminderError")) line += " · " + t("The reminder could not be sent.")
                        NessieText(line)
                    }
                }
                val sent = outstanding.count { it.optBoolean("reminderSent") }
                val failedCount = outstanding.count {
                    !it.isNull("reminderError") && !it.optBoolean("reminderSent")
                }
                val pending = outstanding.count { it.optBoolean("reminderPending") }
                NessieText(listOf(t("Reminders:"), "$sent", t("sent"), "$failedCount", t("failed"),
                    "$pending", t("pending")).joinToString(" "),
                    role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
                val remindable = outstanding.any {
                    !it.optBoolean("reminderSent") && !it.optBoolean("reminderPending")
                }
                if (value.optBoolean("canRemind") && remindable) {
                    NessieButton(t(if (reminding) "Queueing reminders…" else "Remind unconfirmed"), onClick = remind,
                        variant = NessieButtonVariant.Primary, enabled = !reminding, isLoading = reminding)
                }
                result?.let { NessieText(it, role = NessieTextRole.Caption) }
                if (failed) NessieText(t("Reminders could not be queued. Try again."), role = NessieTextRole.Caption,
                    color = NessieColorRole.DangerText)
            }
            status.failed -> NessieErrorState(t("Confirmation status is unavailable."),
                layout = NessieStateLayout.Inline, onRetry = retry)
            else -> NessieSpinner(label = t("Loading confirmation status…"))
        }
    }
}
