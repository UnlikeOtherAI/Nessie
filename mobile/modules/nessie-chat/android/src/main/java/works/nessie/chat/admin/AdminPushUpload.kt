package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun AdminPushUpload(
    session: PageSession, item: JSONObject, busy: MutableState<Boolean>, completed: () -> Unit,
) {
    val latest by rememberUpdatedState(completed)
    val words = item.obj("words")
    val apple = item.id == "apns"
    var file by remember { mutableStateOf<AdminDocument?>(null) }
    var keyId by remember { mutableStateOf("") }
    var teamId by remember { mutableStateOf("") }
    var topic by remember { mutableStateOf("") }
    var environment by remember { mutableStateOf("production") }
    var attempted by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val missingTeam = teamId.isBlank()
    val missingTopic = topic.isBlank()
    val fileError = if (attempted && file == null) words.text("file") else null
    AdminFilePicker(session.copy, item, if (apple) arrayOf("*/*") else arrayOf("application/json", "text/plain"),
        !busy.value, file, fileError) { document ->
        file = document
        failed = document == null
        if (apple) Regex("""AuthKey_([A-Za-z0-9]+)\.p8""").matchEntire(document?.name.orEmpty())?.let {
            keyId = it.groupValues[1]
        }
    }
    if (apple) {
        NessiePageMargin {
            NessieFormField(words.text("keyId")) {
                NessieTextField(keyId, { keyId = it }, "ABC123DEFG", enabled = !busy.value)
            }
        }
        NessiePageMargin {
            NessieFormField(words.text("teamId"), isRequired = true,
                error = if (attempted && missingTeam) words.text("teamRequired") else null) {
                NessieTextField(teamId, { teamId = it }, "TEAM123456",
                    hasError = attempted && missingTeam, enabled = !busy.value)
            }
        }
        NessiePageMargin {
            NessieFormField(words.text("topic"), isRequired = true,
                error = if (attempted && missingTopic) words.text("topicRequired") else null) {
                NessieTextField(topic, { topic = it }, "com.example.app",
                    hasError = attempted && missingTopic, enabled = !busy.value)
            }
        }
        NessiePageMargin {
            NessieFormField(words.text("environment")) {
                NessieSelect(words.text("environment"), environment, { if (!busy.value) environment = it },
                    listOf("production", "sandbox").map { NessieOption(it, words.text(it)) })
            }
        }
    }
    if (failed) NessiePageMargin { NessieErrorState(item.text("error"), layout = NessieStateLayout.Inline) }
    NessiePageMargin {
        NessieButton(item.text(if (busy.value) "progress" else "submit"), {
            attempted = true
            failed = false
            if (file != null && (!apple || (!missingTeam && !missingTopic))) busy.value = true
        }, enabled = !busy.value, fullWidth = true)
    }
    LaunchedEffect(busy.value) {
        if (!busy.value) return@LaunchedEffect
        try {
            check(session.uri.path == "/admin/advanced/push" && item.id in setOf("apns", "fcm"))
            val selected = checkNotNull(file)
            check(selected.name.endsWith(if (apple) ".p8" else ".json", ignoreCase = true))
            val fields = buildMap {
                if (apple) {
                    put("teamId", teamId.trim())
                    put("topic", topic.trim())
                    put("environment", environment)
                    if (keyId.isNotBlank()) put("keyId", keyId.trim())
                }
            }
            val result = session.upload(selected.uri.toString(), selected.name,
                if (apple) "application/octet-stream" else "application/json",
                "/api/v1/billing-platform/platform/push/" + item.id, 1024L * 1024, method = "PUT", fields = fields)
            check(result.optBoolean("ok"))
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
