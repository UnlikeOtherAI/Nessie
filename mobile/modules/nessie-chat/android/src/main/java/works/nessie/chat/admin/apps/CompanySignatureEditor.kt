package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import org.json.JSONObject
import works.nessie.ui.*

/**
 * One signature's text and design, saved as a whole. [template] is the named signature being edited, and
 * [scope] is `organization` or `team` for a named one; both are null for the company default.
 */
@Composable
internal fun CompanySignatureEditor(
    session: AdminSession, overview: JSONObject, template: JSONObject?, scope: String?, canManage: Boolean,
    onSaved: (String?) -> Unit,
) {
    val isDefault = scope == null
    val stored = template ?: if (isDefault) overview.obj("template") else JSONObject()
    val storedDesign = SignatureDesignDraft.of(stored.optJSONObject("design"))
    var name by remember { mutableStateOf(template?.text("name").orEmpty()) }
    var body by remember { mutableStateOf(stored.text("bodyMarkdown")) }
    var design by remember { mutableStateOf(storedDesign) }
    var applyToAll by remember { mutableStateOf(stored.optBoolean("applyToAll")) }
    var changingDesign by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    val write = rememberAppsWrite(session)

    val shown = design
        ?: if (stored.text("updatedAt").isEmpty() && body.isNotBlank()) SignatureDesignDraft() else null
    val configured = body.isNotBlank() || shown?.hasPicture == true || !shown?.smallPrint.isNullOrBlank()
    val dirty = body != stored.text("bodyMarkdown") || shown != storedDesign ||
        applyToAll != stored.optBoolean("applyToAll") || name.trim() != template?.text("name").orEmpty()
    val disabled = !canManage || write.busy
    val canSave = dirty && !disabled && (isDefault || (name.isNotBlank() && configured))

    fun append(text: String) {
        val line = if (body.isEmpty() || body.endsWith("\n")) "" else "\n"
        val next = body + line + text
        if (next.length <= 20_000) body = next
    }
    fun save() {
        if (!canSave) return
        problem = null
        if (shown != null && !shown.valid) {
            problem = session.adminText("emailSignatures.design.invalid")
            return
        }
        val content = appsBody("bodyMarkdown" to body, "design" to shown?.json())
        val root = "/api/v1/comms/email-signature"
        write.run(session.adminText("emailSignatures.panel.saveError")) {
            if (scope != null) {
                content.put("name", name.trim())
                val saved = if (template != null) {
                    session.put("$root/templates/${segment(template.id)}", content)
                } else {
                    session.post("$root/templates", appsBody("scope" to scope, "template" to content))
                }
                onSaved(saved.id.ifEmpty { null })
            } else {
                content.put("applyToAll", applyToAll)
                session.put("$root/template", content)
                onSaved(null)
            }
        }
    }

    AppsStack {
        NessieSectionHeader(
            when (scope) {
                "team" -> session.adminText("emailSignatures.library.team")
                "organization" -> session.adminText("emailSignatures.library.organization")
                else -> session.adminText("emailSignatures.panel.title")
            },
        )
        if (canManage && configured) {
            AppsAction(session.adminText("emailSignatures.design.change"), disabled = disabled) {
                changingDesign = !changingDesign
            }
        }
        if (!isDefault && canManage) {
            NessiePageMargin {
                NessieFormField(session.adminText("emailSignatures.library.name")) {
                    NessieTextField(name, { name = it }, placeholder = "", enabled = !disabled)
                }
            }
        }
        if (canManage && (!configured || changingDesign)) {
            NessieSection(title = session.adminText("emailSignatures.design.start")) {
                SignatureStart.entries.forEach { start ->
                    NessieListRow(
                        start.name(session),
                        onClick = if (disabled) null else {
                            {
                                if (!configured && body.isBlank()) body = start.sample
                                design = start.applied(shown ?: SignatureDesignDraft())
                                changingDesign = false
                            }
                        },
                    )
                }
            }
        }
        SignatureTextEditor(session, overview, body, { body = it }, canManage, write.busy, disabled, ::append)
        if (canManage) {
            AppsProse(session.adminText("emailSignatures.editor.hint"))
            SignatureAppearanceFields(
                session, shown ?: SignatureDesignDraft(), { design = it },
                onInlineImage = { append("![](/api/attachments/$it)") }, disabled = disabled,
            )
        }
        if (isDefault) {
            SignatureCoverage(session, overview, applyToAll, { applyToAll = it }, canManage, disabled)
        }
        SignatureEditorPreview(session, overview, body, configured, shown?.smallPrint.orEmpty())
        AppsFailure(problem ?: write.failure)
        if (canManage) {
            AppsAction(
                if (write.busy) session.adminText("emailSignatures.panel.saving")
                else session.adminText("emailSignatures.panel.save"),
                variant = NessieButtonVariant.Primary, disabled = !canSave, onClick = ::save,
            )
            if (dirty) {
                AppsAction(session.adminText("emailSignatures.panel.discard"), disabled = disabled) {
                    problem = null
                    name = template?.text("name").orEmpty()
                    body = stored.text("bodyMarkdown")
                    design = storedDesign
                    applyToAll = stored.optBoolean("applyToAll")
                }
            }
        }
    }
}

