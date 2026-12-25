package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** Only the completion signal leaves this sheet. Never persist the provider key as a form draft. */
@Composable
internal fun AdminBrowserSetup(
    session: PageSession, item: JSONObject, busy: MutableState<Boolean>, completed: () -> Unit,
) {
    var key by remember(session.route.owner) { mutableStateOf("") }
    var project by remember(session.route.owner) { mutableStateOf(item.text("project")) }
    var attempted by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val latest by rememberUpdatedState(completed)
    val required = item.text("requiredMessage")
    val missingKey = attempted && key.isBlank()
    SecretOnScreen(key.isNotEmpty())
    val missingProject = attempted && project.isBlank()
    NessiePageMargin {
        NessieFormField(item.text("label"), isRequired = true, error = if (missingKey) required else null) {
            NessieTextField(key, { key = it }, item.text("placeholder"), isSecure = true,
                hasError = missingKey, enabled = !busy.value)
        }
    }
    NessiePageMargin {
        NessieFormField(item.text("projectLabel"), isRequired = true, help = item.text("detail"),
            error = if (missingProject) required else null) {
            NessieTextField(project, { project = it }, "", hasError = missingProject, enabled = !busy.value)
        }
    }
    if (failed) NessiePageMargin {
        NessieErrorState(item.text("error"), layout = NessieStateLayout.Inline)
    }
    NessiePageMargin {
        NessieButton(item.text(if (busy.value) "progress" else "submit"), {
            attempted = true
            failed = false
            if (key.isNotBlank() && project.isNotBlank()) busy.value = true
        }, enabled = !busy.value, fullWidth = true)
    }
    LaunchedEffect(busy.value) {
        if (!busy.value) return@LaunchedEffect
        try {
            check(session.uri.path == "/admin/advanced/browsers")
            session.post("/api/v1/executors/browser-cloud/connections", JSONObject()
                .put("apiKey", key.trim()).put("projectId", project.trim()).put("scope", "platform"))
            key = ""
            latest()
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            failed = true
        } finally {
            busy.value = false
        }
    }
}
