package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal const val ADMIN_SIGNATURE_PATH = "/api/v1/comms/email-signature"

/** Whether a signature template says or shows anything at all. */
internal fun adminSignatureConfigured(template: JSONObject): Boolean {
    val design = template.obj("design")
    return template.text("bodyMarkdown").isNotBlank() || design.text("smallPrint").isNotBlank() ||
        !design.isNull("logo") || !design.isNull("banner")
}

/** The template's own words as they read, with its small print. */
@Composable
internal fun AdminSignaturePreview(session: AdminSession, template: JSONObject) {
    val body = template.text("bodyMarkdown")
    val smallPrint = template.obj("design").text("smallPrint")
    NessiePageMargin {
        NessieCard {
            NessieRichText(remember(body) { transcriptRuns(body) }, onLink = { session.follow(it) })
            if (smallPrint.isNotEmpty()) {
                NessieText(smallPrint, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
            }
        }
    }
}

/** The details a signature asks of one person. */
@Composable
internal fun AdminSignatureDetails(session: AdminSession, userId: String, fields: List<JSONObject>) {
    val actions = rememberActions()
    var answers by remember(userId) { mutableStateOf(emptyMap<String, String>()) }
    var saved by remember(userId) { mutableStateOf(false) }
    val path = "$ADMIN_SIGNATURE_PATH/values/${segment(userId)}"

    AdminPersonalLoad(
        session, "admin-signature-values-$userId", actions.version,
        load = { session.get(path) },
        failure = session.adminText("emailSignatures.details.loadError"),
    ) { data ->
        val stored = data.obj("values")
        fields.forEach { field ->
            val name = field.text("key")
            key(name) {
                AdminPersonalField(field.text("label")) {
                    NessieTextField(
                        answers[name] ?: stored.text(name),
                        {
                            answers = answers + (name to it)
                            saved = false
                        },
                        field.text("label"))
                }
            }
        }
        AdminPersonalButtons {
            NessieButton(
                session.adminText("emailSignatures.details.save"),
                {
                    val next = JSONObject()
                    fields.forEach { field ->
                        val name = field.text("key")
                        val value = (answers[name] ?: stored.text(name)).trim()
                        if (value.isNotEmpty()) next.put(name, value)
                    }
                    actions.adminSave(
                        session, failure = session.adminText("emailSignatures.details.saveError"),
                    ) {
                        session.put(path, JSONObject().put("values", next))
                        saved = true
                    }
                },
                variant = NessieButtonVariant.Primary, isLoading = actions.busy != null)
        }
        if (saved) AdminPersonalHint(session.adminText("emailSignatures.details.saved"))
    }
    AdminPersonalProblem(actions.error)
}
