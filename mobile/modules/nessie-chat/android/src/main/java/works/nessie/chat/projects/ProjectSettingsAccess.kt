package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONObject
import works.nessie.ui.*

private data class ProjectComputers(val shared: List<JSONObject>, val mine: List<JSONObject>)

private fun computerPresence(computer: JSONObject): String = when (computer.text("status")) {
    "online" -> if (computer.text("ownerPausedAt").isEmpty()) "online" else "ownerPaused"
    "paused" -> "paused"
    "error" -> "error"
    "revoked" -> "disconnected"
    else -> "offline"
}

/** Settings › Computers: the machines shared with this project or its team. Sharing stays on the computer. */
@Composable
internal fun ProjectSettingsComputers(writer: ProjectWriter) {
    val session = writer.session
    var sharing by remember { mutableStateOf(false) }
    val read = readPage(writer.projectId to "computers", writer.version) {
        ProjectComputers(
            session.projRows("/api/v1/executors?projectId=${segment(writer.projectId)}"),
            session.projRows("/api/v1/executors").filter { it.optBoolean("pairedByViewer") },
        )
    }
    val held = read.value
    if (held == null) {
        if (read.failed) {
            NessieErrorState(session.proj("projectSettings.computers.loadError"), onRetry = writer.actions::refresh)
        } else {
            NessieSkeleton(variant = NessieSkeletonVariant.List)
        }
        return
    }
    val open: (String) -> Unit = { path -> sharing = false; session.open(path) }

    NessieSection(
        title = session.proj("projectSettings.computers.title"),
        footer = session.proj("projectSettings.computers.description"),
    ) {
        held.shared.forEach { computer ->
            NessieListRow(
                computer.text("label"),
                subtitle = session.proj("computersHome.presence.${computerPresence(computer)}.label"),
                leading = NessieRowLeading.Icon(NessieIconName.Computer, NessieTone.Neutral),
                accessory = NessieRowAccessory.Chevron,
                onClick = { open("/admin/computers/${segment(computer.id)}") },
            )
        }
        if (held.shared.isEmpty()) {
            NessieEmptyState(session.proj("projectSettings.computers.empty"), icon = NessieIconName.Computer)
        }
    }
    NessieSection {
        NessieListRow(
            session.proj("projectSettings.computers.share"),
            leading = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Accent),
            onClick = { sharing = true },
        )
    }
    NessieSheet(
        session.proj("projectSettings.computers.share"), isPresented = sharing, onClose = { sharing = false },
    ) {
        NessieSection {
            held.mine.forEach { computer ->
                NessieListRow(
                    computer.text("label"),
                    accessory = NessieRowAccessory.Chevron,
                    onClick = { open("/admin/computers/${segment(computer.id)}?tab=people") },
                )
            }
            if (held.mine.isEmpty()) {
                NessieEmptyState(
                    session.proj("projectSettings.computers.noPaired"), icon = NessieIconName.Computer,
                )
            }
            NessieListRow(
                session.proj("projectSettings.computers.all"),
                accessory = NessieRowAccessory.Chevron,
                onClick = { open("/admin/computers") },
            )
        }
    }
}

