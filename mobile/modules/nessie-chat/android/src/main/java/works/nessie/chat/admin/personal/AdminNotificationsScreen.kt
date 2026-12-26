package works.nessie.chat

import androidx.compose.runtime.*
import java.util.Calendar
import java.util.Date
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private val adminSupervisionKinds = listOf("safety", "distress", "guidance", "rule_workaround")

private class AdminPushSwitch(val id: String, val label: String, val detail: String)

private fun adminPushSwitches(session: AdminSession): List<AdminPushSwitch> = listOf(
    "pushMessages" to ("channelMessages" to "channelMessagesDescription"),
    "pushMentions" to ("mentions" to "mentionsDescription"),
    "pushBudgetAlerts" to ("budgetAlerts" to "budgetPushDescription"),
    "pushTriggerHealth" to ("scheduledFailures" to "scheduledFailuresDescription"),
    "pushAssignedWork" to ("assignedWork" to "assignedWorkDescription"),
    "pushPublishedKnowledge" to ("publishedKnowledge" to "publishedKnowledgeDescription"),
    "pushClientsAttention" to ("clientsAttention" to "clientsAttentionDescription"),
    "pushCodingSessions" to ("codingSessions" to "codingSessionsDescription"),
    "pushShowMessagePreviews" to ("showMessagePreviews" to "showMessagePreviewsDescription"),
).map { (id, words) ->
    AdminPushSwitch(
        id, session.adminText("settings.notifications.${words.first}"),
        session.adminText("settings.notifications.${words.second}"))
}

/** `/settings/notifications`: focus, push, live progress, quiet hours, supervision alerts, muted conversations. */
@Composable
internal fun AdminNotificationsScreen(session: AdminSession) {
    val actions = rememberActions()

    fun save(id: String, body: JSONObject) {
        actions.adminSave(
            session, id, session.adminText("settings.notifications.preferencesSaveFailed"),
        ) { session.patch("/api/auth/me/preferences", body) }
    }

    AdminScreen(
        session.page, session.adminText("settings.notifications.title"), onRefresh = { actions.refresh() },
    ) {
        AdminPersonalLoad(
            session, "admin-preferences", actions.version,
            load = { session.get("/api/auth/me").obj("user").obj("preferences") },
        ) { preferences ->
            AdminFocusSwitch(session, preferences, actions.busy) { save("focusModeEnabled", it) }
            AdminPushSwitches(session, preferences, actions.busy, ::save)
            AdminNotificationsLiveSwitch(
                session, adminPushOn(preferences, "pushLiveProgress"), actions.busy == "pushLiveProgress",
                adminPushOn(preferences, "pushEnabled"),
            ) { save("pushLiveProgress", JSONObject().put("pushLiveProgress", it)) }
            AdminNotificationsLiveNow(session, actions.version)
            AdminQuietHours(session, preferences.optJSONObject("pushQuietHours"), actions.busy) {
                save("pushQuietHours", it)
            }
            if (session.viewer.isOwnerOrAdmin) {
                AdminSupervisionAlerts(session, preferences.optJSONArray("supervisorAlertKinds"), actions.busy) {
                    save("supervisorAlertKinds", it)
                }
            }
        }
        AdminPersonalProblem(actions.error)
        AdminNotificationsMuted(session, actions.version)
    }
}

@Composable
private fun AdminFocusSwitch(
    session: AdminSession, preferences: JSONObject, busy: String?, save: (JSONObject) -> Unit,
) {
    val on = preferences.optBoolean("focusModeEnabled")
    NessieSection {
        NessieSwitchRow(
            session.adminText("settings.notifications.pauseDistractions"), on,
            { save(JSONObject().put("focusModeEnabled", it)) },
            detail = if (on) session.adminText("settings.notifications.focusEnabledDescription")
            else session.adminText("settings.notifications.focusDisabledDescription"),
            isBusy = busy == "focusModeEnabled")
    }
}

/** A preference nobody has set counts as on. */
private fun adminPushOn(preferences: JSONObject, key: String): Boolean =
    preferences.isNull(key) || preferences.optBoolean(key)

