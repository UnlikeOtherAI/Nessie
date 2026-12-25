package works.nessie.chat

import android.net.Uri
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
