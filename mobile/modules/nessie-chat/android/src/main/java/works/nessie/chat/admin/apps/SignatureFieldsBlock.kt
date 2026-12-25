package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import java.text.Normalizer
import java.util.Locale
import org.json.JSONObject
import works.nessie.ui.*

private fun signatureToken(name: String): String = "{$name}"

/** The `{KEY}` the server will derive from a label, shown while it is typed. */
private fun signatureKey(label: String): String {
    val folded = Normalizer.normalize(label, Normalizer.Form.NFKD)
        .filter { it.code !in 0x300..0x36F }
        .uppercase(Locale.ROOT)
    val joined = folded.split(Regex("[^A-Z0-9]+")).filter { it.isNotEmpty() }.joinToString("_")
    val first = joined.firstOrNull() ?: return ""
    return (if (first in 'A'..'Z') joined else "F_$joined").take(64)
}

/**
 * The merge fields a signature can carry. Name and address fill themselves; every other field is a question
 * each person answers once, and removing one deletes everyone's answer, so it asks first.
 */
@Composable
internal fun SignatureFieldsBlock(session: AdminSession, fields: List<JSONObject>, onChanged: () -> Unit) {
    val drafts = remember { mutableStateMapOf<String, String>() }
    var label by remember { mutableStateOf("") }
    var removing by remember { mutableStateOf<JSONObject?>(null) }
    val write = rememberAppsWrite(session)
    val root = "/api/v1/comms/email-signature/fields"

    fun rename(field: JSONObject) {
        val name = drafts[field.id].orEmpty().trim()
        if (name.isEmpty() || name == field.text("label")) {
            drafts.remove(field.id)
            return
        }
        write.run(session.adminText("emailSignatures.fields.actionError")) {
            session.patch("$root/${segment(field.id)}", appsBody("label" to name))
            drafts.remove(field.id)
            onChanged()
        }
    }

    AppsStack {
        SignatureBuiltinFields(session)
        fields.forEach { field ->
            key(field.id) {
                val current = field.text("label")
                val draft = drafts[field.id] ?: current
                NessiePageMargin {
                    NessieFormField(
                        session.adminText("emailSignatures.fields.renameLabel", "label" to current),
                        help = signatureToken(field.text("key")),
                    ) {
                        NessieTextField(
                            draft, { drafts[field.id] = it }, placeholder = "", enabled = !write.busy,
                            maxLength = 120,
                        )
                    }
                }
                if (draft != current) {
                    AppsAction(session.adminText("common.save"), disabled = write.busy || draft.isBlank()) {
                        rename(field)
                    }
                }
                AppsAction(
                    session.adminText("emailSignatures.fields.remove", "label" to current), destructive = true,
                    disabled = write.busy,
                ) { removing = field }
            }
        }
        SignatureFieldAddition(session, fields, label, { label = it }, write.busy) { name ->
            write.run(session.adminText("emailSignatures.fields.actionError")) {
                session.post(root, appsBody("label" to name))
                label = ""
                onChanged()
            }
        }
        AppsFailure(write.failure)
    }
    // Confirming dismisses first, so the field is held here before the state is cleared.
    val leaving = removing
    NessieConfirm(
        leaving != null,
        session.adminText("emailSignatures.fields.removeTitle", "label" to leaving?.text("label").orEmpty()),
        confirmTitle = session.adminText("emailSignatures.fields.removeConfirm"),
        cancelTitle = session.adminText("emailSignatures.fields.removeCancel"),
        onConfirm = {
            if (leaving != null) {
                write.run(session.adminText("emailSignatures.fields.actionError")) {
                    session.delete("$root/${segment(leaving.id)}")
                    onChanged()
                }
            }
        },
        onDismiss = { removing = null },
        message = session.adminText(
            "emailSignatures.fields.removeBody", "key" to signatureToken(leaving?.text("key").orEmpty()),
        ),
    )
}

@Composable
private fun SignatureBuiltinFields(session: AdminSession) {
    NessieSectionHeader(session.adminText("emailSignatures.fields.title"))
    AppsProse(session.adminText("emailSignatures.fields.description"))
    NessieSection {
        NessieListRow(
            session.adminText("emailSignatures.fields.builtin.fullName"),
            subtitle = session.adminText("emailSignatures.fields.builtin.description"), meta = "{FULL_NAME}",
        )
        NessieListRow(
            session.adminText("emailSignatures.fields.builtin.email"),
            subtitle = session.adminText("emailSignatures.fields.builtin.emailDescription"), meta = "{EMAIL}",
        )
    }
}

@Composable
private fun SignatureFieldAddition(
    session: AdminSession, fields: List<JSONObject>, label: String, onLabel: (String) -> Unit, busy: Boolean,
    onAdd: (String) -> Unit,
) {
    val trimmed = label.trim()
    val derived = signatureKey(label)
    val taken = fields.map { it.text("key") } + listOf("FULL_NAME", "EMAIL")
    val clash = trimmed.isNotEmpty() && derived in taken
    val token = signatureToken(derived)
    val preview = if (clash) {
        session.adminText("emailSignatures.fields.keyTaken", "key" to token)
    } else {
        session.adminText("emailSignatures.fields.addPreview", "key" to token)
    }
    NessiePageMargin {
        NessieFormField(
            session.adminText("emailSignatures.fields.addLabel"),
            help = if (trimmed.isEmpty()) session.adminText("emailSignatures.fields.addHint") else preview,
        ) {
            NessieTextField(
                label, onLabel, placeholder = session.adminText("emailSignatures.fields.addPlaceholder"),
                enabled = !busy, maxLength = 120,
            )
        }
    }
    AppsAction(session.adminText("emailSignatures.fields.add"), disabled = clash || trimmed.isEmpty() || busy) {
        onAdd(trimmed)
    }
}
