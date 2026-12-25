package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private const val ADMIN_CALLS_PATH = "/api/v1/comms/voice/telephone/calls"
private val adminKnownCallStatuses = setOf(
    "queued", "initiated", "ringing", "in-progress", "completed", "failed", "busy", "no-answer", "canceled",
)

/** The person's recent telephone calls, with the assistant's words for those that have them. */
@Composable
internal fun AdminProfileCalls(session: AdminSession) {
    var history by remember { mutableStateOf<String?>(null) }
    var page by remember { mutableIntStateOf(1) }

    NessieSectionHeader(session.adminText("sms.myCalls"))
    AdminPersonalLoad(
        session, "admin-calls", 0,
        load = { session.envelope(ADMIN_CALLS_PATH).rows("calls") },
        failure = session.adminText("sms.callsLoadFailed"),
    ) { calls ->
        if (calls.isEmpty()) {
            AdminPersonalHint(session.adminText("sms.noCalls"))
        } else {
            NessieSection {
                adminPersonalSlice(calls, page, 10).forEach { call ->
                    key(call.id) {
                        val available = call.optBoolean("historyAvailable")
                        NessieListRow(
                            if (call.text("direction") == "inbound") call.text("fromNumber")
                            else call.text("toNumber"),
                            subtitle = adminCallStatus(session, call),
                            meta = adminPersonalWhen(session, call.text("createdAt")),
                            accessory = if (available) NessieRowAccessory.Chevron else null,
                            onClick = if (available) ({ history = call.id }) else null)
                    }
                }
            }
            AdminPager(session, page, adminPersonalPages(calls.size, 10), onPage = { page = it })
        }
    }
    NessieSheet(
        session.adminText("sms.callHistory"), history != null, { history = null }, size = NessieSheetSize.Large,
    ) {
        history?.let { AdminCallTranscript(session, it) }
    }
}

private fun adminCallStatus(session: AdminSession, call: JSONObject): String {
    val ended = call.text("endedFor")
    if (ended.isNotEmpty()) return session.adminText("sms.callEndedFor.${ended}")
    val status = call.text("status")
    return if (status in adminKnownCallStatuses) session.adminText("sms.callStatus.${status}") else status
}

@Composable
private fun AdminCallTranscript(session: AdminSession, callId: String) {
    AdminPersonalLoad(
        session, "admin-call-$callId", 0,
        load = { session.envelope("$ADMIN_CALLS_PATH/${segment(callId)}/history") },
        failure = session.adminText("sms.callHistoryFailed"),
    ) { data ->
        val entries = data.rows("entries")
        AdminPersonalHint(session.adminText("sms.callHistoryScope"))
        if (entries.isEmpty()) AdminPersonalHint(session.adminText("sms.callHistoryEmpty"))
        NessieSection {
            entries.forEach { entry ->
                key(entry.id) {
                    NessieListRow(
                        entry.text("text"), meta = adminPersonalWhen(session, entry.text("receivedAt")),
                        titleLines = 20)
                }
            }
        }
        if (data.optBoolean("truncated")) AdminPersonalHint(session.adminText("sms.callHistoryTruncated"))
    }
}