/** Settings › Verification: the deployed site a merged change is checked on. */
@Composable
internal fun ProjectSettingsVerification(writer: ProjectWriter, canModify: Boolean) {
    val session = writer.session
    val path = "${writer.path}/live-verification"
    val read = readPage(writer.projectId to "verification", writer.version) { session.projObj(path) }
    val projects = readPage(writer.projectId to "verification-projects", writer.version) {
        session.projRows("/api/v1/tasks/projects")
    }
    val held = read.value
    if (held == null) {
        if (read.failed) {
            NessieErrorState(session.proj("verification.loadError"), onRetry = writer.actions::refresh)
        } else {
            NessieSkeleton(variant = NessieSkeletonVariant.Detail)
        }
        return
    }
    val target = held.obj("target")
    val saved = target.toString()
    var url by remember(saved) { mutableStateOf(target.text("url")) }
    var repository by remember(saved) { mutableStateOf(target.text("forgejoRepository")) }
    var sandboxProject by remember(saved) { mutableStateOf(target.obj("sandbox").text("projectId")) }
    var sandboxBoard by remember(saved) { mutableStateOf(target.obj("sandbox").text("boardId")) }
    val boards = readPage(writer.projectId to "sandbox-boards-$sandboxProject", writer.version) {
        if (sandboxProject.isEmpty()) {
            emptyList()
        } else {
            session.projRows("/api/v1/tasks/projects/${segment(sandboxProject)}/boards")
                .filter { it.text("managedSourceId").isEmpty() }
        }
    }
    val editable = canModify && held.opt("canManage") != false
    val put: (Any) -> Unit = { value ->
        writer.change("verification", session.proj("verification.saveError")) {
            session.exchange(path, "PUT", JSONObject().put("target", value))
        }
    }
    val addressKeys = KeyboardOptions(keyboardType = KeyboardType.Uri)

    NessiePageMargin {
        NessieText(
            session.proj("verification.settingsHelp"),
            role = NessieTextRole.Footnote,
            color = NessieColorRole.InkMuted,
        )
    }
    if (held.optBoolean("required")) {
        NessiePageMargin { NessieNotice(session.proj("verification.required"), tone = NessieTone.Info) }
    }
    NessiePageMargin {
        NessieFormField(session.proj("verification.environment"), isRequired = true) {
            NessieTextField(
                url, { url = it }, "https://api.nessie.works", enabled = editable, keyboardOptions = addressKeys,
            )
        }
    }
    NessiePageMargin {
        NessieFormField(session.proj("verification.authority.repository")) {
            NessieTextField(
                repository, { repository = it }, session.proj("verification.authority.repository"),
                enabled = editable, keyboardOptions = addressKeys,
            )
        }
    }
    NessiePageMargin {
        NessieFormField(session.proj("verification.sandboxProject")) {
            NessieSelect(
                session.proj("verification.sandboxProject"),
                value = sandboxProject,
                onChange = { sandboxProject = it; sandboxBoard = "" },
                options = listOf(NessieOption("", session.proj("verification.none"))) +
                    projects.value.orEmpty().map { NessieOption(it.id, it.text("name")) },
                enabled = editable,
            )
        }
    }
    if (sandboxProject.isNotEmpty()) {
        NessiePageMargin {
            NessieFormField(session.proj("verification.sandboxBoard")) {
                NessieSelect(
                    session.proj("verification.chooseBoard"),
                    value = sandboxBoard,
                    onChange = { sandboxBoard = it },
                    options = listOf(NessieOption("", session.proj("verification.chooseBoard"))) +
                        boards.value.orEmpty().map { NessieOption(it.id, session.projBoardName(it)) },
                    enabled = editable,
                )
            }
        }
    }
    if (!editable) return
    NessiePageMargin {
        NessieButton(
            session.proj("verification.save"),
            onClick = {
                val next = JSONObject().put("url", url.trim())
                if (repository.isNotBlank()) next.put("forgejoRepository", repository.trim())
                if (sandboxProject.isNotEmpty()) {
                    next.put("sandbox", JSONObject().put("projectId", sandboxProject).put("boardId", sandboxBoard))
                }
                put(next)
            },
            variant = NessieButtonVariant.Primary,
            fullWidth = true,
            isLoading = writer.actions.busy == "verification",
            enabled = url.isNotBlank() && (sandboxProject.isEmpty() || sandboxBoard.isNotEmpty()),
        )
    }
    if (held.opt("target") is JSONObject) {
        NessiePageMargin {
            NessieButton(
                session.proj("verification.clear"),
                onClick = { put(JSONObject.NULL) },
                fullWidth = true,
                enabled = !writer.busy,
            )
        }
    }
}
