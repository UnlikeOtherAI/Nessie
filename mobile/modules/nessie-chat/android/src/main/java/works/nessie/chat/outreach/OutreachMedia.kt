package works.nessie.chat

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.UUID

private val outreachMimes = arrayOf("image/png", "image/jpeg", "image/gif", "image/webp")

internal data class ClientsImageFile(val name: String, val mime: String)

internal suspend fun clientsImageFile(resolver: ContentResolver, uri: Uri, limit: Long): ClientsImageFile =
    withContext(Dispatchers.IO) {
        require(uri.scheme == "content")
        val mime = requireNotNull(resolver.getType(uri))
        require(mime in outreachMimes)
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use {
            require(it.moveToFirst() && !it.isNull(0) && !it.isNull(1))
            val size = it.getLong(1)
            require(size in 1..limit)
            ClientsImageFile(it.getString(0), mime)
        } ?: error("Document details missing")
    }

@Composable
internal fun OutreachEmailMedia(session: PageSession, actions: PageActions, append: (String) -> Unit) {
    fun label(key: String) = outreachCopy(session, key)
    val resolver = LocalContext.current.contentResolver
    val insert by rememberUpdatedState(append)
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) actions.submit("attach", label("m.pictureFormat")) {
            val file = clientsImageFile(resolver, uri, 10L * 1024 * 1024)
            val result = session.upload(uri.toString(), file.name, file.mime)
            UUID.fromString(result.id)
            val alt = file.name.replace("\\", "\\\\").replace("[", "\\[").replace("]", "\\]")
                .replace(Regex("[\r\n]"), " ")
            insert("![$alt](/api/attachments/${segment(result.id)})")
        }
    }
    var editingLink by remember { mutableStateOf(false) }
    var link by remember { mutableStateOf("") }
    PageButton(label("m.fromComputer"), actions.busy == null) { picker.launch(outreachMimes) }
    PageButton(label("f.link"), actions.busy == null) { editingLink = !editingLink }
    if (editingLink) {
        ClientMarketingField(label("f.linkUrl"), link, { link = it })
        val parsed = Uri.parse(link.trim())
        val valid = parsed.scheme in listOf("https", "http") && parsed.userInfo == null &&
            !parsed.host.isNullOrEmpty() && link.none { it == '<' || it == '>' || it.isISOControl() }
        PageButton(label("m.insert"), valid && actions.busy == null) {
            val url = link.trim()
            append("[$url](<$url>)")
            link = ""
            editingLink = false
        }
    }
}
