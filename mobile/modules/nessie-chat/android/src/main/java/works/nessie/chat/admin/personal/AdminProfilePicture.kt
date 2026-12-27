package works.nessie.chat

import android.content.ContentResolver
import android.graphics.Bitmap
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.platform.LocalContext
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*

private const val ADMIN_AVATAR_LIMIT = 5_000_000

/**
 * Choose, crop and save the person's photo, or remove it. Where it is stored depends on who owns the
 * profile: UnlikeOtherAuthenticator accounts relay it there, other deployments keep the upload here.
 */
@Composable
internal fun AdminProfilePicture(session: AdminSession, portrait: Painter?, changed: () -> Unit) {
    val context = LocalContext.current
    val actions = rememberActions()
    val scope = rememberCoroutineScope()
    var photo by remember { mutableStateOf<Bitmap?>(null) }
    var unreadable by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf(false) }
    val saveFailed = session.adminText("settings.avatar.saveFailed")
    val removeFailed = session.adminText("settings.avatar.removeFailed")
    val problem = actions.error ?: saveFailed.takeIf { unreadable }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) scope.launch {
            actions.clearError()
            unreadable = false
            try {
                photo = adminReadPhoto(context.contentResolver, uri)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                unreadable = true
            }
        }
    }

    AdminPersonalHint(
        if (session.viewer.isUoa) session.adminText("settings.avatar.uoaHint")
        else session.adminText("settings.avatar.customHint"))
    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
        NessieAvatar(
            session.viewer.displayName, image = portrait, size = NessieAvatarSize.Xxl,
            shape = NessieAvatarShape.Tile)
    }
    AdminPersonalButtons {
        NessieButton(
            // UnlikeOtherAI may be showing an image nobody uploaded.
            if (session.viewer.isUoa || portrait == null) session.adminText("settings.avatar.uploadPhoto")
            else session.adminText("settings.avatar.replacePhoto"),
            { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
            icon = NessieIconName.Camera, isLoading = actions.busy != null)
        if (portrait != null) {
            NessieButton(session.adminText("settings.avatar.remove"), { removing = true }, destructive = true)
        }
    }
    AdminPersonalHint(session.adminText("settings.avatar.fileHint"))
    AdminPersonalProblem(problem)

    photo?.let { chosen ->
        PhotoCropSheet(
            chosen, session.viewer.displayName,
            PhotoCropWords(
                session.adminText("settings.avatar.title"),
                session.adminText("settings.avatar.cropperDescription"),
                session.adminText("settings.avatar.savePhoto"),
                session.adminText("common.crop.zoom"),
                session.adminText("settings.avatar.horizontal"),
                session.adminText("settings.avatar.vertical"),
            ),
            saving = actions.busy != null, problem = actions.error,
            onClose = { photo = null },
            use = { crop ->
                actions.adminSave(session, failure = saveFailed) {
                    val square = withContext(Dispatchers.Default) { crop.applied(chosen) }
                    square.asPngUpload(context) { uri ->
                        if (session.viewer.isUoa) {
                            session.page.upload(
                                uri, "avatar.png", "image/png", "/api/auth/me/avatar/uoa", method = "PUT")
                        } else {
                            val stored = session.page.upload(uri, "avatar.png", "image/png").id
                            session.patch("/api/auth/me/avatar", JSONObject().put("avatarAttachmentId", stored))
                        }
                    }
                    session.pictureReplaced()
                    photo = null
                    changed()
                }
            },
        )
    }
    NessieConfirm(
        removing, session.adminText("settings.avatar.removeConfirmationTitle"),
        session.adminText("settings.avatar.remove"), session.adminText("settings.common.cancel"),
        onConfirm = {
            removing = false
            actions.adminSave(session, "remove", removeFailed) {
                if (session.viewer.isUoa) {
                    session.delete("/api/auth/me/avatar/uoa")
                } else {
                    session.patch("/api/auth/me/avatar", JSONObject().put("avatarAttachmentId", JSONObject.NULL))
                }
                session.pictureReplaced()
                changed()
            }
        },
        onDismiss = { removing = false },
        message = session.adminText(
            "settings.avatar.removeConfirmation", "title" to session.adminText("settings.avatar.title")),
    )
}

private suspend fun adminReadPhoto(resolver: ContentResolver, uri: Uri): Bitmap = withContext(Dispatchers.IO) {
    val data = ByteArrayOutputStream()
    checkNotNull(resolver.openInputStream(uri)).use { stream ->
        val buffer = ByteArray(32 * 1024)
        while (true) {
            val count = stream.read(buffer)
            if (count < 0) break
            require(data.size() + count <= ADMIN_AVATAR_LIMIT)
            data.write(buffer, 0, count)
        }
    }
    decodeAdminPhoto(data.toByteArray())
}
