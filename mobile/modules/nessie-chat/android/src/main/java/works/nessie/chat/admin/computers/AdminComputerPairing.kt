package works.nessie.chat

import android.content.ClipData
import android.content.ClipboardManager
import android.net.Uri
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

private enum class AdminComputerPairingStep { Installed, Code, Enter, Testing, Connected, Share }

/** What the server said about one code, and the computer it became. Held only while the sheet is open. */
private data class AdminComputerFound(
    val code: String,
    val preview: JSONObject,
    val executorId: String = "",
    val pairingId: String = "",
)

private fun adminComputerRefusal(error: Exception): String {
    val status = (error as? PageFailure)?.code?.removePrefix("HTTP_")?.toIntOrNull() ?: 0
    return when {
        status == 429 -> "tooMany"
        status == 0 || status >= 500 -> "unavailable"
        else -> "invalid"
    }
}

/** Adding a computer: get a code on it, type it here, watch it connect and say who may use it. */
@Composable
internal fun AdminComputerPairing(session: AdminSession, initial: String, finish: () -> Unit) {
    val digits = remember { initial.filter(Char::isDigit).takeIf { it.length == 8 }.orEmpty() }
    val scope = rememberCoroutineScope()
    var step by remember {
        mutableStateOf(if (digits.isEmpty()) AdminComputerPairingStep.Installed else AdminComputerPairingStep.Enter)
    }
    var code by remember { mutableStateOf(digits) }
    var found by remember { mutableStateOf<AdminComputerFound?>(null) }
    var refusal by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var setup by remember { mutableStateOf(false) }
    var access by remember { mutableStateOf<JSONObject?>(null) }
    val machine = found?.preview?.text("machineName").orEmpty()

    /** `tab` empty opens the computer's overview. */
    fun open(tab: String) {
        val id = found?.executorId.orEmpty()
        finish()
        if (id.isNotEmpty()) session.open("/admin/computers/${segment(id)}$tab")
    }

    fun attempt(work: suspend () -> Unit) {
        if (busy) return
        busy = true
        refusal = ""
        scope.launch {
            try {
                work()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                refusal = adminComputerRefusal(error)
            } finally {
                busy = false
            }
        }
    }

    fun preview() {
        val entered = code.filterNot(Char::isWhitespace)
        if (entered.length != 8 || !entered.all(Char::isDigit)) {
            refusal = "invalid"
            return
        }
        attempt {
            val reply = session.post("/api/executor-pairing/preview", JSONObject().put("code", entered))
            val expires = parseTime(reply.text("expiresAt"))
            if (expires != null && expires.time <= System.currentTimeMillis()) {
                refusal = "invalid"
            } else {
                found = AdminComputerFound(entered, reply)
            }
        }
    }

    fun claim() {
        val target = found ?: return
        attempt {
            val options = session.get("/api/executor-pairing/options")
            val teams = options.rows("teams")
            if (teams.size != 1) {
                refusal = "noTeam"
                return@attempt
            }
            val body = JSONObject()
                .put("code", target.code)
                .put("fingerprint", target.preview.text("fingerprint"))
                .put("label", target.preview.text("machineName").trim().take(120))
                .put("teamId", teams.first().id)
                .put("scope", JSONObject().put("kind", "private").put("organizationId", options.obj("organization").id))
            val reply = session.post("/api/executor-pairing/claim", body)
            found = target.copy(executorId = reply.text("executorId"), pairingId = reply.text("pairingId"))
            code = ""
            step = AdminComputerPairingStep.Testing
        }
    }

    when (step) {
        AdminComputerPairingStep.Installed -> {
            NessiePageHeader(
                session.adminText("computersHome.add.installed.title"),
                subtitle = session.adminText("computersHome.add.installed.text"),
            )
            AdminComputerButton(session.adminText("computersHome.add.installed.yes")) {
                step = AdminComputerPairingStep.Code
            }
            AdminComputerButton(
                session.adminText("computersHome.add.installed.notYet"), NessieButtonVariant.Secondary,
            ) { setup = true }
            if (setup) AdminComputerSetup(session)
        }
        AdminComputerPairingStep.Code -> {
            AdminComputerCodeStep(session)
            AdminComputerButton(session.adminText("computersHome.add.code.next")) {
                step = AdminComputerPairingStep.Enter
            }
            AdminComputerButton(session.adminText("computersHome.back"), NessieButtonVariant.Plain) {
                step = AdminComputerPairingStep.Installed
            }
        }
        AdminComputerPairingStep.Enter -> {
            if (refusal.isNotEmpty()) NessiePageMargin {
                NessieNotice(session.adminText("computersHome.add.refusal.${refusal}"), tone = NessieTone.Danger)
            }
            val target = found
            if (target != null) {
                NessiePageHeader(
                    session.adminText("computersHome.add.confirm.title"),
                    subtitle = session.adminText("computersHome.add.confirm.text", "team" to session.viewer.teamName),
                )
                NessieSection {
                    NessieListRow(
                        target.preview.text("machineName"),
                        subtitle = session.computerOs(target.preview.obj("platformFacts").obj("platform").text("os")),
                    )
                }
                NessiePageMargin {
                    NessieNotice(session.adminText("computersHome.add.confirm.notYours"), tone = NessieTone.Warning)
                }
                AdminComputerButton(
                    if (busy) session.adminText("computersHome.add.confirm.connecting")
                    else session.adminText("computersHome.add.confirm.connect"),
                    busy = busy,
                ) { claim() }
                AdminComputerButton(
                    session.adminText("computersHome.add.confirm.otherCode"), NessieButtonVariant.Plain,
                    enabled = !busy,
                ) {
                    found = null
                    code = ""
                    refusal = ""
                }
            } else {
                NessiePageHeader(
                    session.adminText("computersHome.add.enter.title"),
                    subtitle = session.adminText("computersHome.add.enter.text"),
                )
                NessiePageMargin {
                    val label = session.adminText("computersHome.add.enter.label")
                    NessieFormField(label) {
                        NessieTextField(
                            code,
                            {
                                code = it.take(9)
                                refusal = ""
                            },
                            label,
                            enabled = !busy,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        )
                    }
                }
                AdminComputerButton(
                    if (busy) session.adminText("computersHome.add.enter.checking")
                    else session.adminText("computersHome.add.enter.next"),
                    busy = busy,
                ) { preview() }
                AdminComputerButton(
                    session.adminText("computersHome.back"), NessieButtonVariant.Plain, enabled = !busy,
                ) {
                    step = AdminComputerPairingStep.Code
                }
            }
        }
        AdminComputerPairingStep.Testing -> found?.let { target ->
            AdminComputerTesting(
                session, target.executorId, target.pairingId, machine,
                again = {
                    found = null
                    step = AdminComputerPairingStep.Code
                },
                openComputer = { open("") },
                connected = { executorId, read ->
                    access = read
                    found = target.copy(executorId = executorId)
                    step = AdminComputerPairingStep.Connected
                },
            )
        }
        AdminComputerPairingStep.Connected -> {
            val os = session.computerOs(found?.preview?.obj("platformFacts")?.obj("platform")?.text("os").orEmpty())
            val latest = access?.rows("descriptorRevisions").orEmpty()
                .filter { it.text("reviewStatus") == "active" }.maxByOrNull { it.optInt("revision") }
            NessiePageHeader(
                session.adminText("computersHome.add.connected.title"),
                subtitle = session.adminText("computersHome.add.connected.text", "machine" to machine, "os" to os),
            )
            if (latest != null) NessieSection {
                AdminComputerShares(
                    session, session.adminText("computersHome.add.connected.folders"),
                    latest.strings("workspaceFolders"),
                )
                AdminComputerShares(
                    session, session.adminText("computersHome.add.connected.programs"),
                    latest.strings("commandAllowlist"),
                )
            }
            NessiePageMargin {
                NessieNotice(session.adminText("computersHome.add.connected.change", "machine" to machine))
            }
            AdminComputerButton(session.adminText("computersHome.add.connected.continue")) {
                step = AdminComputerPairingStep.Share
            }
        }
        AdminComputerPairingStep.Share ->
            AdminComputerShareStep(session, found?.executorId.orEmpty(), machine, ::open)
    }
}

