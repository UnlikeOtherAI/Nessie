package works.nessie.chat

import android.content.Context
import android.net.Uri
import androidx.compose.runtime.Composable
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** Chooses one file. The system grants access to that file only; nothing leaves the device here. */
@Composable
internal fun AdvancedFilePick(
    session: AdminSession, label: String, types: Array<String>, file: AdminDocument?, required: Boolean = false,
    help: String? = null, error: String? = null, enabled: Boolean = true, picked: (AdminDocument?) -> Unit,
) {
    // The shared picker reads its words and whether a file is needed from one item.
    val item = JSONObject().put("label", label).put("detail", help.orEmpty())
        .put("kind", if (required) "pushUpload" else "file")
    AdminFilePicker(session.page.copy, item, types, enabled, file, error, picked)
}

/** The kind of a chosen file as the system knows it. */
internal suspend fun advancedType(context: Context, uri: Uri): String = withContext(Dispatchers.IO) {
    context.contentResolver.getType(uri).orEmpty()
}
