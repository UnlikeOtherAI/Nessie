package works.nessie.chat

import android.content.Context
import android.net.Uri
import androidx.compose.runtime.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*
import java.io.File
import java.util.UUID

private val vaultKey = Regex("[A-Z][A-Z0-9_]{0,119}")

@Composable
internal fun ConversationCredential(
    session: PageSession, channel: JSONObject, held: HeldCredential, discard: () -> Unit, saved: (String) -> Unit,
) {
    val copy = session.copy
    val actions = rememberActions()
    val saving = actions.busy != null
    var name by remember(held) { mutableStateOf(held.name) }
    var inProject by remember(held) { mutableStateOf(false) }
    val project = channel.text("projectId").takeIf {
        channel.text("type") == "standard" && channel.text("scope") == "project" &&
            !channel.optBoolean("isGroupDm") && channel.text("systemChannelType").isBlank() &&
            runCatching { UUID.fromString(it).toString().equals(it, ignoreCase = true) }.getOrDefault(false)
    }
    val admin = readPageWithPolicy(session.route.owner to project, 0, clearOnAccessLoss = true) {
        project != null && session.get("/api/auth/me").obj("user").cardStrings("roleIds").any { it == "owner" || it == "admin" }
    }
    val offerProject = admin.value == true && !admin.failed && !admin.loading && project != null
    NessieSheet(copy("Nessie detected a credential"), true, discard,
        confirm = NessieSheetAction(copy("Save securely"), vaultKey.matches(name) && (!inProject || offerProject), saving) {
            val key = name
            val scoped = inProject
            if (scoped && !offerProject) return@NessieSheetAction
            actions.submit("save", copy("Could not save this secret.")) {
                val body = JSONObject().put("name", key).put("value", held.value)
                    .put("scopeType", if (scoped) "project" else "personal")
                if (scoped) body.put("scopeId", requireNotNull(project))
                val result = session.post("/api/v1/workflows/secrets", body)
                val label = result.text("name").takeIf { vaultKey.matches(it) } ?: key
                saved(held.replacement + "\n\n[Secret protected and saved as $label; the value was replaced.]")
            }
        },
    ) {
        NessieText(copy("The raw value was stopped before chat, storage, or an agent could receive it. Saving sends only the obscured replacement."))
        NessieFormField(copy("Secret key")) {
            NessieTextField(name, { name = it.uppercase() }, copy("Secret key"), enabled = !saving, maxLength = 120)
        }
        NessieFormField(copy("Value"), help = copy("Only the credential type stays visible; secret bytes are bullets.")) {
            NessieText(held.mask)
        }
        if (offerProject || inProject) {
            NessieSegmentedControl(copy("Scope"), inProject, { if (!saving) inProject = it },
                listOf(NessieOption(false, copy("Personal")), NessieOption(true, copy("This project"))))
        }
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        NessieButton(copy("Discard"), discard, enabled = !saving)
    }
}

internal suspend fun uploadPastedText(session: PageSession, context: Context, text: String): JSONObject =
    withContext(Dispatchers.IO) {
        check(ChatSecretScan.capture(text) == null)
        val file = File.createTempFile("chat-", ".txt", context.cacheDir)
        try {
            file.writeText(text)
            require(file.length() <= 25L * 1024 * 1024)
            session.upload(Uri.fromFile(file).toString(), "pasted-text.txt", "text/plain").also {
                require(it.id.isNotBlank())
            }
        } finally {
            file.delete()
        }
    }
