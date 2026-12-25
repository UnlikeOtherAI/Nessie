package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONObject
import works.nessie.ui.*

private const val ADMIN_TELEPHONE_PATH = "/api/v1/comms/voice/telephone/profile"
private val adminTelephoneNumber = Regex("""^\+[1-9][0-9]{6,14}$""")
private val adminTelephoneCode = Regex("""^[0-9]{6}$""")

/** The person's own telephone number, its verification, and the calls made to and from it. */
@Composable
internal fun AdminProfileTelephone(session: AdminSession, parentVersion: Int) {
    val actions = rememberActions()
    var number by remember { mutableStateOf("") }
    var editing by remember { mutableStateOf(false) }
    var code by remember { mutableStateOf("") }
    var challenge by remember { mutableStateOf("") }
    var removing by remember { mutableStateOf(false) }
    var invalid by remember { mutableStateOf<String?>(null) }

    fun begin(value: String) {
        code = ""
        invalid = null
        actions.adminSave(session, "start", session.adminText("settings.telephone.sendFailed")) {
            val started = session.post("$ADMIN_TELEPHONE_PATH/start", JSONObject().put("number", value))
            challenge = started.text("challengeId")
        }
    }

    fun save() {
        val next = number.filterNot { it.isWhitespace() }
        invalid = when {
            next.isEmpty() -> session.adminText("settings.telephone.numberRequired")
            !adminTelephoneNumber.matches(next) -> session.adminText("settings.telephone.numberInvalid")
            else -> null
        }
        if (invalid != null) return
        actions.adminSave(session, "save", session.adminText("settings.telephone.saveFailed")) {
            session.post(ADMIN_TELEPHONE_PATH, JSONObject().put("number", next))
            editing = false
            if (session.get(ADMIN_TELEPHONE_PATH).optBoolean("canVerify")) {
                val started = session.post("$ADMIN_TELEPHONE_PATH/start", JSONObject().put("number", next))
                challenge = started.text("challengeId")
            }
        }
    }

    fun verify() {
        val entered = code.trim()
        invalid = if (adminTelephoneCode.matches(entered)) null
        else session.adminText("settings.telephone.codeInvalid")
        if (invalid != null) return
        val started = challenge
        code = ""
        actions.adminSave(session, "verify", session.adminText("settings.telephone.codeRejected")) {
            session.post(
                "$ADMIN_TELEPHONE_PATH/verify", JSONObject().put("challengeId", started).put("code", entered))
            challenge = ""
        }
    }

    NessieSectionHeader(session.adminText("settings.telephone.title"))
    AdminPersonalLoad(
        session, "admin-telephone", actions.version + parentVersion,
        load = { session.get(ADMIN_TELEPHONE_PATH) },
        failure = session.adminText("settings.telephone.loadFailed"),
    ) { data ->
        val phone = data.optJSONObject("phone")
        if (phone != null &&
            (phone.text("number").isNotEmpty() || phone.text("pendingNumber").isNotEmpty())
        ) {
            val pending = phone.text("pendingNumber")
            val verified = phone.text("verifiedAt").isNotEmpty()
            NessieSection {
                if (phone.text("number").isNotEmpty()) {
                    NessieListRow(
                        session.adminText("settings.telephone.number"), subtitle = phone.text("number"),
                        accessory = if (verified) NessieRowAccessory.Pill(
                            session.adminText("settings.telephone.verified"), NessieTone.Success) else null)
                }
                if (pending.isNotEmpty()) {
                    NessieListRow(session.adminText("settings.telephone.pending"), subtitle = pending)
                }
                NessieSwitchRow(
                    session.adminText("settings.telephone.colleagueVisibility"),
                    phone.text("visibility") == "team",
                    { team ->
                        actions.adminSave(
                            session, "visibility",
                            session.adminText("settings.telephone.visibilityFailed"),
                        ) {
                            session.post(
                                "$ADMIN_TELEPHONE_PATH/visibility",
                                JSONObject().put("visibility", if (team) "team" else "private"))
                        }
                    },
                    isBusy = actions.busy == "visibility")
            }
            if (pending.isNotEmpty()) {
                AdminPersonalHint(session.adminText("settings.telephone.pendingHint"))
            }
            if (pending.isNotEmpty() || !verified) {
                if (data.optBoolean("canVerify")) {
                    AdminPersonalButtons {
                        NessieButton(
                            session.adminText("settings.telephone.verifyButton"),
                            { begin(pending.ifEmpty { phone.text("number") }) },
                            variant = NessieButtonVariant.Primary, isLoading = actions.busy == "start")
                    }
                } else {
                    AdminPersonalHint(session.adminText("settings.telephone.noSender"))
                }
            }
        }
        if (editing || phone == null) {
            AdminPersonalField(
                if (editing) session.adminText("settings.telephone.change")
                else session.adminText("settings.telephone.add"),
            ) {
                NessieTextField(
                    number, { number = it }, session.adminText("settings.telephone.number"),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone))
            }
            AdminPersonalButtons {
                NessieButton(
                    session.adminText("settings.telephone.save"), { save() },
                    variant = NessieButtonVariant.Primary, isLoading = actions.busy == "save")
                if (editing) {
                    NessieButton(session.adminText("settings.common.cancel"), { editing = false })
                }
            }
        } else {
            AdminPersonalButtons {
                NessieButton(session.adminText("settings.telephone.change"), {
                    number = phone.text("number")
                    editing = true
                })
                NessieButton(session.adminText("settings.common.remove"), { removing = true }, destructive = true)
            }
        }
        if (challenge.isNotEmpty()) {
            AdminPersonalField(session.adminText("settings.telephone.code")) {
                NessieTextField(
                    code, { code = it }, session.adminText("settings.telephone.code"), isSecure = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword))
            }
            AdminPersonalButtons {
                NessieButton(
                    session.adminText("settings.telephone.confirm"), { verify() },
                    variant = NessieButtonVariant.Primary, isLoading = actions.busy == "verify")
            }
        }
    }
    AdminPersonalProblem(invalid ?: actions.error)
    AdminProfileCalls(session)
    NessieConfirm(
        removing, session.adminText("settings.common.remove"), session.adminText("settings.common.remove"),
        session.adminText("settings.common.cancel"),
        onConfirm = {
            removing = false
            invalid = null
            actions.adminSave(session, "remove", session.adminText("settings.telephone.removeFailed")) {
                session.delete(ADMIN_TELEPHONE_PATH)
                challenge = ""
                editing = false
            }
        },
        onDismiss = { removing = false },
    )
}
