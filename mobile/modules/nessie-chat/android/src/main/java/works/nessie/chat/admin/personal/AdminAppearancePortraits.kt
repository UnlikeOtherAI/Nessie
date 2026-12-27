package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.graphics.painter.BitmapPainter
import org.json.JSONObject
import works.nessie.ui.*

private const val ADMIN_PORTRAIT_KEY = "agentAvatar.style"
private const val ADMIN_PORTRAIT_LIMIT = 200
private const val ADMIN_REDRAW_PATH = "/api/v1/agents/agent-portraits/redraw"
private val adminPortraitPresets = listOf(
    "friendly-professionals", "photo-professionals", "woodland-guides", "retro-helpers", "enchanted-desk",
    "little-nessies",
)

internal class AdminPortraitRedrawCounts(summary: JSONObject) {
    val free = summary.getInt("free")
    val billed = summary.getInt("billed")
    val uploaded = summary.getInt("uploaded")
    val count = free + billed
}

private class AdminPortraitState(
    val level: JSONObject, val organisation: JSONObject, val redraw: AdminPortraitRedrawCounts?,
)

private fun adminPortraitName(session: AdminSession, preset: String): String =
    session.adminText("settings.portraits.styles.${preset}.name")

private fun adminPortraitStyle(preset: String, custom: String = ""): JSONObject =
    JSONObject().put("preset", preset).also { if (preset == "custom") it.put("custom", custom) }

private fun adminPortraitTeamScope(session: AdminSession): String =
    if (session.viewer.teamId.isEmpty()) "organization" else "team"

private suspend fun adminPortraitSetting(session: AdminSession, scope: String): JSONObject {
    var path = "/api/v1/workflows/settings/scoped?keys=${adminQuery(ADMIN_PORTRAIT_KEY)}&scope=$scope"
    if (scope == "team") path += "&teamId=" + adminQuery(session.viewer.teamId)
    return adminSetting(session.get(path), ADMIN_PORTRAIT_KEY)
}

