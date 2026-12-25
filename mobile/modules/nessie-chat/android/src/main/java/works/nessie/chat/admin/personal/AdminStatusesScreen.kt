package works.nessie.chat

import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import org.json.JSONObject
import works.nessie.ui.*

internal const val ADMIN_STATUSES_PATH = "/api/v1/identity/statuses"

private class AdminStatusPreset(val emoji: String, val label: String)

private fun adminStatusPresets(session: AdminSession): List<AdminStatusPreset> = listOf(
    AdminStatusPreset("📅", session.adminText("settings.statuses.presetMeeting")),
    AdminStatusPreset("🤒", session.adminText("settings.statuses.presetSick")),
    AdminStatusPreset("🌴", session.adminText("settings.statuses.presetVacation")),
)

internal fun adminStatusTitle(status: JSONObject): String =
    listOf(status.text("emoji"), status.text("label")).filter { it.isNotEmpty() }.joinToString(" ")

/** `/settings/status`: the statuses a person keeps, and which one is on now. */
@Composable
internal fun AdminStatusesScreen(session: AdminSession) {
    val actions = rememberActions()
    var page by remember { mutableIntStateOf(1) }
    var adding by remember { mutableStateOf(false) }

    AdminScreen(
        session.page, session.adminText("settings.statuses.title"), onRefresh = { actions.refresh() },
    ) {
        AdminPersonalHint(session.adminText("settings.statuses.description"))
        AdminPersonalButtons {
            NessieButton(
                session.adminText("settings.statuses.newStatus"), { adding = true },
                icon = NessieIconName.Plus, variant = NessieButtonVariant.Primary)
        }
        AdminPersonalProblem(actions.error)
        AdminPersonalLoad(
            session, "admin-statuses", actions.version,
            load = { adminPersonalList(session, ADMIN_STATUSES_PATH) },
            failure = session.adminText("settings.statuses.loadFailed"),
        ) { statuses ->
            if (statuses.isEmpty()) {
                NessieEmptyState(session.adminText("settings.statuses.empty"))
            } else {
                NessieSection {
                    adminPersonalSlice(statuses, page).forEach { status ->
                        key(status.id) { AdminStatusRow(session, status, actions) }
                    }
                }
                AdminPager(session, page, adminPersonalPages(statuses.size), onPage = { page = it })
            }
            NessieSection(title = session.adminText("settings.statuses.quickAdd")) {
                adminStatusPresets(session).forEach { preset ->
                    key(preset.emoji) {
                        NessieListRow(
                            preset.emoji + " " + preset.label,
                            onClick = { adminQuickAdd(session, actions, preset, statuses) })
                    }
                }
            }
        }
    }
    NessieSheet(session.adminText("settings.statuses.newStatus"), adding, { adding = false }) {
        AdminStatusNew(session) { id ->
            adding = false
            actions.refresh()
            session.open(adminPersonalPath(session, "status/" + segment(id)))
        }
    }
}

@Composable
private fun AdminStatusRow(session: AdminSession, status: JSONObject, actions: PageActions) {
    val active = status.optBoolean("isActive")
    val change = if (active) session.adminText("settings.statuses.clearActive")
    else session.adminText("settings.statuses.activate")
    Row(verticalAlignment = Alignment.CenterVertically) {
        NessieListRow(
            adminStatusTitle(status), modifier = Modifier.weight(1f),
            subtitle = if (active) session.adminText("settings.statuses.activeManual")
            else adminStatusBriefPlans(session, status.rows("schedules")),
            meta = if (status.optBoolean("activeNow")) session.adminText("settings.statuses.active") else null,
            accessory = NessieRowAccessory.Chevron,
            onClick = { session.open(adminPersonalPath(session, "status/" + segment(status.id))) })
        NessieMoreButton(listOf(listOf(NessieMenuItem(change) {
            val failure = if (active) session.adminText("settings.statuses.clearFailed")
            else session.adminText("settings.statuses.saveFailed")
            actions.adminSave(session, failure = failure) {
                if (active) session.delete("$ADMIN_STATUSES_PATH/active")
                else session.post("$ADMIN_STATUSES_PATH/${segment(status.id)}/activate")
                session.refreshSession()
            }
        })))
    }
}

private fun adminQuickAdd(
    session: AdminSession, actions: PageActions, preset: AdminStatusPreset, statuses: List<JSONObject>,
) {
    val existing = statuses.firstOrNull {
        it.text("emoji") == preset.emoji && it.text("label") == preset.label
    }
    actions.adminSave(session, failure = session.adminText("settings.statuses.createFailed")) {
        val id = existing?.id.orEmpty().ifEmpty {
            session.post(
                ADMIN_STATUSES_PATH, JSONObject().put("label", preset.label).put("emoji", preset.emoji)).id
        }
        session.post("$ADMIN_STATUSES_PATH/${segment(id)}/activate")
        session.refreshSession()
    }
}

/** The new-status sheet: an icon and a name. */
@Composable
private fun AdminStatusNew(session: AdminSession, created: (String) -> Unit) {
    val actions = rememberActions()
    var emoji by remember { mutableStateOf("") }
    var label by remember { mutableStateOf("") }
    var missing by remember { mutableStateOf(false) }

    AdminPersonalField(session.adminText("settings.statuses.icon")) {
        NessieTextField(emoji, { emoji = it }, session.adminText("settings.statuses.icon"))
    }
    NessiePageMargin {
        NessieFormField(
            session.adminText("settings.statuses.label"), isRequired = true,
            error = if (missing) session.adminText("settings.statuses.labelRequired") else null,
        ) {
            NessieTextField(
                label, { label = it }, session.adminText("settings.statuses.labelPlaceholder"),
                hasError = missing)
        }
    }
    AdminPersonalProblem(actions.error)
    AdminPersonalButtons {
        NessieButton(
            if (actions.busy != null) session.adminText("settings.statuses.adding")
            else session.adminText("settings.statuses.addStatus"),
            {
                val name = label.trim()
                missing = name.isEmpty()
                if (!missing) {
                    val icon = emoji.trim()
                    actions.adminSave(
                        session, failure = session.adminText("settings.statuses.createFailed"), reload = false,
                    ) {
                        val body = JSONObject().put("label", name)
                            .put("emoji", adminPersonalValue(icon.ifEmpty { null }))
                        created(session.post(ADMIN_STATUSES_PATH, body).id)
                    }
                }
            },
            variant = NessieButtonVariant.Primary, isLoading = actions.busy != null)
    }
}
