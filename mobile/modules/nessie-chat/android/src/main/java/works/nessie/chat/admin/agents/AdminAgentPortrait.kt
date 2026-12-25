package works.nessie.chat

import android.content.Context
import android.graphics.Bitmap
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*

private val portraitPresets = listOf(
    "friendly-professionals", "photo-professionals", "woodland-guides", "retro-helpers", "enchanted-desk",
    "little-nessies",
)

/** Picks a photo, frames it, and hands over the finished picture. Returns what opens the picker. */
@Composable
internal fun rememberAdminAgentPhoto(
    session: AdminSession,
    name: String,
    saving: Boolean,
    problem: String?,
    unreadable: () -> Unit,
    /** Called with the picture and with what closes the frame once it is kept. */
    use: (Bitmap, () -> Unit) -> Unit,
): () -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var cropping by remember { mutableStateOf<Bitmap?>(null) }
    val photos = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) scope.launch {
            try {
                cropping = withContext(Dispatchers.IO) {
                    decodeAdminPhoto(checkNotNull(context.contentResolver.openInputStream(uri)).use { it.readBytes() })
                }
            } catch (gone: CancellationException) {
                throw gone
            } catch (_: Exception) {
                unreadable()
            }
        }
    }
    cropping?.let { photo ->
        val words = PhotoCropWords(
            session.adminText("agents.avatar.editTitle"), session.adminText("agents.avatar.cropDescription"),
            session.adminText("agents.avatar.useAvatar"), session.adminText("common.crop.zoom"),
            session.adminText("settings.avatar.horizontal"), session.adminText("settings.avatar.vertical"),
        )
        PhotoCropSheet(
            photo, name, words, saving = saving, problem = problem, onClose = { cropping = null },
            use = { crop ->
                scope.launch {
                    val picture = withContext(Dispatchers.Default) { crop.applied(photo) }
                    use(picture) { cropping = null }
                }
            },
        )
    }
    return { photos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }
}

/** Stores a finished picture and returns what it is kept as. */
internal suspend fun adminAgentUpload(session: AdminSession, context: Context, picture: Bitmap): String =
    picture.asPngUpload(context) { uri -> session.page.upload(uri, "agent-avatar.png", "image/png").id }

/** An agent's picture: draw one, bring one, or go back to its initials. */
@Composable
internal fun AdminAgentPortrait(
    session: AdminSession,
    agent: AdminAgentRecord,
    /** What the picture should look like it does. */
    draft: AdminAgentDraft,
    changed: () -> Unit,
    close: () -> Unit,
) {
    val actions = rememberAdminAgentActions(session)
    val stored = agent.value.text("avatarAttachmentId")
    val path = AdminAgentPath.agent(agent.id, "/avatar")
    var preview by remember { mutableStateOf<JSONObject?>(null) }
    val drawn = preview
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        NessieAvatar(
            agent.name, image = adminAgentPicture(session, drawn?.text("avatarAttachmentId") ?: stored),
            icon = NessieIconName.Bot, size = NessieAvatarSize.Xxl, shape = NessieAvatarShape.Tile,
        )
    }
    AdminAgentProblem(actions)
    if (drawn == null) {
        Drawing(session, agent, draft, actions, onDrawn = { preview = it }, changed = changed, close = close)
        return
    }
    AdminAgentButton(
        session.adminText("agents.avatar.useThis"), variant = NessieButtonVariant.Primary,
        busy = actions.busy != null,
    ) {
        actions.run("use", session.adminText("agents.avatar.replaceFailed")) {
            session.patch(
                path,
                agentBody(
                    "avatarAttachmentId" to drawn.text("avatarAttachmentId"),
                    "avatarBackgroundColor" to drawn.text("avatarBackgroundColor"),
                ),
            )
            changed()
            close()
        }
    }
    AdminAgentButton(session.adminText("agents.avatar.discard"), enabled = actions.busy == null) {
        actions.clear()
        preview = null
    }
}

