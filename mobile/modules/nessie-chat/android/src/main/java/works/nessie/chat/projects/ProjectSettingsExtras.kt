package works.nessie.chat

import android.graphics.Bitmap
import android.util.Log
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private fun PageSession.projectCropWords() = PhotoCropWords(
    proj("editDialog.cropperTitle"), proj("editDialog.cropperDescription"), proj("editDialog.usePhoto"),
    proj("crop.zoom"), proj("crop.horizontal"), proj("crop.vertical"),
)

/** The project's picture: an emoji or a photo, never both. */
@Composable
internal fun ProjectPictureSetting(writer: ProjectWriter, project: JSONObject, canModify: Boolean) {
    val session = writer.session
    val context = LocalContext.current
    val held = project.text("avatarEmoji")
    var emoji by remember(held) { mutableStateOf(held) }
    var cropping by remember { mutableStateOf<Bitmap?>(null) }
    val scope = rememberCoroutineScope()
    val photos = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        // The photo to frame before it is saved, as the web's cropper asks.
        if (uri != null) scope.launch {
            writer.actions.clearError()
            try {
                cropping = withContext(Dispatchers.IO) {
                    decodeAdminPhoto(checkNotNull(context.contentResolver.openInputStream(uri)).use { it.readBytes() })
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                Log.i("NessieProjects", "A project photo was not read", error)
                writer.toast = NessieToast(session.proj("editDialog.uploadFailed"))
            }
        }
    }
    cropping?.let { photo ->
        PhotoCropSheet(
            photo, project.text("name"), session.projectCropWords(), saving = writer.actions.busy == "picture",
            problem = writer.actions.error, onClose = { cropping = null },
            use = { crop ->
                writer.change("picture", session.proj("editDialog.uploadFailed")) {
                    val picture = withContext(Dispatchers.Default) { crop.applied(photo) }
                    val uploaded = picture.asPngUpload(context) { uri ->
                        session.upload(uri, "project-avatar.png", "image/png")
                    }
                    session.exchange(
                        writer.path, "PATCH",
                        JSONObject().put("avatarAttachmentId", uploaded.id).put("avatarEmoji", JSONObject.NULL),
                    )
                    cropping = null
                }
            },
        )
    }
    val save: (JSONObject) -> Unit = { body ->
        writer.change(
            "picture", session.proj("projectSettings.changeRefusal.generic"), session::projChangeRefusal,
        ) { session.exchange(writer.path, "PATCH", body) }
    }
    val hasPhoto = project.text("avatarAttachmentId").isNotEmpty()
    if (hasPhoto) NessiePageMargin {
        NessieAvatar(
            project.text("name"), image = rememberProjectPicture(session, project), icon = NessieIconName.Folder,
            size = NessieAvatarSize.Xl, shape = NessieAvatarShape.Tile,
        )
    }
    NessiePageMargin {
        NessieFormField(session.proj("projectSettings.picture"), help = session.proj("editDialog.photoHint")) {
            NessieTextField(emoji, { emoji = it }, session.proj("projectSettings.chooseEmoji"), enabled = canModify)
        }
    }
    if (!canModify) return
    val typed = emoji.trim()
    NessiePageMargin {
        NessieButton(
            session.proj("common.save"),
            onClick = { save(JSONObject().put("avatarEmoji", typed.ifEmpty { JSONObject.NULL })) },
            fullWidth = true,
            isLoading = writer.actions.busy == "picture",
            enabled = typed != held,
        )
    }
    NessieSection {
        NessieListRow(
            session.proj(if (hasPhoto) "editDialog.replacePhoto" else "editDialog.uploadPhoto"),
            leading = NessieRowLeading.Icon(NessieIconName.Image, NessieTone.Accent),
            onClick = {
                photos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
            },
        )
        if (hasPhoto) {
            NessieListRow(
                session.proj("common.remove"),
                leading = NessieRowLeading.Icon(NessieIconName.Trash, NessieTone.Danger),
                destructive = true,
                onClick = { save(JSONObject().put("avatarAttachmentId", JSONObject.NULL)) },
            )
        }
    }
}