@Composable
private fun AdminComputerShares(session: AdminSession, title: String, values: List<String>) {
    NessieListRow(
        title,
        subtitle = if (values.isEmpty()) session.adminText("computersHome.add.connected.none")
        else values.joinToString(" · "),
        subtitleLines = 10,
    )
}

@Composable
private fun AdminComputerCodeStep(session: AdminSession) {
    val context = LocalContext.current
    var copied by remember { mutableStateOf(false) }
    val origin = remember { Uri.parse(session.page.route.origin) }
    val host = origin.host.orEmpty().lowercase()
    val custom = host.isNotEmpty() && host != "nessie.works" && !host.endsWith(".nessie.works")
    val address = "${origin.scheme}://${origin.encodedAuthority}"
    val lines = listOfNotNull(
        session.adminText("computersHome.add.code.text"),
        session.adminText("computersHome.add.code.steps.open"),
        session.adminText("computersHome.add.code.steps.addTeam"),
        if (custom) session.adminText("computersHome.add.code.steps.address").replace("<addr/>", address) else null,
        session.adminText("computersHome.add.code.steps.copy"),
        session.adminText("computersHome.add.code.cli"),
    ).joinToString("\n")
    NessiePageHeader(session.adminText("computersHome.add.code.title"))
    AdminComputerNote(adminComputerPlain(lines))
    if (custom) {
        NessiePageMargin { NessieCodeBlock(address) }
        AdminComputerButton(
            if (copied) session.adminText("computersHome.copied")
            else session.adminText("computersHome.copyAddress", "address" to address),
            NessieButtonVariant.Secondary,
        ) {
            context.getSystemService(ClipboardManager::class.java)?.let {
                it.setPrimaryClip(ClipData.newPlainText(address, address))
                copied = true
            }
        }
    }
}

