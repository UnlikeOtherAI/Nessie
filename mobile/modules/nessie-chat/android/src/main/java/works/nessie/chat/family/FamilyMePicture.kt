package works.nessie.chat

import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import works.nessie.ui.*

private const val PORTRAITS_PER_ROW = 4

/** Saves a PNG as the person's picture, through the one profile-picture path. */
private suspend fun PageSession.saveFamilyPicture(context: Context, account: JSONObject, picture: Bitmap) {
    withContext(Dispatchers.IO) {
        val file = File.createTempFile("avatar-", ".png", context.cacheDir)
        try {
            file.outputStream().use { check(picture.compress(Bitmap.CompressFormat.PNG, 100, it)) }
            val uri = Uri.fromFile(file).toString()
            if (account.obj("auth").text("providerType") == "uoa") {
                upload(uri, "avatar.png", "image/png", "/api/auth/me/avatar/uoa", method = "PUT")
            } else {
                val id = upload(uri, "avatar.png", "image/png").id
                exchange("/api/auth/me/avatar", "PATCH", JSONObject().put("avatarAttachmentId", id))
            }
        } finally {
            file.delete()
        }
    }
}

/**
 * The person's own picture as the family sees it, and the ways to change it: one of the family's
 * portraits or a photo.
 */
@Composable
internal fun FamilyMePicture(session: PageSession, account: JSONObject, colour: String, changed: () -> Unit) {
    val context = LocalContext.current
    val actions = rememberActions()
    var chosen by remember { mutableStateOf<String?>(null) }
    var revision by remember { mutableIntStateOf(0) }
    val user = account.obj("user")
    val failure = session.famHome("me.picture.saveFailed")
    val cache = remember(session, revision) { TranscriptPictures(session) }
    val held = rememberPersonPicture(cache, personPicturePaths(user, session.route.user))

    var cropping by remember { mutableStateOf<Bitmap?>(null) }
    val scope = rememberCoroutineScope()
    // A photo this phone cannot read never reaches the save.
    var unreadable by remember { mutableStateOf(false) }
    val problem = actions.error ?: failure.takeIf { unreadable }

    fun save(saved: () -> Unit = {}, read: suspend () -> Bitmap) {
        if (actions.busy != null) return
        unreadable = false
        actions.submit("family-picture", failure) {
            session.saveFamilyPicture(context, account, read())
            revision += 1
            session.emit("picture-replaced")
            saved()
            changed()
        }
    }
    val photos = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        // The photo to frame before it is saved, as the web's picture card asks.
        if (uri != null) scope.launch {
            actions.clearError()
            unreadable = false
            try {
                cropping = withContext(Dispatchers.IO) {
                    decodeAdminPhoto(checkNotNull(context.contentResolver.openInputStream(uri)).use { it.readBytes() })
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                unreadable = true
            }
        }
    }
    cropping?.let { photo ->
        FamilyMeCropSheet(
            session, photo, user.text("displayName"), saving = actions.busy != null, problem = problem,
            onClose = { cropping = null },
            use = { crop ->
                save(saved = { cropping = null; chosen = null }) {
                    withContext(Dispatchers.Default) { crop.applied(photo) }
                }
            },
        )
    }

    NessieSection {
        Column(
            Modifier.fillMaxWidth().padding(NessieSpace.s12),
            verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            NessieAvatar(
                user.text("displayName"),
                image = menuPicture(held.ifBlank { user.text("avatarUrl") }, account = true),
                size = NessieAvatarSize.Xxl,
            )
            Row(
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (colour.isNotEmpty()) FamilyColourDots(listOf(colour))
                NessieText(user.text("displayName"), role = NessieTextRole.Title)
            }
            NessieText(
                session.famHome("me.picture.seenByFamily"), role = NessieTextRole.Caption,
                color = NessieColorRole.InkMuted)
        }
    }
    NessieSection(title = session.famHome("me.picture.title")) {
        Column(Modifier.padding(NessieSpace.s12), verticalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
            FamilyArt.avatars.withIndex().chunked(PORTRAITS_PER_ROW).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
                    row.forEach { (index, name) ->
                        val art = familyArt(name) ?: return@forEach
                        val shape = RoundedCornerShape(NessieRadius.lg)
                        val outline = if (chosen == name)
                            Modifier.border(NessieSpace.s2, LocalNessiePalette.current.link, shape)
                        else Modifier
                        Image(
                            art,
                            session.famHome("me.picture.portrait", "number" to index + 1),
                            Modifier.weight(1f).aspectRatio(1f).clip(shape).then(outline)
                                .selectable(selected = chosen == name, role = Role.RadioButton) {
                                    chosen = name
                                    save {
                                        val bytes = checkNotNull(FamilyArt.bytes(context, name))
                                        checkNotNull(
                                            android.graphics.BitmapFactory.decodeStream(ByteArrayInputStream(bytes)))
                                    }
                                },
                        )
                    }
                }
            }
        }
        NessiePageMargin {
            NessieButton(
                session.famHome("me.picture.photo"),
                { photos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                icon = NessieIconName.Camera, fullWidth = true, isLoading = actions.busy != null,
            )
        }
        if (actions.busy != null) {
            NessiePageMargin {
                NessieText(
                    session.famHome("me.picture.saving"), role = NessieTextRole.Caption,
                    color = NessieColorRole.InkMuted)
            }
        }
        problem?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    }
}
