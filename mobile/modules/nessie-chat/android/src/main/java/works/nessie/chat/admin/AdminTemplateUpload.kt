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

/** Keep the ZIP in the system document provider and stream it through the current page grant. */
@Composable
internal fun AdminTemplateUpload(
    session: PageSession, item: JSONObject, busy: MutableState<Boolean>, completed: (JSONObject) -> Unit,
) {
    val resolver = LocalContext.current.contentResolver
    val latest by rememberUpdatedState(completed)
    var selected by remember { mutableStateOf<Uri?>(null) }
    var name by remember { mutableStateOf("") }
    var failure by remember { mutableStateOf<String?>(null) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) {
            name = ""
            failure = null
            selected = uri
        }
    }
    LaunchedEffect(selected) {
        val uri = selected ?: return@LaunchedEffect
        try {
            name = withContext(Dispatchers.IO) {
                resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
                    if (it.moveToFirst()) it.getString(0) else null
                }?.takeIf { it.isNotBlank() } ?: "package.zip"
            }
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            selected = null
            failure = item.text("error")
        }
    }
    NessiePageMargin {
        NessieFormField(item.text("label"), isRequired = true, help = item.text("detail"), error = failure) {
            NessieButton(name.ifBlank { item.text("label") }, {
                picker.launch(arrayOf("application/zip", "application/x-zip-compressed"))
            }, variant = NessieButtonVariant.Secondary, enabled = !busy.value, fullWidth = true)
        }
    }
    NessiePageMargin {
        NessieButton(item.text(if (busy.value) "progress" else "submit"), { busy.value = true },
            enabled = name.isNotBlank() && !busy.value && failure == null, fullWidth = true)
    }
    LaunchedEffect(busy.value) {
        if (!busy.value) return@LaunchedEffect
        try {
            val uri = checkNotNull(selected)
            check(session.uri.pathSegments.take(3) == listOf("admin", "advanced", "agent-templates"))
            val result = session.upload(uri.toString(), name, "application/zip",
                "/api/v1/agents/agent-templates/import", 64L * 1024 * 1024)
            latest(JSONObject().put("key", result.getJSONObject("template").getString("key"))
                .put("report", result.getJSONObject("report")))
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            val problems = (error as? PageFailure)?.details?.optJSONArray("problems")
            failure = buildString {
                append(item.text("error"))
                if (problems != null) for (i in 0 until problems.length()) appendLine().append(problems.optString(i))
            }
        } finally {
            busy.value = false
        }
    }
}
