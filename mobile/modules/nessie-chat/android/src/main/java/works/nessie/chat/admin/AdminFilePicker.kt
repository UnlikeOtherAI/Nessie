package works.nessie.chat

import android.content.ContentResolver
import android.graphics.Bitmap
import android.net.Uri
import android.util.Base64
import java.io.ByteArrayOutputStream
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*

internal data class AdminDocument(val uri: Uri, val name: String)

@Composable
internal fun AdminFilePicker(
    copy: PageCopy, item: JSONObject, mimeTypes: Array<String>, enabled: Boolean, file: AdminDocument?, error: String?,
    selected: (AdminDocument?) -> Unit,
) {
    val resolver = LocalContext.current.contentResolver
    val latest by rememberUpdatedState(selected)
    var pending by remember { mutableStateOf<Uri?>(null) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) pending = uri
    }
    LaunchedEffect(pending) {
        val uri = pending ?: return@LaunchedEffect
        try {
            val name = withContext(Dispatchers.IO) {
                resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
                    if (it.moveToFirst()) it.getString(0) else null
                }?.takeIf { it.isNotBlank() }
            }
            latest(name?.let { AdminDocument(uri, it) })
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            latest(null)
        } finally {
            pending = null
        }
    }
    NessiePageMargin {
        NessieFormField(item.text("label"), isRequired = item.text("kind") in listOf("templateUpload", "pushUpload"),
            help = item.text("detail"), error = error) {
            NessieButton(file?.name ?: copy("Choose file"), { picker.launch(mimeTypes) },
                variant = NessieButtonVariant.Secondary, enabled = enabled && pending == null, fullWidth = true)
        }
    }
}

private suspend fun readDocument(resolver: ContentResolver, uri: Uri, limit: Int): ByteArray =
    withContext(Dispatchers.IO) {
        val data = ByteArrayOutputStream()
        checkNotNull(resolver.openInputStream(uri)).use { stream ->
            val buffer = ByteArray(32 * 1024)
            while (true) {
                val count = stream.read(buffer)
                if (count < 0) break
                require(data.size() + count <= limit)
                data.write(buffer, 0, count)
            }
        }
        data.toByteArray()
    }

private val evidenceTypes = arrayOf("application/pdf", "image/png", "image/jpeg")

@Composable
internal fun AdminDocumentPicker(
    session: PageSession, item: JSONObject, busy: MutableState<Boolean>, completed: (JSONObject) -> Unit,
) {
    val resolver = LocalContext.current.contentResolver
    var file by remember { mutableStateOf<AdminDocument?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    // Counts choices, so the same file chosen again after a failure is read again.
    var choice by remember { mutableIntStateOf(0) }
    var photo by remember { mutableStateOf<Bitmap?>(null) }
    val latest by rememberUpdatedState(completed)
    val profile = item.text("kind") == "profileAvatar"
    val avatar = item.text("kind") == "teamAvatar" || profile
    val workflow = item.text("kind") == "workflowFile"
    val theme = item.text("kind") == "themeArchive"
    val types = when {
        workflow -> arrayOf("application/json")
        theme -> arrayOf("application/zip", "application/x-zip-compressed")
        avatar -> arrayOf("image/png", "image/jpeg", "image/webp")
        else -> evidenceTypes
    }
    val limit = when {
        theme -> 128 * 1024
        avatar && !profile -> 1024 * 1024
        else -> 5_000_000
    }
    AdminFilePicker(session.copy, item, types, !busy.value && !item.optBoolean("disabled"), file, error) {
        file = it
        photo = null
        error = if (it == null) item.text("error") else null
        if (it != null && profile) choice++
        else latest(JSONObject().put("picked", it != null))
    }
    val crop = AdminCrop.of(item)
    photo?.let { chosen ->
        if (crop != null) NessiePageMargin {
            NessieAvatar(item.text("label"), image = rememberAdminCrop(chosen, crop),
                size = NessieAvatarSize.Xxl, shape = NessieAvatarShape.Tile)
        }
    }
    // A photo answers with its size, so the controller knows which way it can be moved.
    LaunchedEffect(choice) {
        val chosen = file
        if (choice == 0 || chosen == null) return@LaunchedEffect
        busy.value = true
        try {
            val decoded = withContext(Dispatchers.Default) {
                decodeAdminPhoto(readDocument(resolver, chosen.uri, limit))
            }
            photo = decoded
            latest(JSONObject().put("picked", true).put("width", decoded.width).put("height", decoded.height))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            error = item.text("error")
            latest(JSONObject().put("picked", false))
        } finally {
            busy.value = false
        }
    }
    val attempt = item.text("selected")
    LaunchedEffect(attempt) {
        if (attempt.isEmpty()) return@LaunchedEffect
        val result = JSONObject().put("attempt", attempt)
        busy.value = true
        try {
            val selected = checkNotNull(file)
            if (workflow) {
                check(session.uri.path == "/admin/automations" && session.uri.getQueryParameter("tab") == "workflows")
            } else if (theme) {
                check(session.showsPersonalSettings("appearance"))
            } else if (profile && item.has("fileId")) {
                val id = item.text("fileId")
                check(id == "new" || java.util.UUID.fromString(id).toString() == id.lowercase())
                check(session.uri.pathSegments == listOf("admin", "agents", id))
            } else if (profile) {
                check(session.showsPersonalSettings("profile") && session.uri.query == null ||
                    (session.uri.path == "/admin/organisation" && session.uri.query in listOf(null, "tab=profile")))
            } else if (avatar) {
                check(session.uri.pathSegments == listOf("admin", "teams", item.text("fileId")))
            } else {
                check(item.text("kind") == "smsEvidence")
                check(session.uri.pathSegments.take(2) == listOf("admin", "phone-numbers"))
            }
            if (crop != null) {
                val chosen = checkNotNull(photo)
                val picture = withContext(Dispatchers.Default) { crop.applied(chosen).png() }
                result.put("name", selected.name.substringBeforeLast('.') + ".png").put("type", "image/png")
                    .put("size", picture.size.toString())
                    .put("data", Base64.encodeToString(picture, Base64.NO_WRAP))
            } else {
                val type = withContext(Dispatchers.IO) { checkNotNull(resolver.getType(selected.uri)) }
                require(type in types)
                val data = readDocument(resolver, selected.uri, limit)
                result.put("name", selected.name).put("type", type).put("size", data.size.toString())
                if (!item.optBoolean("checked")) result.put("data", Base64.encodeToString(data, Base64.NO_WRAP))
            }
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            // A receipt without a file reports the failure to the application.
        } finally {
            busy.value = false
        }
        latest(result)
    }
}
