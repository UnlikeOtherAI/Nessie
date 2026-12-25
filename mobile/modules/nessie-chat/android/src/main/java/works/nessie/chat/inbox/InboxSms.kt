package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import org.json.JSONObject
import works.nessie.ui.*

private const val BASIC = "@£\$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà"
private const val EXTENDED = "\u000C^{}\\[~]|€"

internal fun smsSegments(text: String): Pair<Int, String> {
    val gsm = text.all { it in BASIC || it in EXTENDED }
    val units = text.length + if (gsm) text.count { it in EXTENDED } else 0
    val single = if (gsm) 160 else 70
    val multiple = if (gsm) 153 else 67
    val segments = when {
        units == 0 -> 0
        units <= single -> 1
        else -> (units + multiple - 1) / multiple
    }
    return segments to if (gsm) "GSM-7" else "UCS-2"
}

internal fun PageSession.smsEstimate(body: String): String {
    val (segments, encoding) = smsSegments(body)
    return inbox("sms.segmentEstimate", "segments" to segments, "encoding" to encoding)
}

internal fun smsRefusal(code: String): Boolean? = when (code) {
    "BILLING_SMS_INSUFFICIENT_CREDITS" -> false
    "PREPAID_UNAVAILABLE", "UOA_BILLING_UNCONFIGURED" -> true
    else -> null
}

@Composable
internal fun InboxFunding(session: PageSession, unconfirmed: Boolean) {
    val actions = rememberActions()
    val handler = LocalUriHandler.current
    val billing = "/api/v1/billing-platform/billing"
    val retry = session.inbox("tickets.retry")
    val failure = session.inbox("billing.credits.fundingRequestNotDelivered")
    PageNote(session.inbox(if (unconfirmed) "billing.recovery.smsBillingNotSent" else "billing.recovery.smsCreditsNotSent"))
    // Whether this person pays for the organisation, from the server (`BillingRecoveryNotice` on the web).
    val manager = if (unconfirmed) null else {
        val access = readPage(billing, actions.version) { session.get("$billing/capability").getBoolean("canManageBilling") }
        if (access.failed) NessieErrorState(retry, onRetry = actions::refresh, layout = NessieStateLayout.Inline)
        access.value ?: return
    }
    when {
        // Billing could not be confirmed: a person is sent to support, whoever they are.
        unconfirmed -> NessieLink(session.inbox("billing.recovery.contactSupport"), {
            actions.submit("support", "support@nessie.works") { handler.openUri("mailto:support@nessie.works") }
        })
        // Android sells credits, as the web does: a billing manager adds them, then sends the message again.
        manager == true -> {
            PageNote(session.inbox("billing.recovery.smsManagerNext"))
            PageButton(session.inbox("billing.recovery.addCredits")) { session.open("/admin/billing") }
        }
        else -> {
            var delivered by remember { mutableStateOf(false) }
            PageNote(session.inbox(if (delivered) "billing.credits.fundingRequestDelivered"
                else "billing.recovery.smsMemberNext"))
            if (!delivered) PageButton(session.inbox("billing.credits.askForCredits"), actions.busy == null) {
                actions.submit("funding", failure) {
                    check(session.post("$billing/credits/funding-request", JSONObject()).getBoolean("delivered"))
                    delivered = true
                }
            }
        }
    }
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
}