@Composable
private fun SignatureTextEditor(
    session: AdminSession, overview: JSONObject, body: String, onBody: (String) -> Unit, canManage: Boolean,
    busy: Boolean, disabled: Boolean, onAppend: (String) -> Unit,
) {
    NessiePageMargin {
        NessieFormField(session.adminText("emailSignatures.editor.ariaLabel")) {
            NessieTextArea(
                body, onBody, placeholder = session.adminText("emailSignatures.editor.placeholder"),
                minLines = 4, maxLines = 16, enabled = !disabled,
            )
        }
    }
    if (canManage && !busy) {
        val label = session.adminText("emailSignatures.editor.insertField")
        val options = listOf(
            NessieOption("", label),
            NessieOption("FULL_NAME", session.adminText("emailSignatures.fields.builtin.fullName")),
            NessieOption("EMAIL", session.adminText("emailSignatures.fields.builtin.email")),
        ) + overview.rows("fields").map { NessieOption(it.text("key"), it.text("label")) }
        NessiePageMargin {
            NessieFormField(label) {
                NessieSelect(label, "", { if (it.isNotEmpty()) onAppend("{$it}") }, options)
            }
        }
    }
}

@Composable
private fun SignatureCoverage(
    session: AdminSession, overview: JSONObject, applyToAll: Boolean, onApplyToAll: (Boolean) -> Unit,
    canManage: Boolean, disabled: Boolean,
) {
    val counts = overview.optJSONObject("coverage")
    val title = session.adminText("emailSignatures.design.useOnEveryAddress")
    NessieSection {
        if (canManage) {
            NessieSwitchRow(title, applyToAll, { if (!disabled) onApplyToAll(it) })
        } else {
            NessieListRow(
                title,
                accessory = NessieRowAccessory.Value(
                    if (applyToAll) session.adminText("settings.common.enabled")
                    else session.adminText("settings.common.disabled"),
                ),
            )
        }
        if (counts != null) {
            NessieListRow(
                session.adminText(
                    "emailSignatures.design.coverage",
                    "signing" to counts.optInt("signing"), "addresses" to counts.optInt("addresses"),
                ),
                accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/admin/email-addresses") },
            )
        }
    }
    if (counts == null && canManage) {
        NessiePageMargin {
            NessieNotice(session.adminText("emailSignatures.design.coverageUnavailable"))
        }
    }
}

@Composable
private fun SignatureEditorPreview(
    session: AdminSession, overview: JSONObject, body: String, configured: Boolean, smallPrint: String,
) {
    NessieSectionHeader(session.adminText("emailSignatures.panel.previewTitle"))
    AppsProse(session.adminText("emailSignatures.panel.previewDescription"))
    if (configured) {
        val values = mapOf("FULL_NAME" to session.viewer.displayName, "EMAIL" to session.viewer.email)
        SignaturePreviewBlock(
            session, SignatureContent.filled(body, values, overview.rows("fields")), smallPrint,
        )
    } else {
        AppsProse(session.adminText("emailSignatures.preview.empty"))
    }
}
