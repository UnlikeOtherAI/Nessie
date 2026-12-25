package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.ui.text.input.KeyboardType
import works.nessie.ui.*

internal val appsPortKeyboard = KeyboardOptions(keyboardType = KeyboardType.Number)

/**
 * Host, port and transport of one mail leg (`imap` or `smtp`), shared by connecting a mailbox and editing
 * its servers. [automatic] offers "Automatic", which sends no transport at all.
 */
@Composable
internal fun MailServerFields(
    session: AdminSession, leg: String, host: String, onHost: (String) -> Unit, port: String,
    onPort: (String) -> Unit, security: String, onSecurity: (String) -> Unit, disabled: Boolean = false,
    automatic: Boolean = true,
) {
    val direction = if (leg == "imap") {
        session.adminText("mailConnections.setup.incoming")
    } else {
        session.adminText("mailConnections.setup.outgoing")
    }
    val securityLabel = direction + " · " + session.adminText("mailConnections.setup.security")
    NessiePageMargin {
        NessieFormField(direction + " · " + session.adminText("mailConnections.setup.mailServer")) {
            NessieTextField(host, onHost, placeholder = "", enabled = !disabled, keyboardOptions = appsAddressKeyboard)
        }
    }
    NessiePageMargin {
        NessieFormField(direction + " · " + session.adminText("mailConnections.setup.port")) {
            NessieTextField(
                port, onPort,
                placeholder = if (automatic) session.adminText("mailConnections.setup.automatic") else "",
                enabled = !disabled, keyboardOptions = appsPortKeyboard,
            )
        }
    }
    if (disabled) {
        NessieSection { NessieValueRow(securityLabel, security.uppercase()) }
    } else {
        val options = buildList {
            if (automatic) add(NessieOption("", session.adminText("mailConnections.setup.automatic")))
            listOf("tls", "starttls").forEach { add(NessieOption(it, it.uppercase())) }
        }
        NessiePageMargin {
            NessieFormField(securityLabel) {
                NessieSelect(securityLabel, security, onSecurity, options)
            }
        }
    }
}
