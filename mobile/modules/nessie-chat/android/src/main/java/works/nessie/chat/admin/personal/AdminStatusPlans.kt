package works.nessie.chat

import androidx.compose.runtime.*
import java.text.DateFormatSymbols
import java.util.Calendar
import java.util.Date
import java.util.Locale
import org.json.JSONObject
import works.nessie.ui.*

/** Weekdays in the order a week is read: Monday first. `0` is Sunday, as the server counts. */
internal val adminStatusWeekdays = listOf(1, 2, 3, 4, 5, 6, 0)

/** The schedules that differ only in their weekday, drawn as one plan. */
internal class AdminStatusGroup(val id: String, val plans: List<JSONObject>) {
    val first: JSONObject get() = plans.firstOrNull() ?: JSONObject()
}

internal fun adminStatusGroups(schedules: List<JSONObject>): List<AdminStatusGroup> {
    val fields = listOf("kind", "label", "startTime", "endTime", "timezone", "startsAt", "endsAt")
    return schedules.groupBy { plan -> fields.joinToString("|") { plan.text(it) } }
        .map { AdminStatusGroup(it.key, it.value) }
}

internal fun adminWeekdayName(session: AdminSession, day: Int): String =
    DateFormatSymbols(session.page.copy.locale).weekdays.getOrNull(day + 1) ?: day.toString()

private fun adminShortDays(session: AdminSession, group: AdminStatusGroup): String {
    val days = adminStatusWeekdays.filter { day -> group.plans.any { it.optInt("dayOfWeek", -1) == day } }
    val names = days.map { adminWeekdayName(session, it).take(2) }
    val places = days.map { adminStatusWeekdays.indexOf(it) }
    val consecutive = places.size > 2 && places.last() == places.first() + places.size - 1
    return if (consecutive) names.first() + "–" + names.last() else names.joinToString(", ")
}

internal fun adminStatusRange(session: AdminSession, plan: JSONObject): String =
    adminPersonalWhen(session, plan.text("startsAt")) + " " +
        session.adminText("settings.statuses.dateRangeBetween") + " " +
        adminPersonalWhen(session, plan.text("endsAt"))

/** The one line a status list says about when a status turns itself on. */
internal fun adminStatusBriefPlans(session: AdminSession, schedules: List<JSONObject>): String {
    val groups = adminStatusGroups(schedules)
    val group = groups.firstOrNull() ?: return session.adminText("settings.statuses.manualOnly")
    val plan = group.first
    val line = if (plan.text("kind") == "weekly") {
        adminShortDays(session, group) + " · " + plan.text("startTime") + "–" + plan.text("endTime")
    } else {
        adminStatusRange(session, plan)
    }
    return if (groups.size > 1) line + " +" + (groups.size - 1) else line
}

private fun adminAtClock(hour: Int): Date = Calendar.getInstance().apply {
    set(Calendar.HOUR_OF_DAY, hour)
    set(Calendar.MINUTE, 0)
    set(Calendar.SECOND, 0)
}.time

private fun adminWireClock(date: Date): String {
    val calendar = Calendar.getInstance().apply { time = date }
    return String.format(
        Locale.ROOT, "%02d:%02d", calendar.get(Calendar.HOUR_OF_DAY), calendar.get(Calendar.MINUTE))
}

/** Add a weekly plan or a date range to a status. */
@Composable
internal fun AdminStatusPlanForm(session: AdminSession, statusId: String, done: () -> Unit) {
    val actions = rememberActions()
    var weekly by remember { mutableStateOf(true) }
    var label by remember { mutableStateOf("") }
    var days by remember { mutableStateOf(setOf(1, 2, 3, 4, 5)) }
    var zone by remember { mutableStateOf(adminDeviceZone()) }
    var from by remember { mutableStateOf(adminAtClock(12)) }
    var until by remember { mutableStateOf(adminAtClock(13)) }
    val nextHour = remember { ((System.currentTimeMillis() + 3_599_999L) / 3_600_000L) * 3_600_000L }
    var starts by remember { mutableStateOf(Date(nextHour)) }
    var ends by remember { mutableStateOf(Date(nextHour + 3_600_000L)) }
    var added by remember { mutableStateOf(emptySet<Int>()) }
    var chooseDays by remember { mutableStateOf(false) }

    fun submit() {
        val chosen = adminStatusWeekdays.filter { it in days && it !in added }
        chooseDays = weekly && chosen.isEmpty()
        if (chooseDays) return
        val shared = adminPersonalValue(label.trim().ifEmpty { null })
        val path = "$ADMIN_STATUSES_PATH/${segment(statusId)}/schedules"
        actions.adminSave(session, reload = false) {
            if (!weekly) {
                session.post(
                    path,
                    JSONObject().put("kind", "date_range").put("label", shared)
                        .put("startsAt", wireTime(starts)).put("endsAt", wireTime(ends)))
            } else {
                var created = 0
                try {
                    for (day in chosen) {
                        session.post(
                            path,
                            JSONObject().put("kind", "weekly").put("label", shared).put("dayOfWeek", day)
                                .put("timezone", zone).put("startTime", adminWireClock(from))
                                .put("endTime", adminWireClock(until)))
                        added = added + day
                        created++
                    }
                } catch (error: PageFailure) {
                    if (created == 0) throw error
                    val message = session.adminText(
                        "settings.statuses.partialScheduleFailure", "created" to created,
                        "total" to chosen.size, "error" to adminPersonalFailure(session, error))
                    throw PageFailure(error.code, JSONObject().put("message", message))
                }
            }
            done()
        }
    }

    NessiePageMargin {
        NessieSegmentedControl(
            session.adminText("settings.statuses.type"), weekly, { weekly = it },
            listOf(
                NessieOption(true, session.adminText("settings.statuses.weekly")),
                NessieOption(false, session.adminText("settings.statuses.dateRangeType")),
            ))
    }
    AdminPersonalField(session.adminText("settings.statuses.optionalLabel")) {
        NessieTextField(
            label, { label = it }, session.adminText("settings.statuses.scheduleLabelPlaceholder"))
    }
    val copy = session.page.copy
    if (weekly) {
        NessieSection {
            adminStatusWeekdays.forEach { day ->
                key(day) {
                    NessieChoiceRow(
                        adminWeekdayName(session, day), day in days,
                        { days = if (day in days) days - day else days + day },
                        kind = NessieChoiceKind.Multiple)
                }
            }
        }
        NessiePageMargin {
            LocalDateTimeRow(
                copy, session.adminText("settings.statuses.startTime"), from, { from = it },
                NessieDateMode.Time)
        }
        NessiePageMargin {
            LocalDateTimeRow(
                copy, session.adminText("settings.statuses.endTime"), until, { until = it },
                NessieDateMode.Time)
        }
        AdminZoneRow(session.adminText("settings.statuses.timezone"), zone) { zone = it }
    } else {
        NessiePageMargin {
            LocalDateTimeRow(
                copy, session.adminText("settings.statuses.starts"), starts, { starts = it },
                NessieDateMode.DateTime)
        }
        NessiePageMargin {
            LocalDateTimeRow(
                copy, session.adminText("settings.statuses.ends"), ends, { ends = it },
                NessieDateMode.DateTime)
        }
    }
    AdminPersonalProblem(
        if (chooseDays) session.adminText("settings.statuses.chooseDays") else actions.error)
    AdminPersonalButtons {
        NessieButton(
            session.adminText("settings.statuses.addSchedule"), { submit() },
            variant = NessieButtonVariant.Primary, isLoading = actions.busy != null)
    }
}
