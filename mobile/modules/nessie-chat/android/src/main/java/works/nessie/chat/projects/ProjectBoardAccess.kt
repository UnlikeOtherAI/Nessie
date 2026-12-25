package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private data class BoardWatchers(val watchers: List<JSONObject>, val users: List<JSONObject>)

/**
 * Who hears that a connected ticket changed remotely. The whole list is saved as it stands when the
 * choice is closed; an agent already on it is kept.
 */
@Composable
internal fun BoardWatchersTab(settings: BoardSettings, loaded: BoardSettingsBoard) {
    val session = settings.session
    val path = "${settings.boardPath}/watchers"
    if (!loaded.canModify) {
        NessieSection(
            title = session.proj("boardSettings.watchers"),
            footer = session.proj("boardSettings.watchersPermission"),
        ) {
            NessieEmptyState(session.proj("boardSettings.noWatchers"), icon = NessieIconName.Eye)
        }
        return
    }
    var choosing by remember { mutableStateOf(false) }
    var chosen by remember { mutableStateOf(emptyList<String>()) }
    var retries by remember { mutableIntStateOf(0) }
    val read = readPage(settings.boardId to "watchers", settings.actions.version + retries) {
        BoardWatchers(session.projRows(path), session.projRows("/api/v1/identity/users"))
    }
    val value = read.value
    if (value == null) {
        if (read.loading) {
            NessieSkeleton(variant = NessieSkeletonVariant.List)
        } else {
            NessieErrorState(session.proj("boardSettings.watchersLoadError"), onRetry = { retries++ })
        }
        return
    }
    val people = value.watchers.filter { it.text("kind") == "user" }
    val saved = people.map { it.text("recipientId") }

    NessieSection(
        title = session.proj("boardSettings.watchersTell"),
        footer = session.proj("boardSettings.watchersDescription", "boardName" to session.projBoardName(loaded.board)) +
            " " + session.proj("boardSettings.watchersAgentHint"),
    ) {
        people.forEach { watcher ->
            val title = watcher.text("displayName")
            NessieListRow(title, leading = NessieRowLeading.Avatar(title))
        }
        NessieListRow(
            session.proj("boardSettings.watchersPlaceholder"),
            leading = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Accent),
            onClick = {
                chosen = saved
                choosing = true
            },
        )
    }

    NessieSelectSheet(
        title = session.proj("boardSettings.watchers"),
        isPresented = choosing,
        onClose = {
            choosing = false
            if (chosen.toSet() != saved.toSet()) {
                val rows = JSONArray()
                value.watchers.filter { it.text("kind") != "user" }.forEach {
                    rows.put(JSONObject().put("kind", it.text("kind")).put("id", it.text("recipientId")))
                }
                chosen.forEach { rows.put(JSONObject().put("kind", "user").put("id", it)) }
                settings.change("boardSettings.watchersSaveError") {
                    session.exchange(path, "PUT", JSONObject().put("watchers", rows))
                }
            }
        },
        options = value.users.map { NessieOption(it.id, it.directoryName) },
        emptyTitle = session.proj("boardSettings.noWatchers"),
        values = chosen,
        onChangeValues = { chosen = it },
    )
}

private fun boardTeamName(team: JSONObject): String =
    listOf(team.text("orgName"), team.text("label")).filter { it.isNotEmpty() }.joinToString(" / ")

/** The other teams this live board is shared with, and what each may do with it. */
@Composable
internal fun BoardSharingTab(settings: BoardSettings) {
    val session = settings.session
    val path = "${settings.boardPath}/sharing"
    var sharing by remember { mutableStateOf(false) }
    var teamId by remember { mutableStateOf("") }
    var access by remember { mutableStateOf("read") }
    var retries by remember { mutableIntStateOf(0) }
    val read = readPage(settings.boardId to "sharing", settings.actions.version + retries) { session.projObj(path) }
    val value = read.value
    if (value == null) {
        if (read.loading) {
            NessieSkeleton(variant = NessieSkeletonVariant.List)
        } else {
            NessieErrorState(session.proj("boardSettings.loadError"), onRetry = { retries++ })
        }
        return
    }
    val teams = value.rows("teams")
    val shared = teams.filter { it.text("access").isNotEmpty() }
    val available = teams.filter { it.optBoolean("canGrant") && it.text("access").isEmpty() }
    val held = teams.firstOrNull { it.text("teamId") == teamId }
    val current = held?.text("access").orEmpty()
    val canEdit = value.optBoolean("canEdit")
    val canSave = held != null && !settings.busy && access != current &&
        (access.isEmpty() || (held.optBoolean("canGrant") && (access == "read" || canEdit)))

    NessieSection(
        title = session.proj("boardSharing.sharedTeams"), footer = session.proj("boardSharing.intro"),
    ) {
        if (shared.isEmpty()) {
            NessieEmptyState(
                session.proj("boardSharing.notShared"),
                message = session.proj("boardSharing.empty").takeIf { available.isEmpty() },
                icon = NessieIconName.Contacts,
            )
        }
        shared.forEach { team ->
            NessieListRow(
                team.text("label"),
                subtitle = team.text("orgName").ifEmpty { null },
                accessory = NessieRowAccessory.Pill(session.projShareAccessLabel(team.text("access"))),
                onClick = {
                    teamId = team.text("teamId")
                    access = team.text("access")
                    sharing = true
                },
            )
        }
        if (available.isNotEmpty()) {
            NessieListRow(
                session.proj(if (shared.isEmpty()) "boardSharing.first" else "boardSharing.share"),
                leading = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Accent),
                onClick = {
                    teamId = ""
                    access = "read"
                    sharing = true
                },
            )
        }
    }

    NessieSheet(
        title = session.proj(if (current.isEmpty()) "boardSharing.share" else "boardSharing.edit"),
        isPresented = sharing,
        onClose = { sharing = false },
        subtitle = held?.let(::boardTeamName),
        confirm = NessieSheetAction(title = session.proj("common.save"), enabled = canSave) {
            if (held != null) {
                val body = JSONObject()
                    .put("organizationId", held.text("organizationId"))
                    .put("teamId", held.text("teamId"))
                    .put("previousAccess", current.ifEmpty { null } ?: JSONObject.NULL)
                    .put("access", access.ifEmpty { null } ?: JSONObject.NULL)
                settings.change("boardSettings.saveError") {
                    session.exchange(path, "PUT", body)
                    sharing = false
                }
            }
        },
    ) {
        if (current.isEmpty()) {
            NessiePageMargin {
                NessieFormField(session.proj("boardSharing.team")) {
                    NessieSelect(
                        session.proj("boardSharing.choose"),
                        teamId,
                        { teamId = it },
                        listOf(NessieOption("", session.proj("boardSharing.choose"))) +
                            available.map { NessieOption(it.text("teamId"), boardTeamName(it)) },
                    )
                }
            }
        }
        val modes = listOf("read") + listOf("comment", "contribute", "write").filter { canEdit || current == it }
        val options = modes.map { NessieOption(it, session.proj("boardSharing.$it")) } +
            if (current.isEmpty()) emptyList() else listOf(NessieOption("", session.proj("boardSharing.none")))
        NessiePageMargin {
            NessieFormField(
                session.proj("boardSharing.access"),
                help = session.proj("boardSharing.assignedTicketsHelp").takeIf { access == "contribute" },
            ) {
                NessieSelect(session.proj("boardSharing.access"), access, { access = it }, options)
            }
        }
    }
}