/** The sections a person who never chose an order has, in the web's order. */
private val defaultSections =
    listOf("channels", "comms", "finance", "projects", "dev", "knowledge", "admin", "search")

/** The project as a tab of this person's own, in this team. It needs no right to change the project. */
@Composable
internal fun ProjectShortcutSetting(writer: ProjectWriter) {
    val session = writer.session
    val scope = rememberCoroutineScope()
    val entry = "project:${writer.projectId}"
    var order by remember(writer.projectId) { mutableStateOf<List<String>?>(null) }
    var failed by remember { mutableStateOf(false) }
    val read = readPage(writer.projectId to "shortcut", writer.version) {
        val saved = session.projObj("/api/auth/me").obj("user").obj("preferences").obj("navigationSections")
            .optJSONArray(session.route.team)
        saved?.let { values -> List(values.length()) { values.getString(it) } } ?: defaultSections
    }
    LaunchedEffect(read.value) { read.value?.let { order = it } }
    val ids = order.orEmpty()
    val checked = entry in ids
    val full = !checked && ids.size >= 80
    NessieSection(footer = if (failed) session.proj("projectSettings.navigationShortcutError") else null) {
        NessieSwitchRow(
            session.proj("projectSettings.navigationShortcut"),
            value = checked,
            onChange = { on ->
                val before = order ?: return@NessieSwitchRow
                val rest = before.filter { it != entry }
                val next = if (on) rest.take(2) + entry + rest.drop(2) else rest
                order = next
                scope.launch {
                    try {
                        session.exchange(
                            "/api/auth/me/navigation-sections", "PATCH",
                            JSONObject().put("teamId", session.route.team).put("order", JSONArray(next)),
                        )
                        failed = false
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (error: Exception) {
                        Log.i("NessieProjects", "A shortcut was not saved", error)
                        order = before
                        failed = true
                    }
                }
            },
            lockedReason = when {
                order == null -> ""
                full -> session.proj("projectSettings.navigationShortcutLimit")
                else -> null
            },
        )
    }
}

/** Whether the Overview points out missing software tooling, and the checks marked "Not needed". */
@Composable
internal fun ProjectQualitySetting(writer: ProjectWriter, canModify: Boolean) {
    val session = writer.session
    val path = "${writer.path}/quality-readiness"
    val read = readPage(writer.projectId to "quality", writer.version) { session.projObj(path) }
    val data = read.value ?: return
    val update: (JSONObject) -> Unit = { body ->
        writer.change("quality", session.proj("qualityReadiness.updateFailed")) {
            session.exchange(path, "PUT", body)
        }
    }
    NessieSection {
        NessieSwitchRow(
            session.proj("qualityReadiness.settingsLabel"),
            value = data.optBoolean("isSoftwareProject"),
            onChange = { on ->
                val body = JSONObject()
                update(if (on) body.put("enabled", true).put("hidden", false) else body.put("hidden", true))
            },
            detail = session.proj("qualityReadiness.settingsDescription"),
            isBusy = writer.actions.busy == "quality",
            lockedReason = if (canModify) null else session.proj("projectSettings.permission"),
        )
    }
    val dismissed = data.rows("checks").filter { it.text("status") == "dismissed" }
    if (dismissed.isEmpty()) return
    NessieSection(title = session.proj("qualityReadiness.dismissedHeading")) {
        dismissed.forEach { check ->
            NessieListRow(
                session.proj("qualityReadiness.items.${check.text("id")}.title"),
                meta = session.proj("qualityReadiness.restore").takeIf { canModify },
                onClick = if (canModify) {
                    { update(JSONObject().put("restoreCheckId", check.text("id"))) }
                } else {
                    null
                },
            )
        }
    }
}