@Composable
private fun Drawing(
    session: AdminSession, agent: AdminAgentRecord, draft: AdminAgentDraft, actions: AdminAgentActions,
    onDrawn: (JSONObject) -> Unit, changed: () -> Unit, close: () -> Unit,
) {
    val context = LocalContext.current
    val path = AdminAgentPath.agent(agent.id, "/avatar")
    val free = actions.busy == null
    var prompt by remember { mutableStateOf("") }
    var preset by remember { mutableStateOf("") }
    var removing by remember { mutableStateOf(false) }
    val pick = rememberAdminAgentPhoto(
        session, agent.name, saving = !free, problem = actions.problem,
        unreadable = { actions.fail("photo", session.adminText("agents.avatar.chooseImage")) },
    ) { picture, done ->
        actions.run("upload", session.adminText("agents.avatar.saveFailed")) {
            val id = adminAgentUpload(session, context, picture)
            session.patch(path, agentBody("avatarAttachmentId" to id))
            done()
            changed()
            close()
        }
    }
    AdminAgentLoad(
        session,
        AdminAgentPath.query(
            "/api/v1/workflows/settings/scoped", "keys" to "agentAvatar.style", "scope" to "user",
            "teamId" to session.viewer.teamId,
        ),
        quiet = true,
    ) { answer ->
        val setting = answer.obj("data").rows("settings").firstOrNull() ?: JSONObject()
        PortraitStyle(session, setting, preset, free) { preset = it }
    }
    AdminAgentField(
        session.adminText("agents.avatar.describe"), help = session.adminText("agents.avatar.costNote"),
    ) {
        NessieTextArea(
            prompt, { prompt = it }, session.adminText("agents.avatar.promptPlaceholder"), enabled = free,
        )
    }
    val drawing = actions.busy == "generate"
    AdminAgentButton(
        if (drawing) session.adminText("agents.avatar.generating") else session.adminText("agents.avatar.generate"),
        icon = NessieIconName.Sparkles, variant = NessieButtonVariant.Primary, busy = drawing, enabled = free,
    ) {
        val body = agentBody(
            "name" to draft.name, "role" to draft.role.trim().ifEmpty { "assistant" },
            "systemPrompt" to draft.instructions,
        )
        if (prompt.isNotBlank()) body.put("instructions", prompt.trim())
        if (preset.isNotEmpty()) body.put("style", agentBody("preset" to preset))
        actions.run("generate", session.adminText("agents.avatar.generateFailed")) {
            onDrawn(session.post("$path/generate", body))
        }
    }
    AdminAgentButton(
        session.adminText("agents.avatar.uploadImage"), icon = NessieIconName.Upload, enabled = free, onClick = pick,
    )
    if (agent.value.text("avatarAttachmentId").isEmpty()) return
    AdminAgentButton(
        session.adminText("agents.avatar.removeImage"), icon = NessieIconName.Trash, destructive = true,
        enabled = free,
    ) { removing = true }
    NessieConfirm(
        removing, session.adminText("agents.avatar.removeTitle"), session.adminText("agents.avatar.removeImage"),
        session.adminText("common.cancel"),
        onConfirm = {
            actions.run("remove", session.adminText("agents.avatar.removeFailed")) {
                session.patch(path, agentBody("avatarAttachmentId" to null))
                changed()
            }
        },
        onDismiss = { removing = false }, message = session.adminText("agents.avatar.removeWarning"),
    )
}

/** The style in force, and the others for this one picture unless somebody fixed it. */
@Composable
private fun PortraitStyle(
    session: AdminSession, setting: JSONObject, preset: String, enabled: Boolean, onPreset: (String) -> Unit,
) {
    fun name(style: String): String = session.adminText("settings.portraits.styles." + style + ".name")
    val current = setting.obj("value").text("preset").ifEmpty { portraitPresets.first() }
    val locked = setting.opt("canEdit") == false
    val words = "style" to name(current)
    val usual = when (setting.text("setAtScope")) {
        "user" -> session.adminText("agents.avatar.ownStyleOption", words)
        "organization" -> session.adminText("agents.avatar.organisationStyleOption", words)
        else -> session.adminText("agents.avatar.teamStyleOption", words)
    }
    AdminAgentStack {
        if (locked) {
            NessieSection { NessieValueRow(session.adminText("agents.avatar.style"), usual) }
        } else {
            AdminAgentField(session.adminText("agents.avatar.style")) {
                NessieSelect(
                    usual, preset, onPreset,
                    listOf(NessieOption("", usual)) +
                        portraitPresets.filter { it != current }.map { NessieOption(it, name(it)) },
                    enabled = enabled,
                )
            }
        }
        NessieSection {
            NessieListRow(
                session.adminText("agents.avatar.openTeamStyle"),
                subtitle = if (locked) session.adminText("agents.avatar.lockedHelp")
                else session.adminText("agents.avatar.oneOffHelp"),
                leading = NessieRowLeading.Icon(NessieIconName.Appearance),
                accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/admin/personal/appearance?tab=portraits") },
            )
        }
    }
}