@Composable
private fun AdminPushSwitches(
    session: AdminSession, preferences: JSONObject, busy: String?, save: (String, JSONObject) -> Unit,
) {
    val pushOn = adminPushOn(preferences, "pushEnabled")
    val rows = adminPushSwitches(session)
        .filter { it.id != "pushBudgetAlerts" || session.viewer.isOwnerOrAdmin }
    NessieSection(
        title = session.adminText("settings.notifications.push"),
        footer = session.adminText("settings.notifications.deliveryDescription"),
    ) {
        NessieSwitchRow(
            session.adminText("settings.notifications.pushEnabled"), pushOn,
            { save("pushEnabled", JSONObject().put("pushEnabled", it)) }, isBusy = busy == "pushEnabled")
        rows.forEach { row ->
            key(row.id) {
                NessieSwitchRow(
                    row.label, adminPushOn(preferences, row.id),
                    { save(row.id, JSONObject().put(row.id, it)) }, detail = row.detail,
                    isBusy = busy == row.id, lockedReason = if (pushOn) null else row.detail)
            }
        }
    }
}

private fun adminClock(text: String): Date {
    val parts = text.split(":").mapNotNull { it.toIntOrNull() }
    return Calendar.getInstance().apply {
        set(Calendar.HOUR_OF_DAY, parts.getOrElse(0) { 0 })
        set(Calendar.MINUTE, parts.getOrElse(1) { 0 })
    }.time
}

private fun adminClockText(date: Date): String {
    val calendar = Calendar.getInstance().apply { time = date }
    return String.format(
        Locale.ROOT, "%02d:%02d", calendar.get(Calendar.HOUR_OF_DAY), calendar.get(Calendar.MINUTE))
}

@Composable
private fun AdminQuietHours(
    session: AdminSession, stored: JSONObject?, busy: String?, save: (JSONObject) -> Unit,
) {
    fun write(start: String, end: String, zone: String) {
        val hours = JSONObject().put("start", start).put("end", end).put("timezone", zone)
        save(JSONObject().put("pushQuietHours", hours))
    }

    NessieSection {
        NessieSwitchRow(
            session.adminText("settings.notifications.quietHours"), stored != null,
            { on ->
                if (on) write("22:00", "07:00", adminDeviceZone())
                else save(JSONObject().put("pushQuietHours", JSONObject.NULL))
            },
            isBusy = busy == "pushQuietHours")
    }
    if (stored != null) {
        val start = stored.text("start")
        val end = stored.text("end")
        val zone = stored.text("timezone")
        NessiePageMargin {
            LocalDateTimeRow(
                session.page.copy, session.adminText("settings.notifications.start"), adminClock(start),
                { write(adminClockText(it), end, zone) }, NessieDateMode.Time)
        }
        NessiePageMargin {
            LocalDateTimeRow(
                session.page.copy, session.adminText("settings.notifications.end"), adminClock(end),
                { write(start, adminClockText(it), zone) }, NessieDateMode.Time)
        }
        AdminZoneRow(session.adminText("settings.notifications.timezone"), zone) { write(start, end, it) }
    }
}

@Composable
private fun AdminSupervisionAlerts(
    session: AdminSession, stored: JSONArray?, busy: String?, save: (JSONObject) -> Unit,
) {
    val family = session.viewer.teamInterface == "family"
    val chosen = buildSet {
        add("safety")
        if (stored == null) {
            add("distress")
            add("guidance")
        } else {
            for (index in 0 until stored.length()) add(stored.optString(index))
        }
    }
    val title = if (family) session.adminText("family-shell.supervision.alertKinds.title")
    else session.adminText("settings.notifications.supervision.title")
    val footer = if (family) session.adminText("family-shell.supervision.alertKinds.description")
    else session.adminText("settings.notifications.supervision.description")

    fun word(kind: String, part: String): String =
        if (family) session.adminText("family-shell.supervision.alertKinds.kinds.${kind}.${part}")
        else session.adminText("settings.notifications.supervision.kinds.${kind}.${part}")

    NessieSection(title = title, footer = footer) {
        adminSupervisionKinds.forEach { kind ->
            key(kind) {
                val description = word(kind, "description")
                NessieSwitchRow(
                    word(kind, "label"), kind in chosen,
                    { on ->
                        val next = if (on) chosen + kind else chosen - kind
                        val kinds = JSONArray(adminSupervisionKinds.filter { it in next })
                        save(JSONObject().put("supervisorAlertKinds", kinds))
                    },
                    detail = description, isBusy = busy == "supervisorAlertKinds",
                    lockedReason = if (kind == "safety") description else null)
            }
        }
    }
}
