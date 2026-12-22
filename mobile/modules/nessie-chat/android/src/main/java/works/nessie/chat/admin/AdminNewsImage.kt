package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

private const val imageMaxBytes = 5L * 1024 * 1024
private val imageTypes = arrayOf("image/png", "image/jpeg", "image/webp", "image/gif")

@Composable
internal fun AdminImagePicker(
    session: PageSession, item: JSONObject, busy: MutableState<Boolean>, completed: (JSONObject) -> Unit,
) {
    val signature = item.text("kind") == "signatureImage"
    val limit = if (signature) 500_000L else imageMaxBytes
    val resolver = LocalContext.current.contentResolver
    val latest by rememberUpdatedState(completed)
    var selected by remember { mutableStateOf<AdminDocument?>(null) }
    var failure by remember { mutableStateOf<String?>(null) }
    var mime by remember { mutableStateOf<String?>(null) }
    AdminFilePicker(session.copy, item, imageTypes, !busy.value && !item.optBoolean("disabled"), selected, failure) {
        selected = it
        if (it == null) {
            failure = item.text("error")
            latest(JSONObject().put("picked", false))
        }
    }
    LaunchedEffect(selected) {
        val file = selected ?: return@LaunchedEffect
        busy.value = true
        try {
            mime = withContext(Dispatchers.IO) {
                val type = resolver.getType(file.uri)
                require(type != null && type in imageTypes)
                resolver.openAssetFileDescriptor(file.uri, "r")?.use { require(it.length <= limit) }
                type
            }
            failure = null
            latest(JSONObject().put("picked", true))
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            selected = null
            failure = item.text("error")
            latest(JSONObject().put("picked", false))
        } finally {
            busy.value = false
        }
    }
    val attempt = item.text("selected")
    LaunchedEffect(attempt) {
        if (attempt.isEmpty()) return@LaunchedEffect
        busy.value = true
        val receipt = JSONObject().put("attempt", attempt)
        try {
            val file = checkNotNull(selected)
            val path = if (signature) {
                check(session.uri.pathSegments == listOf("admin", "email-addresses"))
                "/api/v1/knowledge/uploads"
            } else {
                val id = item.text("fileId")
                check(session.uri.pathSegments == listOf("admin", "advanced", "announcements"))
                check(UUID.fromString(id).toString().equals(id, ignoreCase = true))
                "/api/v1/billing-platform/platform/announcements/news/$id/image"
            }
            val result = session.upload(file.uri.toString(), file.name, checkNotNull(mime), path, limit)
            if (signature) receipt.put("attachmentId", result.getString("id"))
            else receipt.put("imageUrl", result.getString("imageUrl"))
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            // A receipt without a URL keeps the draft and offers another upload attempt.
        } finally {
            busy.value = false
        }
        latest(receipt)
    }
}
