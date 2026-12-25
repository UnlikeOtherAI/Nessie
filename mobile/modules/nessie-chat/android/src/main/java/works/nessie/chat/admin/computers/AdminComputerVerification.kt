package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONObject
import works.nessie.ui.*

/** One emailed-code challenge a person answers before a change to a computer. Codes live only in the screen. */
internal data class AdminComputerChallenge(
    val id: String = "",
    val twoFactorRequired: Boolean = false,
    val expiresAt: String = "",
    val code: String = "",
    val factor: String = "",
) {
    val started get() = id.isNotEmpty()
    val expired get() = parseTime(expiresAt)?.let { it.time <= System.currentTimeMillis() } == true
    val complete get() = started && digits(code) && (!twoFactorRequired || digits(factor))

    private fun digits(value: String) = value.length == 6 && value.all(Char::isDigit)

    fun verification(): JSONObject {
        val value = JSONObject().put("challengeId", id).put("code", code)
        if (twoFactorRequired) value.put("twoFactorCode", factor)
        return value
    }

    companion object {
        fun from(reply: JSONObject) = AdminComputerChallenge(
            id = reply.text("challengeId"),
            twoFactorRequired = reply.optBoolean("twoFactorRequired"),
            expiresAt = reply.text("expiresAt"),
        )
    }
}

/** The fields of an emailed code, its authenticator code and sending another. */
@Composable
internal fun AdminComputerCodeFields(
    session: AdminSession,
    challenge: AdminComputerChallenge,
    change: (AdminComputerChallenge) -> Unit,
    resend: () -> Unit,
) {
    AdminComputerNote(session.adminText("executors.review.sentCode"))
    AdminComputerCodeField(session.adminText("executors.review.emailCode"), challenge.code) {
        change(challenge.copy(code = it))
    }
    if (challenge.twoFactorRequired) {
        AdminComputerCodeField(session.adminText("executors.review.authenticatorCode"), challenge.factor) {
            change(challenge.copy(factor = it))
        }
    }
    AdminComputerButton(session.adminText("executors.review.resend"), NessieButtonVariant.Plain, onClick = resend)
}

@Composable
private fun AdminComputerCodeField(label: String, value: String, change: (String) -> Unit) {
    NessiePageMargin {
        NessieFormField(label) {
            NessieTextField(
                value, { change(it.take(6)) }, label, isSecure = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
            )
        }
    }
}
