package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Date

private val email = KeyboardOptions(keyboardType = KeyboardType.Email)
private val digits = KeyboardOptions(keyboardType = KeyboardType.Number)

/** Enough of an address's shape to offer the button; the server judges the rest. */
internal fun docsLooksLikeAddress(value: String): Boolean {
    val parts = value.split("@")
    return parts.size == 2 && parts[0].isNotEmpty() && "." in parts[1] && " " !in value
}

private fun policy(mode: String, limit: String, address: String, until: Date): JSONObject? {
    val count = limit.toIntOrNull()?.takeIf { it in 1..100_000 }
    val body = JSONObject().put("mode", mode)
    return when (mode) {
        "everyone" -> body
        "until" -> if (until.after(Date())) body.put("expiresAt", until.toInstant().toString()) else null
        "email" -> if (count != null && docsLooksLikeAddress(address)) {
            body.put("email", address).put("limit", count)
        } else {
            null
        }
        else -> count?.let { body.put("limit", it) }
    }
}

/** The limits a download link for a file is made with. */
@Composable
internal fun DocsDownloadForm(session: PageSession, busy: Boolean, create: (JSONObject) -> Unit) {
    var mode by remember { mutableStateOf("count") }
    var limit by remember { mutableStateOf("3") }
    var address by remember { mutableStateOf("") }
    var until by remember { mutableStateOf(Date(System.currentTimeMillis() + 86_400_000L)) }
    NessiePageMargin {
        NessieFormField(session.docs("download.access")) {
            NessieSelect(
                session.docs("download.access"), mode, { mode = it },
                listOf("count", "until", "email", "everyone")
                    .map { NessieOption(it, session.docs("download.mode.$it")) },
            )
        }
    }
    if (mode == "email") {
        NessiePageMargin {
            NessieFormField(session.docs("download.address")) {
                NessieTextField(
                    address, { address = it }, session.docs("download.address"), keyboardOptions = email,
                )
            }
        }
    }
    if (mode == "email" || mode == "count") {
        NessiePageMargin {
            NessieFormField(session.docs("download.maximum")) {
                NessieTextField(
                    limit, { limit = it }, session.docs("download.maximum"), keyboardOptions = digits,
                )
            }
        }
    }
    if (mode == "until") {
        NessiePageMargin {
            NessieDateField(
                session.docs("download.deadline"), until, { until = it }, mode = NessieDateMode.DateTime,
                min = Date(), locale = session.copy.locale,
            )
        }
    }
    if (mode == "email") {
        NessiePageMargin {
            NessieText(
                session.docs("download.hour"), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
            )
        }
    }
    val chosen = policy(mode, limit, address.trim(), until)
    NessiePageMargin {
        NessieButton(
            session.docs("download.create"), { chosen?.let(create) }, variant = NessieButtonVariant.Primary,
            fullWidth = true, isLoading = busy, enabled = chosen != null,
        )
    }
}

/** Sends a download link to somebody. A link made for one address goes only there. */
@Composable
internal fun DocsLinkEmail(session: PageSession, download: JSONObject, busy: Boolean, send: (String) -> Unit) {
    var typed by remember { mutableStateOf("") }
    val fixed = if (download.text("mode") == "email") download.text("email") else ""
    val target = fixed.ifEmpty { typed.trim() }
    NessiePageMargin {
        NessieFormField(session.docs("download.address")) {
            if (fixed.isEmpty()) {
                NessieTextField(typed, { typed = it }, session.docs("download.address"), keyboardOptions = email)
            } else {
                NessieText(fixed)
            }
        }
    }
    NessiePageMargin {
        NessieButton(
            session.docs("download.send"), { send(target) }, icon = NessieIconName.Mail, fullWidth = true,
            isLoading = busy, enabled = target.isNotEmpty(),
        )
    }
}
