package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** The signature the person's mail goes out with: which one, the answers it asks of them, and how it reads. */
@Composable
internal fun AdminProfileSignature(session: AdminSession) {
    val actions = rememberActions()
    AdminPersonalLoad(
        session, "admin-signature", actions.version,
        load = {
            session.get(ADMIN_SIGNATURE_PATH) to session.get("$ADMIN_SIGNATURE_PATH/catalog")
        },
        failure = session.adminText("emailSignatures.details.loadError"),
    ) { (overview, catalog) ->
        val templates = catalog.rows("templates")
        val chosenId = catalog.text("signatureId")
        val template = templates.firstOrNull { it.id == chosenId } ?: overview.optJSONObject("template")
        val ready = template != null && adminSignatureConfigured(template)
        val manage = catalog.optBoolean("canManageTeam") || catalog.optBoolean("canManageOrganization")
        val choose = catalog.optBoolean("canChoose") && templates.isNotEmpty()
        if (ready || choose || manage) {
            val fields = overview.rows("fields")
            NessieSectionHeader(session.adminText("emailSignatures.mine.title"))
            if (ready && fields.isNotEmpty()) {
                AdminPersonalHint(session.adminText("emailSignatures.mine.description"))
            }
            if (choose) {
                AdminPersonalField(session.adminText("emailSignatures.library.myChoice")) {
                    val team = session.adminText("emailSignatures.library.team")
                    val organization = session.adminText("emailSignatures.library.organization")
                    NessieSelect(
                        session.adminText("emailSignatures.library.myChoice"), chosenId.ifEmpty { "default" },
                        { id ->
                            actions.adminSave(
                                session, "choose",
                                session.adminText("emailSignatures.library.choiceError"),
                            ) {
                                val value = adminPersonalValue(id.takeIf { it != "default" })
                                session.put(
                                    "$ADMIN_SIGNATURE_PATH/choice", JSONObject().put("signatureId", value))
                            }
                        },
                        listOf(NessieOption("default", session.adminText("emailSignatures.library.default"))) +
                            templates.map {
                                val scope = if (it.text("scope") == "team") team else organization
                                NessieOption(it.id, scope + " · " + it.text("name"))
                            })
                }
            }
            if (ready && fields.isNotEmpty()) AdminSignatureDetails(session, session.viewer.userId, fields)
            if (template != null && ready) {
                NessieSectionHeader(session.adminText("emailSignatures.mine.previewTitle"))
                AdminSignaturePreview(session, template)
            }
            if (manage) {
                AdminPersonalButtons {
                    NessieButton(session.adminText("emailSignatures.library.manage"), {
                        session.open("/admin/email-addresses?tab=signature")
                    })
                }
            }
        }
    }
    AdminPersonalProblem(actions.error)
}
