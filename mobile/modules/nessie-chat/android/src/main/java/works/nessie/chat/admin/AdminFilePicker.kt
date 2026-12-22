package works.nessie.chat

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
    item: JSONObject, mimeTypes: Array<String>, enabled: Boolean, file: AdminDocument?, error: String?,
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
            NessieButton(file?.name ?: item.text("label"), { picker.launch(mimeTypes) },
                variant = NessieButtonVariant.Secondary, enabled = enabled && pending == null, fullWidth = true)
        }
    }
}

private val evidenceTypes = arrayOf("application/pdf", "image/png", "image/jpeg")

@Composable
internal fun AdminDocumentPicker(
    session: PageSession, item: JSONObject, busy: MutableState<Boolean>, completed: (JSONObject) -> Unit,
) {
    val resolver = LocalContext.current.contentResolver
    var file by remember { mutableStateOf<AdminDocument?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    val latest by rememberUpdatedState(completed)
    val profile = item.text("kind") == "profileAvatar"
    val avatar = item.text("kind") == "teamAvatar" || profile
    val logo = item.text("kind") == "invoiceLogo"
    val workflow = item.text("kind") == "workflowFile"
    val theme = item.text("kind") == "themeArchive"
    val types = when {
        logo -> arrayOf("image/png", "image/jpeg")
        workflow -> arrayOf("application/json")
        theme -> arrayOf("application/zip", "application/x-zip-compressed")
        avatar -> arrayOf("image/png", "image/jpeg", "image/webp")
        else -> evidenceTypes
    }
    val limit = when {
        logo -> 2 * 1024 * 1024
        theme -> 128 * 1024
        avatar && !profile -> 1024 * 1024
        else -> 5_000_000
    }
    AdminFilePicker(item, types, !busy.value && !item.optBoolean("disabled"), file, error) {
        file = it
        error = if (it == null) item.text("error") else null
        latest(JSONObject().put("picked", it != null))
    }
    val attempt = item.text("selected")
    LaunchedEffect(attempt) {
        if (attempt.isEmpty()) return@LaunchedEffect
        val result = JSONObject().put("attempt", attempt)
        busy.value = true
        try {
            val selected = checkNotNull(file)
            if (logo) {
                check(session.uri.path == "/admin/finance" && session.uri.getQueryParameter("section") == "issuer"
                    && session.uri.getQueryParameter("tab") == "appearance")
            } else if (workflow) {
                check(session.uri.path == "/admin/automations" && session.uri.getQueryParameter("tab") == "workflows")
            } else if (theme) {
                check(session.uri.path == "/admin/personal/appearance")
            } else if (profile && item.has("fileId")) {
                val id = item.text("fileId")
                check(id == "new" || java.util.UUID.fromString(id).toString() == id.lowercase())
                check(session.uri.pathSegments == listOf("admin", "agents", id))
            } else if (profile) {
                check(session.uri.path == "/admin/personal/profile" ||
                    (session.uri.path == "/admin/organisation" && session.uri.query in listOf(null, "tab=profile")))
            } else if (avatar) {
                check(session.uri.pathSegments == listOf("admin", "teams", item.text("fileId")))
            } else {
                check(item.text("kind") == "smsEvidence")
                check(session.uri.pathSegments.take(2) == listOf("admin", "phone-numbers"))
            }
            withContext(Dispatchers.IO) {
                val type = checkNotNull(resolver.getType(selected.uri))
                require(type in types)
                val data = ByteArrayOutputStream()
                checkNotNull(resolver.openInputStream(selected.uri)).use { stream ->
                    val buffer = ByteArray(32 * 1024)
                    while (true) {
                        val count = stream.read(buffer)
                        if (count < 0) break
                        require(data.size() + count <= limit)
                        data.write(buffer, 0, count)
                    }
                }
                result.put("name", selected.name).put("type", type).put("size", data.size().toString())
                if (!item.optBoolean("checked")) {
                    result.put("data", Base64.encodeToString(data.toByteArray(), Base64.NO_WRAP))
                }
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
