package works.nessie.chat

import android.net.Uri
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*

private const val ADMIN_THEME_LIMIT = 128 * 1024

/** Upload a theme archive: the server reads it first, then it is saved for the team or the organisation. */
@Composable
internal fun AdminAppearanceUpload(
    session: AdminSession, canTeam: Boolean, canOrganisation: Boolean, done: () -> Unit,
) {
    val resolver = LocalContext.current.contentResolver
    val actions = rememberActions()
    var archive by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var scope by remember { mutableStateOf(if (canTeam) "team" else "organization") }
    var makeDefault by remember { mutableStateOf(false) }
    val failed = session.adminText("settings.appearance.custom.failed")

    fun read(uri: Uri) {
        name = ""
        actions.adminSave(session, "read", failed, reload = false) {
            val encoded = withContext(Dispatchers.IO) {
                val data = ByteArrayOutputStream()
                checkNotNull(resolver.openInputStream(uri)).use { stream ->
                    val buffer = ByteArray(8 * 1024)
                    while (true) {
                        val count = stream.read(buffer)
                        if (count < 0) break
                        require(data.size() + count <= ADMIN_THEME_LIMIT)
                        data.write(buffer, 0, count)
                    }
                }
                Base64.encodeToString(data.toByteArray(), Base64.NO_WRAP)
            }
            val preview = session.post("$ADMIN_THEMES_PATH/preview", JSONObject().put("archive", encoded))
            archive = encoded
            name = preview.obj("manifest").text("name")
        }
    }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) read(uri)
    }

    AdminPersonalHint(session.adminText("settings.appearance.custom.tooLarge"))
    AdminPersonalButtons {
        NessieButton(
            session.adminText("settings.appearance.custom.zip"),
            { picker.launch(arrayOf("application/zip", "application/x-zip-compressed")) },
            icon = NessieIconName.FileImport, isLoading = actions.busy == "read")
    }
    if (name.isNotEmpty()) {
        NessieSection {
            NessieValueRow(session.adminText("settings.appearance.custom.upload"), name)
            NessieSwitchRow(
                session.adminText("settings.appearance.custom.makeDefault"), makeDefault, { makeDefault = it })
        }
        if (canTeam && canOrganisation) {
            NessiePageMargin {
                NessieSegmentedControl(
                    session.adminText("settings.appearance.custom.scope"), scope, { scope = it },
                    listOf(
                        NessieOption("team", session.adminText("settings.appearance.custom.thisTeam")),
                        NessieOption(
                            "organization", session.adminText("settings.appearance.custom.organization")),
                    ))
            }
        }
        AdminPersonalButtons {
            NessieButton(
                session.adminText("settings.appearance.custom.submit"),
                {
                    actions.adminSave(session, "upload", failed, reload = false) {
                        val body = JSONObject().put("archive", archive).put("scope", scope)
                            .put("makeDefault", makeDefault)
                        session.post(ADMIN_THEMES_PATH, body)
                        done()
                    }
                },
                variant = NessieButtonVariant.Primary, isLoading = actions.busy == "upload")
        }
    }
    AdminPersonalProblem(actions.error)
}