/** The house style agents' portraits are drawn in, for the team and for the organisation. */
@Composable
internal fun AdminAppearancePortraits(session: AdminSession, parentVersion: Int) {
    val actions = rememberActions()
    var customOpen by remember { mutableStateOf(false) }
    var draft by remember { mutableStateOf<String?>(null) }
    var started by remember { mutableStateOf(false) }
    val canManage = session.viewer.isOwnerOrAdmin
    val teamScope = adminPortraitTeamScope(session)

    fun write(scope: String, locked: Boolean, value: Any) {
        actions.adminSave(session, "style", session.adminText("settings.portraits.saveFailed")) {
            val body = JSONObject().put("scope", scope).put("locked", locked).put("value", value)
            if (scope == "team") body.put("teamId", session.viewer.teamId)
            session.put("/api/v1/workflows/settings/scoped/" + segment(ADMIN_PORTRAIT_KEY), body)
            started = false
        }
    }

    val pictures by produceState(emptyMap<String, BitmapPainter>()) {
        adminPortraitPresets.forEach { preset ->
            val url = session.page.route.adminOrigin.trimEnd('/') +
                "/agent-portrait-styles/$preset-sales-director.webp"
            val picture = readingImage(url, true, 320)
            if (picture != null) value = value + (preset to BitmapPainter(picture))
        }
    }

    AdminPersonalHint(session.adminText("settings.portraits.description"))
    AdminPersonalLoad(
        session, "admin-portraits", actions.version + parentVersion,
        load = {
            val level = adminPortraitSetting(session, teamScope)
            val managingTeam = canManage && teamScope == "team"
            val organisation = if (managingTeam) adminPortraitSetting(session, "organization") else JSONObject()
            val redraw = if (managingTeam) AdminPortraitRedrawCounts(session.get(ADMIN_REDRAW_PATH)) else null
            AdminPortraitState(level, organisation, redraw)
        },
        failure = session.adminText("settings.portraits.loadFailed"),
    ) { state ->
        val setting = state.level
        val stored = setting.obj("value")
        val preset = stored.text("preset").ifEmpty { "friendly-professionals" }
        val locked = setting.has("key") && !setting.optBoolean("canEdit") && canManage
        val editable = canManage && !locked
        val active = if (customOpen) "custom" else preset
        val lockedHere = setting.optBoolean("lockedHere")

        AdminPortraitHeading(session, setting, teamScope, locked)
        NessiePageMargin {
            NessiePictureGrid(adminPortraitPresets) { id, modifier ->
                key(id) {
                    NessiePictureTile(
                        adminPortraitName(session, id),
                        pictures[id]?.let { NessiePictureState.Ready(it) } ?: NessiePictureState.Failed,
                        {
                            if (editable) {
                                customOpen = false
                                write(teamScope, lockedHere, adminPortraitStyle(id))
                            }
                        },
                        modifier, isSelected = active == id)
                }
            }
        }
        NessieSection {
            NessieChoiceRow(
                adminPortraitName(session, "custom"), active == "custom",
                { if (editable) customOpen = true })
        }
        if (active == "custom") {
            val custom = stored.text("custom")
            if (editable) {
                AdminPersonalField(
                    session.adminText("settings.portraits.customLabel"),
                    help = session.adminText("settings.portraits.customHelp"),
                ) {
                    NessieTextArea(
                        draft ?: custom, { draft = it.take(ADMIN_PORTRAIT_LIMIT) },
                        session.adminText("settings.portraits.customPlaceholder"))
                }
                AdminPersonalButtons {
                    NessieButton(
                        session.adminText("common.save"),
                        {
                            val text = (draft ?: custom).trim()
                            if (text.isNotEmpty()) {
                                write(teamScope, lockedHere, adminPortraitStyle("custom", text))
                            }
                        },
                        variant = NessieButtonVariant.Primary, isLoading = actions.busy != null)
                }
            } else if (custom.isNotEmpty()) {
                NessieSection {
                    NessieListRow(
                        session.adminText("settings.portraits.customLabel"), subtitle = custom,
                        subtitleLines = 8)
                }
            }
        }
        val organisationPreset = if (state.organisation.text("setAtScope") == "organization") {
            state.organisation.obj("value").text("preset")
        } else {
            ""
        }
        if (canManage && teamScope == "team" && setting.text("setAtScope") == "team" &&
            organisationPreset.isNotEmpty()
        ) {
            NessiePageMargin {
                NessieLink(
                    session.adminText(
                        "settings.portraits.followOrganisation",
                        "style" to adminPortraitName(session, organisationPreset)),
                    {
                        customOpen = false
                        draft = null
                        write("team", lockedHere, JSONObject.NULL)
                    })
            }
        }
        if (canManage && teamScope == "team" && state.redraw != null) {
            AdminOrganisationPortraits(session, state.organisation, actions.busy != null, ::write)
            AdminPortraitRedraw(session, state.redraw, started, actions.busy == "redraw") {
                actions.adminSave(
                    session, "redraw", session.adminText("settings.portraits.redraw.failed"),
                ) {
                    session.post(ADMIN_REDRAW_PATH)
                    started = true
                }
            }
        }
    }
    AdminPersonalProblem(actions.error)
}

@Composable
private fun AdminPortraitHeading(
    session: AdminSession, setting: JSONObject, teamScope: String, locked: Boolean,
) {
    val team = session.viewer.teamName
    NessieSection {
        if (teamScope == "organization") {
            NessieListRow(
                session.adminText("settings.portraits.organisationOnlyTitle"),
                subtitle = session.adminText("settings.portraits.organisationDescription"), subtitleLines = 6)
        } else {
            NessieListRow(
                session.adminText("settings.portraits.teamTitle", "team" to team),
                subtitle = when {
                    locked -> session.adminText("settings.portraits.teamLocked")
                    setting.text("setAtScope") != "team" ->
                        session.adminText("settings.portraits.teamInherits", "team" to team)
                    else -> session.adminText("settings.portraits.teamDescription", "team" to team)
                },
                subtitleLines = 6)
        }
    }
    if (!session.viewer.isOwnerOrAdmin) {
        AdminPersonalHint(session.adminText("settings.portraits.readerOnly"))
    }
    if (locked) AdminPersonalHint(session.adminText("settings.portraits.lockedAbove", "team" to team))
}