/** Every three seconds until the computer is online or somebody stopped the pairing on it. */
@Composable
private fun AdminComputerTesting(
    session: AdminSession,
    claimed: String,
    pairingId: String,
    machine: String,
    again: () -> Unit,
    openComputer: () -> Unit,
    connected: (String, JSONObject?) -> Unit,
) {
    var cancelled by remember { mutableStateOf(false) }
    var slow by remember { mutableStateOf(false) }
    var waiting by remember { mutableIntStateOf(0) }
    LaunchedEffect(pairingId, waiting) {
        val started = System.currentTimeMillis()
        while (session.page.active()) {
            val outcome = adminComputerOptional {
                session.get("/api/executor-pairing/${segment(pairingId)}/outcome")
            }
            val status = outcome?.text("status").orEmpty()
            val executorId = if (status == "reused") {
                outcome?.text("retainedExecutorId").orEmpty().ifEmpty { claimed }
            } else claimed
            if (status == "cancelled") {
                cancelled = true
                break
            }
            val record = adminComputerOptional { session.get(adminComputerPath(executorId)) }
            if (status == "reused" && record?.text("status") == "revoked") {
                cancelled = true
                break
            }
            if (record?.text("status") == "online") {
                val access = adminComputerOptional { session.get(adminComputerPath(executorId, "/access")) }
                connected(executorId, access)
                break
            }
            delay(3_000)
            if (System.currentTimeMillis() - started >= 60_000) slow = true
        }
    }
    val name = "machine" to machine
    if (cancelled) {
        NessiePageHeader(
            session.adminText("computersHome.add.testing.cancelled.title", name),
            subtitle = session.adminText("computersHome.add.testing.cancelled.text", name),
        )
        AdminComputerButton(session.adminText("computersHome.add.testing.cancelled.again"), onClick = again)
    } else if (slow) {
        NessiePageHeader(
            session.adminText("computersHome.add.testing.slow.title", name),
            subtitle = listOf(
                session.adminText("computersHome.add.testing.slow.text", name),
                session.adminText("computersHome.add.testing.slow.stillOpen", name),
                session.adminText("computersHome.add.testing.slow.awake", name),
            ).joinToString("\n"),
        )
        AdminComputerButton(session.adminText("computersHome.add.testing.slow.wait")) {
            slow = false
            waiting++
        }
        AdminComputerButton(
            session.adminText("computersHome.add.testing.slow.openComputer", name), NessieButtonVariant.Secondary,
            onClick = openComputer,
        )
    } else {
        NessiePageHeader(
            session.adminText("computersHome.add.testing.title", name),
            subtitle = session.adminText("computersHome.add.testing.text"),
        )
        NessieSpinner(label = session.adminText("computersHome.add.testing.waiting", name))
    }
}
