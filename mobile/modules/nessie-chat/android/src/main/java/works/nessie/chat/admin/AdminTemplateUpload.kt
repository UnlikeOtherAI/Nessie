package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** Keep the ZIP in the system document provider and stream it through the current page grant. */
@Composable
internal fun AdminTemplateUpload(
    session: PageSession, item: JSONObject, busy: MutableState<Boolean>, completed: (JSONObject) -> Unit,
) {
    val latest by rememberUpdatedState(completed)
    var selected by remember { mutableStateOf<AdminDocument?>(null) }
    var failure by remember { mutableStateOf<String?>(null) }
    AdminFilePicker(session.copy, item, arrayOf("application/zip", "application/x-zip-compressed"),
        !busy.value, selected, failure) { document ->
        selected = document
        failure = if (document == null) item.text("error") else null
    }
    NessiePageMargin {
        NessieButton(item.text(if (busy.value) "progress" else "submit"), { busy.value = true },
            enabled = selected != null && !busy.value && failure == null, fullWidth = true)
    }
    LaunchedEffect(busy.value) {
        if (!busy.value) return@LaunchedEffect
        try {
            val file = checkNotNull(selected)
            check(session.uri.pathSegments.take(3) == listOf("admin", "advanced", "agent-templates"))
            val result = session.upload(file.uri.toString(), file.name, "application/zip",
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