@Composable
private fun AdminOrganisationPortraits(
    session: AdminSession, setting: JSONObject, busy: Boolean, write: (String, Boolean, Any) -> Unit,
) {
    val own = if (setting.text("setAtScope") == "organization") setting.obj("value").text("preset") else ""
    val locked = setting.optBoolean("lockedHere")
    val kept: Any = if (own.isEmpty()) JSONObject.NULL
    else adminPortraitStyle(own, setting.obj("value").text("custom"))
    val options = listOf(NessieOption("none", session.adminText("settings.portraits.organisation.none"))) +
        adminPortraitPresets.map { NessieOption(it, adminPortraitName(session, it)) } +
        if (own == "custom") listOf(NessieOption("custom", adminPortraitName(session, "custom")))
        else emptyList()

    NessieSectionHeader(session.adminText("settings.portraits.organisation.title"))
    AdminPersonalHint(session.adminText("settings.portraits.organisation.description"))
    AdminPersonalField(session.adminText("settings.portraits.organisation.style")) {
        NessieSelect(
            session.adminText("settings.portraits.organisation.style"), own.ifEmpty { "none" },
            { next ->
                if (next != "custom") {
                    val value: Any = if (next == "none") JSONObject.NULL else adminPortraitStyle(next)
                    write("organization", locked, value)
                }
            },
            options)
    }
    NessieSection {
        NessieSwitchRow(
            session.adminText("settings.portraits.organisation.lock"), locked,
            { write("organization", it, kept) },
            detail = session.adminText("settings.portraits.organisation.lockDescription"), isBusy = busy)
    }
}

@Composable
private fun AdminPortraitRedraw(
    session: AdminSession, summary: AdminPortraitRedrawCounts, started: Boolean, busy: Boolean, start: () -> Unit,
) {
    val free = summary.free
    val billed = summary.billed
    val uploaded = summary.uploaded
    val count = summary.count
    if (count == 0 && !started) return

    NessieSectionHeader(session.adminText("settings.portraits.redraw.title"))
    if (started) {
        AdminPersonalHint(
            if (count == 1) session.adminText("settings.portraits.redraw.started_one", "count" to count)
            else session.adminText("settings.portraits.redraw.started_other", "count" to count))
        return
    }
    AdminPersonalHint(
        if (count == 1) session.adminText("settings.portraits.redraw.outdated_one", "count" to count)
        else session.adminText("settings.portraits.redraw.outdated_other", "count" to count))
    if (free > 0) {
        AdminPersonalHint(
            if (free == 1) session.adminText("settings.portraits.redraw.free_one", "count" to free)
            else session.adminText("settings.portraits.redraw.free_other", "count" to free))
    }
    if (billed > 0) {
        AdminPersonalHint(
            if (billed == 1) session.adminText("settings.portraits.redraw.billed_one", "count" to billed)
            else session.adminText("settings.portraits.redraw.billed_other", "count" to billed))
    }
    if (uploaded > 0) {
        AdminPersonalHint(
            if (uploaded == 1) session.adminText("settings.portraits.redraw.uploaded_one", "count" to uploaded)
            else session.adminText("settings.portraits.redraw.uploaded_other", "count" to uploaded))
    }
    AdminPersonalButtons {
        NessieButton(
            if (count == 1) session.adminText("settings.portraits.redraw.action_one", "count" to count)
            else session.adminText("settings.portraits.redraw.action_other", "count" to count),
            start, isLoading = busy)
    }
}
