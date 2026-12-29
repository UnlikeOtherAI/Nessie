package works.nessie.chat

import android.content.Context
import android.media.AudioAttributes
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Calendar
import java.util.TimeZone

/**
 * Follows the server's event stream for calls and puts the ring screen over whatever the app shows. It
 * stands at the root of every page, so one instance is live at a time.
 */
@Composable
internal fun IncomingCallHost(session: PageSession) {
    val context = LocalContext.current
    DisposableEffect(session) {
        IncomingCalls.attach(session)
        onDispose { IncomingCalls.detach(session) }
    }
    LaunchedEffect(session.route.owner, session.route.generation) {
        var cursor = ""
        var backoff = 1000L
        while (session.active()) {
            try {
                session.events("/api/v1/messaging/events/stream", cursor).collect { event ->
                    if (event.cursor.isNotBlank()) cursor = event.cursor
                    IncomingCalls.receive(event, session)
                    backoff = 1000L
                }
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (error: PageFailure) { if (error.code == "HTTP_401") return@LaunchedEffect }
            catch (_: Exception) { }
            // The stream closed: open it again from the last frame it delivered.
            delay(backoff)
            backoff = (backoff * 2).coerceAtMost(30_000)
        }
    }
    val tracking = IncomingCalls.tracking
    LaunchedEffect(tracking) {
        while (tracking) {
            delay(1000)
            IncomingCalls.tick()
        }
    }
    val call = IncomingCalls.displayed ?: return
    val presentation = IncomingCalls.presentation
    val pending = IncomingCalls.pending
    val me = readPage(session.route.owner to "call-quiet-hours", 0) { session.get("/api/auth/me") }
    val quiet = withinCallQuietHours(me.value?.obj("user")?.obj("preferences")?.optJSONObject("pushQuietHours"))
    // The tone plays only for a call this session has read, while the app is in front, outside Focus
    // mode and outside the person's quiet hours.
    val sounding = presentation == IncomingCallPresentation.Ringing && IncomingCalls.sounding &&
        pageCanAcknowledge() && LocalPagePalette.current["focus"] != "true" && !quiet
    val ring = remember(context) { IncomingCallRing(context) }
    DisposableEffect(sounding) {
        if (sounding) ring.start()
        onDispose { ring.stop() }
    }
    Dialog(
        onDismissRequest = { if (!pending) IncomingCalls.close() },
        properties = DialogProperties(
            usePlatformDefaultWidth = false, decorFitsSystemWindows = false, dismissOnClickOutside = false,
        ),
    ) {
        // A dialog is a window of its own and starts again from the device's text size.
        NessieTheme(NessieTheme.theme, NessieTheme.strings) {
            IncomingCallScreen(session, call, presentation, pending)
        }
    }
}

private fun IncomingCallPresentation.title(t: PageCopy) = t(
    when (this) {
        IncomingCallPresentation.Ringing, IncomingCallPresentation.RetryDecline -> "Incoming call"
        IncomingCallPresentation.Open -> "Call is open"
        IncomingCallPresentation.Missed -> "Call missed"
        IncomingCallPresentation.Retry -> "Couldn’t accept call"
    },
)

private fun IncomingCallPresentation.description(t: PageCopy) = t(
    when (this) {
        IncomingCallPresentation.Ringing -> "Join when you’re ready, or decline this invitation."
        IncomingCallPresentation.Open -> "This call is already open. You can still join with the link."
        IncomingCallPresentation.Missed ->
            "This call is no longer ringing. The link remains available if the call is still running."
        IncomingCallPresentation.Retry -> "Try accepting again, or join from the link."
        IncomingCallPresentation.RetryDecline -> "call.actionError"
    },
)

/** Who started the call, where, and what the person can do. */
@Composable
private fun IncomingCallScreen(
    session: PageSession, call: IncomingCall, presentation: IncomingCallPresentation, pending: Boolean,
) {
    val t = session.copy
    val context = LocalContext.current
    val name = call.callerName.ifBlank { t("Unknown user") }
    NessieScreen(
        spacing = NessieSpace.s0,
        topBar = {
            NessieTopBar(presentation.title(t),
                leading = NessieBarLeading.Close { if (!pending) IncomingCalls.close() })
        },
        bottomBar = {
            NessieBottomBar {
                NessieButtonRow {
                    when (presentation) {
                        IncomingCallPresentation.Ringing -> {
                            NessieButton(t("Decline"), onClick = { IncomingCalls.decline() }, enabled = !pending)
                            NessieButton(t("Accept"), onClick = { IncomingCalls.accept(context) },
                                variant = NessieButtonVariant.Primary, enabled = !pending, isLoading = pending)
                        }
                        IncomingCallPresentation.RetryDecline -> {
                            NessieButton(t("Close"), onClick = { IncomingCalls.close() }, enabled = !pending)
                            NessieButton(t("Decline"), onClick = { IncomingCalls.decline() },
                                variant = NessieButtonVariant.Primary, enabled = !pending, isLoading = pending)
                        }
                        else -> {
                            if (presentation == IncomingCallPresentation.Retry) {
                                NessieButton(t("Accept"), onClick = { IncomingCalls.accept(context) },
                                    enabled = !pending, isLoading = pending)
                            } else {
                                NessieButton(t("Close"), onClick = { IncomingCalls.close() }, enabled = !pending)
                            }
                            NessieButton(t("Join call"), onClick = { IncomingCalls.join(context) },
                                variant = NessieButtonVariant.Primary, enabled = !pending)
                        }
                    }
                }
            }
        },
    ) {
        Column(
            Modifier.fillMaxWidth().padding(top = NessieSpace.s32, start = NessieSpace.s24, end = NessieSpace.s24),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(NessieSpace.s12),
        ) {
            NessieAvatar(
                name, size = NessieAvatarSize.Xxl, modifier = Modifier.padding(bottom = NessieSpace.s8),
            )
            NessieText(name, role = NessieTextRole.Title, textAlign = TextAlign.Center)
            NessieText(t("%@ started a call", name), textAlign = TextAlign.Center)
            NessieText(t("in #%@", call.channelName), color = NessieColorRole.InkMuted, textAlign = TextAlign.Center)
            NessieText(presentation.description(t), color = NessieColorRole.InkMuted, textAlign = TextAlign.Center)
            if (IncomingCalls.meetingFailed) {
                NessieNotice(t("Could not open your browser. Try again."), tone = NessieTone.Warning)
            }
            if (IncomingCalls.toneFailed) NessieNotice(t("The ringtone couldn’t be played."), tone = NessieTone.Warning)
        }
    }
}

/** The device's own ringtone, looping, and one haptic. A silent or vibrating phone stays as it is set. */
internal class IncomingCallRing(private val context: Context) {
    private var ringtone: Ringtone? = null

    fun start() {
        stop()
        IncomingCalls.reportTone(false)
        try {
            val default = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
            val tone = RingtoneManager.getRingtone(context, default)
                ?: throw IllegalStateException("No default ringtone")
            tone.audioAttributes = AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build()
            tone.isLooping = true
            tone.play()
            ringtone = tone
        } catch (_: Exception) {
            // The screen still shows the call; it says that the tone could not play.
            IncomingCalls.reportTone(true)
        }
        vibrate()
    }

    fun stop() {
        ringtone?.stop()
        ringtone = null
    }

    private fun vibrate() {
        val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            context.getSystemService(VibratorManager::class.java)?.defaultVibrator
        } else {
            @Suppress("DEPRECATION") context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            vibrator?.vibrate(VibrationEffect.createOneShot(200, VibrationEffect.DEFAULT_AMPLITUDE))
        }
    }
}

private val knownZones: Set<String> by lazy { TimeZone.getAvailableIDs().toSet() }

/** The saved quiet-hour window, read in its own time zone. A window that cannot be read mutes nothing. */
internal fun withinCallQuietHours(hours: JSONObject?): Boolean {
    val zone = hours?.text("timezone")?.takeIf { it in knownZones } ?: return false
    fun minutes(name: String): Int? {
        val parts = hours.text(name).split(':')
        return if (parts.size == 2) parts[0].toIntOrNull()?.times(60)?.plus(parts[1].toIntOrNull() ?: return null)
            else null
    }
    val start = minutes("start") ?: return false
    val end = minutes("end") ?: return false
    val calendar = Calendar.getInstance(TimeZone.getTimeZone(zone))
    val current = calendar.get(Calendar.HOUR_OF_DAY) * 60 + calendar.get(Calendar.MINUTE)
    // A window that ends before it starts runs overnight.
    return if (start <= end) current in start until end else current >= start || current < end
}
