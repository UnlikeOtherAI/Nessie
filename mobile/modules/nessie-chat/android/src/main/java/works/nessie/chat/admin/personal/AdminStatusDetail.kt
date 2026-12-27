package works.nessie.chat

import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import org.json.JSONObject
import works.nessie.ui.*

private val adminStatusDurations = listOf(0, 15, 30, 60, 120, 240, 480, 1440)

private fun adminDurationName(session: AdminSession, minutes: Int): String =
    if (minutes == 0) session.adminText("settings.statuses.clearNever")
    else session.adminText("settings.statuses.duration${minutes}")

/** `/settings/status/:id`: one status, when it is on, and its schedules. */
@Composable
internal fun AdminStatusDetail(session: AdminSession, statusId: String) {
    val actions = rememberActions()
    var planning by remember { mutableStateOf(false) }

    AdminScreen(
        session.page, session.adminText("settings.statuses.status"), onRefresh = { actions.refresh() },
    ) {
        AdminPersonalLoad(
            session, "admin-status-$statusId", actions.version,
            load = { adminPersonalList(session, ADMIN_STATUSES_PATH) },
            failure = session.adminText("settings.statuses.loadFailed"), requireCurrent = true,
        ) { statuses ->
            val status = statuses.firstOrNull { it.id == statusId }
            if (status == null) {
                NessieEmptyState(session.adminText("settings.statuses.notFound"))
            } else {
                AdminStatusContent(session, status, actions) { planning = true }
            }
        }
        AdminPersonalProblem(actions.error)
    }
    NessieSheet(
        session.adminText("settings.statuses.addSchedule"), planning, { planning = false },
        size = NessieSheetSize.Large,
    ) {
        AdminStatusPlanForm(session, statusId) {
            planning = false
            actions.refresh()
        }
    }
}

@Composable
private fun AdminStatusContent(
    session: AdminSession, status: JSONObject, actions: PageActions, plan: () -> Unit,
) {
    var editing by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    val path = "$ADMIN_STATUSES_PATH/${segment(status.id)}"
    val manual = status.optBoolean("isActive")
    val saveFailed = session.adminText("settings.statuses.saveFailed")

    NessieSection {
        NessieListRow(
            adminStatusTitle(status),
            subtitle = if (status.optBoolean("activeNow")) session.adminText("settings.statuses.currentlyVisible")
            else session.adminText("settings.statuses.notCurrentlyVisible"),
            accessory = NessieRowAccessory.Chevron, onClick = { editing = true })
    }
    AdminPersonalButtons {
        NessieButton(
            if (manual) session.adminText("settings.statuses.clearActive")
            else session.adminText("settings.statuses.activate"),
            {
                actions.adminSave(session, "active", saveFailed) {
                    if (manual) session.delete("$ADMIN_STATUSES_PATH/active")
                    else session.post("$path/activate")
                    session.refreshSession()
                }
            },
            isLoading = actions.busy == "active")
    }
    val minutes = status.optInt("clearAfterMinutes")
    AdminPersonalField(session.adminText("settings.statuses.clearAutomatically")) {
        NessieSelect(
            session.adminText("settings.statuses.clearAutomatically"), minutes,
            { next ->
                actions.adminSave(session, "duration", saveFailed) {
                    val value: Any = if (next == 0) JSONObject.NULL else next
                    session.patch(path, JSONObject().put("clearAfterMinutes", value))
                }
            },
            adminStatusDurations.map { NessieOption(it, adminDurationName(session, it)) })
    }
    AdminStatusSchedules(session, status.rows("schedules"), actions, path, plan)
    AdminPersonalButtons {
        NessieButton(
            session.adminText("settings.statuses.deleteStatus"), { deleting = true }, destructive = true)
    }
    NessieSheet(session.adminText("settings.statuses.status"), editing, { editing = false }) {
        AdminStatusEdit(session, status) {
            editing = false
            actions.refresh()
        }
    }
    NessieConfirm(
        deleting,
        session.adminText("settings.statuses.deleteConfirmationTitle", "label" to status.text("label")),
        session.adminText("settings.statuses.deleteStatus"), session.adminText("common.cancel"),
        onConfirm = {
            deleting = false
            actions.adminSave(session, "delete", saveFailed, reload = false) {
                session.delete(path)
                session.refreshSession()
                session.back()
            }
        },
        onDismiss = { deleting = false },
        message = if (status.rows("rules").isEmpty()) {
            session.adminText("settings.statuses.deleteSchedulesConfirmation")
        } else {
            session.adminText("settings.statuses.deleteConfirmation")
        },
    )
}

