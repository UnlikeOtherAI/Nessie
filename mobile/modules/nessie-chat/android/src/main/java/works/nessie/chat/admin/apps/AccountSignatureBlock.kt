package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** One mailbox's signature: whether it uses the company's, and whose name it carries. */
@Composable
internal fun AccountSignatureBlock(
    session: AdminSession, accountId: String, address: String, onEditTemplate: () -> Unit,
) {
    var settings by remember { mutableStateOf<JSONObject?>(null) }
    var overview by remember { mutableStateOf(JSONObject()) }
    var people by remember { mutableStateOf(emptyList<JSONObject>()) }
    var personValues by remember { mutableStateOf(emptyMap<String, String>()) }
    var subtitle by remember { mutableStateOf("") }
    var failure by remember { mutableStateOf<String?>(null) }
    var turn by remember { mutableIntStateOf(0) }
    val write = rememberAppsWrite(session)
    val path = "/api/v1/identity/accounts/${segment(accountId)}/signature"

    LaunchedEffect(turn) {
        failure = null
        try {
            val loaded = session.get(path)
            overview = session.get("/api/v1/comms/email-signature")
            settings = loaded
            subtitle = loaded.text("agentSubtitle")
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            failure = session.adminText("emailSignatures.mailbox.loadError")
            return@LaunchedEffect
        }
        people = try {
            if (session.viewer.isUoa) {
                session.get("/api/v1/identity/team/members").rows("items").filter { it.text("userId").isNotEmpty() }
            } else {
                session.envelope("/api/v1/identity/users").rows("data")
            }
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun change(name: String, value: Any?) {
        write.run(session.adminText("emailSignatures.mailbox.saveError")) {
            session.put(path, appsBody(name to value))
            settings = session.get(path)
        }
    }

    AppsStack {
        AppsProse(session.adminText("emailSignatures.mailbox.description"))
        val message = failure
        val loaded = settings
        if (message != null) {
            NessieErrorState(message, layout = NessieStateLayout.Inline, onRetry = { turn++ })
        } else if (loaded != null) {
            val template = overview.obj("template")
            val configured = SignatureContent.hasContent(template)
            val editable = loaded.appsBool("canManage") != false
            val busy = write.busy || !editable
            val enabled = loaded.optBoolean("enabled")
            AppsFailure(write.failure)
            SignatureUseRow(session, loaded, configured, editable, write.busy) { change("enabled", it) }
            if (overview.optBoolean("canManage")) {
                AppsAction(session.adminText("emailSignatures.mailbox.editTemplate"), onClick = onEditTemplate)
            }
            if (editable && loaded.text("source") == "address") {
                AppsAction(session.adminText("emailSignatures.mailbox.resetToCompany"), disabled = busy) {
                    change("enabled", null)
                }
            }
            if (configured && enabled) {
                val agent = loaded.text("agentIdentity") == "agent"
                val contact = loaded.text("contactUserId")
                val person = if (agent) null else people.firstOrNull { signaturePersonId(session, it) == contact }
                SignatureIdentityChoice(session, loaded.text("agentIdentity"), busy) {
                    change("agentIdentity", it)
                }
                if (agent && editable) {
                    SignatureSubtitleField(session, subtitle, { subtitle = it }, busy) {
                        change("agentSubtitle", subtitle.trim().ifEmpty { null })
                    }
                }
                if (!agent) {
                    if (!busy) {
                        SignaturePersonPicker(session, people, contact) { change("contactUserId", it) }
                    }
                    if (person != null) {
                        val id = signaturePersonId(session, person)
                        AppsProse(
                            session.adminText(
                                "emailSignatures.mailbox.personDetailsHint",
                                "name" to signaturePersonName(session, person),
                            ),
                        )
                        if (editable) {
                            key(id) {
                                SignatureValuesForm(session, id, overview.rows("fields")) { personValues = it }
                            }
                        }
                    }
                }
                SignatureMailboxPreview(session, loaded, person, personValues, address, overview)
            }
        } else {
            NessieSpinner(label = session.adminText("emailSignatures.mailbox.loading"))
        }
    }
}

private fun signaturePersonId(session: AdminSession, person: JSONObject): String =
    if (session.viewer.isUoa) person.text("userId") else person.id

private fun signaturePersonName(session: AdminSession, person: JSONObject): String =
    person.appsText("displayName") ?: person.appsText("email")
        ?: session.adminText("settings.members.unnamed")

@Composable
private fun SignatureUseRow(
    session: AdminSession, settings: JSONObject, configured: Boolean, editable: Boolean, busy: Boolean,
    onUse: (Boolean) -> Unit,
) {
    val enabled = settings.optBoolean("enabled")
    val source = if (settings.text("source") == "company") {
        session.adminText("emailSignatures.mailbox.followsCompany")
    } else {
        session.adminText("emailSignatures.mailbox.addressChoice")
    }
    NessieSection {
        if (!configured) {
            NessieListRow(
                source, subtitle = session.adminText("emailSignatures.mailbox.noTemplate"), subtitleLines = 6,
            )
        } else if (editable) {
            NessieSwitchRow(
                session.adminText("emailSignatures.mailbox.use"), enabled, { if (!busy) onUse(it) },
                detail = source, isBusy = busy,
            )
        } else {
            NessieListRow(
                session.adminText("emailSignatures.mailbox.use"), subtitle = source,
                accessory = NessieRowAccessory.Value(
                    if (enabled) session.adminText("settings.common.enabled")
                    else session.adminText("settings.common.disabled"),
                ),
                subtitleLines = 4,
            )
        }
    }
}

@Composable
private fun SignatureIdentityChoice(session: AdminSession, kind: String, busy: Boolean, onKind: (String) -> Unit) {
    AppsProse(session.adminText("emailSignatures.mailbox.identityDescription"))
    val title = session.adminText("emailSignatures.mailbox.identityTitle")
    val person = session.adminText("emailSignatures.mailbox.identityPerson")
    val agent = session.adminText("emailSignatures.mailbox.identityAgent")
    if (busy) {
        NessieSection { NessieValueRow(title, if (kind == "agent") agent else person) }
    } else {
        NessiePageMargin {
            NessieSegmentedControl(
                title, kind, onKind, listOf(NessieOption("person", person), NessieOption("agent", agent)),
            )
        }
    }
}

@Composable
private fun SignatureSubtitleField(
    session: AdminSession, subtitle: String, onSubtitle: (String) -> Unit, busy: Boolean, onSave: () -> Unit,
) {
    NessiePageMargin {
        NessieFormField(
            session.adminText("emailSignatures.mailbox.subtitleLabel"),
            help = session.adminText("emailSignatures.mailbox.subtitleHint"),
        ) {
            NessieTextField(
                subtitle, onSubtitle,
                placeholder = session.adminText("emailSignatures.mailbox.subtitleDefault"), enabled = !busy,
            )
        }
    }
    AppsAction(session.adminText("emailSignatures.mailbox.subtitleSave"), disabled = busy, onClick = onSave)
}

@Composable
private fun SignaturePersonPicker(
    session: AdminSession, people: List<JSONObject>, contact: String, onPerson: (String?) -> Unit,
) {
    val placeholder = session.adminText("emailSignatures.mailbox.personPlaceholder")
    val label = session.adminText("emailSignatures.mailbox.personLabel")
    val missing = contact.isNotEmpty() && people.isNotEmpty() &&
        people.none { signaturePersonId(session, it) == contact }
    NessiePageMargin {
        NessieFormField(
            label,
            error = if (missing) session.adminText("emailSignatures.mailbox.personMissing") else null,
        ) {
            NessieSelect(
                label, contact, { onPerson(it.ifEmpty { null }) },
                listOf(NessieOption("", placeholder)) + people.map {
                    NessieOption(signaturePersonId(session, it), signaturePersonName(session, it))
                },
            )
        }
    }
}

@Composable
private fun SignatureMailboxPreview(
    session: AdminSession, settings: JSONObject, person: JSONObject?, personValues: Map<String, String>,
    address: String, overview: JSONObject,
) {
    val values = mutableMapOf("EMAIL" to address)
    if (person != null) {
        values.putAll(personValues)
        values["FULL_NAME"] = if (session.viewer.isUoa) "" else signaturePersonName(session, person)
    } else {
        values["FULL_NAME"] = session.adminText("emailSignatures.mailbox.agentFallbackName")
        values["POSITION"] = settings.appsText("agentSubtitle")
            ?: session.adminText("emailSignatures.mailbox.subtitleDefault")
    }
    NessieSectionHeader(session.adminText("emailSignatures.mailbox.previewTitle"))
    AppsProse(
        if (person != null) {
            session.adminText(
                "emailSignatures.mailbox.previewPerson", "name" to signaturePersonName(session, person),
            )
        } else {
            session.adminText("emailSignatures.mailbox.previewAgent")
        },
    )
    val template = overview.obj("template")
    SignaturePreviewBlock(
        session,
        SignatureContent.filled(template.text("bodyMarkdown"), values, overview.rows("fields")),
        template.obj("design").text("smallPrint"),
    )
}

/** The details one person's signature is filled from. */
@Composable
internal fun SignatureValuesForm(
    session: AdminSession, userId: String, fields: List<JSONObject>, onValues: (Map<String, String>) -> Unit,
) {
    var draft by remember { mutableStateOf(emptyMap<String, String>()) }
    var loaded by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var saved by remember { mutableStateOf(false) }
    var turn by remember { mutableIntStateOf(0) }
    val write = rememberAppsWrite(session)
    val path = "/api/v1/comms/email-signature/values/${segment(userId)}"

    LaunchedEffect(turn) {
        if (fields.isEmpty()) return@LaunchedEffect
        failed = false
        try {
            val values = session.get(path).obj("values")
            draft = values.keys().asSequence().associateWith { values.text(it) }
            loaded = true
            onValues(draft)
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            failed = true
        }
    }

    AppsStack {
        if (fields.isEmpty()) {
            AppsProse(session.adminText("emailSignatures.details.noFields"))
        } else if (failed) {
            NessieErrorState(
                session.adminText("emailSignatures.details.loadError"), layout = NessieStateLayout.Inline,
                onRetry = { turn++ },
            )
        } else if (!loaded) {
            NessieSpinner(label = session.adminText("emailSignatures.details.loading"))
        } else {
            fields.forEach { field ->
                val name = field.text("key")
                key(field.id) {
                    NessiePageMargin {
                        NessieFormField(field.text("label")) {
                            NessieTextField(
                                draft[name].orEmpty(), { draft = draft + (name to it) }, placeholder = "",
                                enabled = !write.busy,
                            )
                        }
                    }
                }
            }
            AppsFailure(write.failure)
            if (saved) {
                NessiePageMargin {
                    NessieNotice(session.adminText("emailSignatures.details.saved"), tone = NessieTone.Success)
                }
            }
            AppsAction(
                if (write.busy) session.adminText("emailSignatures.details.saving")
                else session.adminText("emailSignatures.details.save"),
                variant = NessieButtonVariant.Primary, disabled = write.busy,
            ) {
                val next = fields.mapNotNull { field ->
                    val name = field.text("key")
                    draft[name].orEmpty().trim().takeIf { it.isNotEmpty() }?.let { name to it }
                }.toMap()
                saved = false
                write.run(session.adminText("emailSignatures.details.saveError")) {
                    session.put(path, appsBody("values" to JSONObject(next)))
                    saved = true
                    onValues(next)
                }
            }
        }
    }
}
