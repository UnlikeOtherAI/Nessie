package works.nessie.chat

import android.icu.text.DateFormat
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.Locale
import works.nessie.ui.*

/** What one person is told about their organisation's access: one title, one sentence or two, at most
 *  one action. The app core decides what (`AccessNotice` in mobile/src/core/services/access.ts). It
 *  sends the keys of the texts, and here they become words. Mirrors BillingNotice in BillingHold.swift. */
internal data class BillingNotice(
    val title: String,
    val body: String,
    val action: String?,
    val dismissible: Boolean,
    /** The kinds of billing alert that say the same. */
    val covers: List<String>,
) {
    companion object {
        /** Null when there is nothing to say. [sent] comes with the colours. */
        fun read(session: PageSession, sent: String?): BillingNotice? {
            if (sent.isNullOrEmpty()) return null
            val notice = JSONObject(sent)
            val deadline = moment(notice.text("deadline"), session.copy.locale)
            fun say(key: String) = BillingHold.t(session, "access.$key", "deadline" to deadline)
            return BillingNotice(say(notice.text("title")), notice.texts("body").joinToString(" ", transform = ::say),
                notice.text("action").ifEmpty { null }?.let(::say), notice.optBoolean("dismissible"),
                notice.texts("covers"))
        }

        /** The reader's own zone, named: a deadline read by a spread-out team is otherwise ambiguous. */
        fun moment(raw: String, locale: Locale): String =
            parseTime(raw)?.let { DateFormat.getInstanceForSkeleton("dMMMjjmmz", locale).format(it) }.orEmpty()

        private fun JSONObject.texts(name: String) =
            optJSONArray(name)?.let { list -> List(list.length()) { list.optString(it) } }.orEmpty()
    }
}

internal object BillingHold {
    fun t(session: PageSession, key: String, vararg values: Pair<String, Any?>) =
        session.copy.text("RequiredApps", key, *values)

    /// `GET /api/v1/billing-platform/billing/access` — no balance, card or invoice information.
    suspend fun access(session: PageSession): JSONObject? =
        if (session.route.team.isEmpty()) null
        else runCatching { session.get("/api/v1/billing-platform/billing/access") }.getOrNull()
}

/** A reminder about billing keeps the bell marked when every alert has been read. */
internal fun remindersIn(palette: Map<String, String>): Int = if (palette["billingReminder"].isNullOrEmpty()) 0 else 1

/** What the palette says billing reminds this person of, in Alerts. */
@Composable
internal fun billingReminder(session: PageSession): BillingNotice? {
    val sent = LocalPagePalette.current["billingReminder"]
    return remember(session.copy, sent) { BillingNotice.read(session, sent) }
}

/** A trial that ends, a payment that is due or credits that have run out, above the alerts. */
@Composable
internal fun BillingReminder(session: PageSession, notice: BillingNotice) {
    NessieNotice(notice.body, Modifier.padding(NessieSpace.s16), title = notice.title, tone = NessieTone.Warning,
        onDismiss = if (notice.dismissible) ({ session.emit("dismiss-billing") }) else null) {
        notice.action?.let { label ->
            NessieButton(label, onClick = { session.open("/admin/billing") },
                variant = NessieButtonVariant.Primary, size = NessieButtonSize.Compact)
        }
    }
}

/** What the app core puts in front of every screen but billing while access is held
 *  (mobile/src/core/navigation/hold.ts). What it says comes with the colours, so nothing is read here. */
@Composable
internal fun BillingHoldPage(session: PageSession) {
    val sent = LocalPagePalette.current["billingAccess"]
    val view = remember(session, sent) { BillingNotice.read(session, sent) } ?: return
    BillingHoldScreen(session, view, navigate = session::open,
        switchTeam = if (session.route.teams.size > 1) ({ session.emit("team-picker") }) else null,
        signOut = { session.emit("logout") }, recovered = { session.emit("check-access") })
}

/** The held-access screen: title, body, the billing manager's one action (everyone else checks
 *  again and asks an admin), another team if there is one, and sign out. */
@Composable
internal fun BillingHoldScreen(
    session: PageSession, view: BillingNotice, navigate: (String) -> Unit,
    switchTeam: (() -> Unit)?, signOut: () -> Unit, recovered: () -> Unit,
) {
    var checking by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().padding(NessieSpace.s24),
        verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
        NessieText(view.title, role = NessieTextRole.Title, textAlign = TextAlign.Center)
        Spacer(Modifier.height(NessieSpace.s8))
        NessieText(view.body, role = NessieTextRole.Body, textAlign = TextAlign.Center)
        Spacer(Modifier.height(NessieSpace.s16))
        val action = view.action
        if (action != null) {
            NessieButton(action, onClick = { navigate("/admin/billing") })
        } else {
            NessieButton(BillingHold.t(session, "access.retry"), enabled = !checking, onClick = {
                if (checking) return@NessieButton
                checking = true
                // Once access is back the core asks for itself, and takes the hold away.
                scope.launch {
                    val state = BillingHold.access(session)
                    checking = false
                    if (state?.obj("access")?.optBoolean("allowed") == true) recovered()
                }
            })
        }
        if (switchTeam != null) {
            Spacer(Modifier.height(NessieSpace.s8))
            NessieButton(session.copy("Switch team"), variant = NessieButtonVariant.Secondary, onClick = switchTeam)
        }
        Spacer(Modifier.height(NessieSpace.s8))
        NessieButton(BillingHold.t(session, "access.signOut"),
            variant = NessieButtonVariant.Secondary, onClick = signOut)
    }
}