@Composable
private fun AdminStatusSchedules(
    session: AdminSession, schedules: List<JSONObject>, actions: PageActions, path: String, plan: () -> Unit,
) {
    val groups = adminStatusGroups(schedules)
    NessieSectionHeader(session.adminText("settings.statuses.schedules"))
    AdminPersonalHint(
        if (groups.isEmpty()) session.adminText("settings.statuses.noSchedules")
        else session.adminText("settings.statuses.planDescription"))
    if (groups.isNotEmpty()) {
        NessieSection {
            groups.forEach { group -> key(group.id) { AdminStatusPlanRow(session, group, actions, path) } }
        }
    }
    AdminPersonalButtons {
        NessieButton(
            session.adminText("settings.statuses.addSchedule"), plan, icon = NessieIconName.Plus)
    }
}

@Composable
private fun AdminStatusPlanRow(
    session: AdminSession, group: AdminStatusGroup, actions: PageActions, path: String,
) {
    val first = group.first
    val weekly = first.text("kind") == "weekly"
    val detail = if (weekly) {
        val days = adminStatusWeekdays
            .filter { day -> group.plans.any { it.optInt("dayOfWeek", -1) == day } }
            .joinToString(", ") { adminWeekdayName(session, it) }
        days + " · " + first.text("startTime") + "–" + first.text("endTime") + " · " + first.text("timezone")
    } else {
        adminStatusRange(session, first)
    }
    val kind = if (weekly) session.adminText("settings.statuses.weekly")
    else session.adminText("settings.statuses.dateRangeType")
    Row(verticalAlignment = Alignment.CenterVertically) {
        NessieListRow(
            first.text("label").ifEmpty { kind }, modifier = Modifier.weight(1f), subtitle = detail,
            subtitleLines = 6)
        NessieMoreButton(listOf(listOf(
            NessieMenuItem(session.adminText("settings.statuses.removePlan"), destructive = true) {
                actions.submitRecovering("plan", {
                    // Some days may already have been removed. Never retry the stale group.
                    actions.refresh()
                    session.adminText("settings.statuses.removeScheduleFailed")
                }) {
                    group.plans.forEach { session.delete("$path/schedules/${segment(it.id)}") }
                    actions.refresh()
                }
            },
        )))
    }
}

/** Rename a status or change its icon. */
@Composable
private fun AdminStatusEdit(session: AdminSession, status: JSONObject, done: () -> Unit) {
    val actions = rememberActions()
    var emoji by remember { mutableStateOf(status.text("emoji")) }
    var label by remember { mutableStateOf(status.text("label")) }
    var missing by remember { mutableStateOf(false) }

    AdminPersonalField(session.adminText("settings.statuses.statusIcon")) {
        NessieTextField(emoji, { emoji = it }, session.adminText("settings.statuses.statusIcon"))
    }
    NessiePageMargin {
        NessieFormField(
            session.adminText("settings.statuses.label"), isRequired = true,
            error = if (missing) session.adminText("settings.statuses.labelRequired") else null,
        ) {
            NessieTextField(
                label, { label = it }, session.adminText("settings.statuses.label"), hasError = missing)
        }
    }
    AdminPersonalProblem(actions.error)
    AdminPersonalButtons {
        NessieButton(
            session.adminText("common.save"),
            {
                val name = label.trim()
                missing = name.isEmpty()
                if (!missing) {
                    val icon = emoji.trim()
                    actions.adminSave(
                        session, failure = session.adminText("settings.statuses.saveFailed"), reload = false,
                    ) {
                        val body = JSONObject().put("label", name)
                            .put("emoji", adminPersonalValue(icon.ifEmpty { null }))
                        session.patch("$ADMIN_STATUSES_PATH/${segment(status.id)}", body)
                        session.refreshSession()
                        done()
                    }
                }
            },
            variant = NessieButtonVariant.Primary, isLoading = actions.busy != null)
    }
}
