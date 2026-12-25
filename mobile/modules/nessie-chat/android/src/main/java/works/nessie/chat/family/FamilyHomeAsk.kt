package works.nessie.chat

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/**
 * Ask Nessie: type it or add a photo, then Ask. It opens the person's own chat with their assistant
 * and sends what they wrote as their own message; with nothing typed it only opens it.
 */
@Composable
internal fun FamilyHomeAsk(session: PageSession) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val actions = rememberActions()
    var draft by remember { mutableStateOf("") }
    /** The uploaded photo: its attachment id and name. */
    var photo by remember { mutableStateOf<Pair<String, String>?>(null) }
    var uploading by remember { mutableStateOf(false) }
    var photoFailed by remember { mutableStateOf(false) }
    /** The camera, not the upload, was refused. */
    var cameraRefused by remember { mutableStateOf(false) }

    /** Uploads a photo so Ask can send it. */
    fun addPhoto(read: suspend () -> JSONObject?) {
        scope.launch {
            uploading = true
            photoFailed = false
            val saved = familyOptional { read() }
            if (saved == null) photoFailed = true else photo = saved.id to saved.text("name")
            uploading = false
        }
    }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) addPhoto { session.uploadPicture(context, uri) }
    }
    // The camera, beside the library: the two ways the web's one file control offers.
    val camera = rememberCameraShot { outcome ->
        when {
            outcome == CameraOutcome.Refused -> {
                cameraRefused = true
                photoFailed = false
            }
            outcome is CameraOutcome.Taken -> addPhoto { outcome.photo.use { session.uploadPicture(context, it.uri) } }
        }
    }

    fun ask() {
        if (uploading) return
        val content = draft.trim()
        val attached = photo
        actions.submit("ask", session.famHome("home.ask.failed")) {
            val channel = if (content.isEmpty() && attached == null) {
                session.familyAssistantChat().id
            } else {
                session.familyAskAssistant(
                    content.ifEmpty { session.famHome("home.ask.photoLine") }, listOfNotNull(attached?.first))
            }
            draft = ""
            photo = null
            session.open(FamilyPaths.conversation(channel))
        }
    }

    val mic = if (uploading || actions.busy != null) null
        else rememberDictationControl(session) { words -> draft = familyDictated(draft, words).take(4000) }

    NessieSection {
        NessieRowLayout(
            leading = { NessieIcon(NessieIconName.Sparkles, color = NessieColorRole.InkSubtle) },
            trailing = {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    FamilyMicrophone(mic)
                    NessieIconButton(
                        NessieIconName.Image, session.famHome("home.ask.photo"),
                        onClick = {
                            picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                        },
                        size = NessieButtonSize.Compact, enabled = !uploading,
                    )
                    if (camera != null) NessieIconButton(
                        NessieIconName.Camera, session.fam("native.camera.take"), onClick = camera,
                        size = NessieButtonSize.Compact, enabled = !uploading,
                    )
                }
            },
        ) {
            NessieTextField(
                draft, { draft = it }, session.famHome("home.ask.placeholder"), maxLength = 4000, onSubmit = ::ask)
        }
        mic?.let { NessiePageMargin { DictationFeedback(it, session.copy) } }
        photo?.let { (_, name) ->
            NessiePageMargin {
                NessieNotice(session.famHome("home.ask.photoAdded", "name" to name)) {
                    NessieLink(session.famHome("home.ask.photoRemove"), { photo = null })
                }
            }
        }
        NessiePageMargin {
            NessieButton(
                session.famHome("home.ask.button"), onClick = ::ask, variant = NessieButtonVariant.Primary,
                fullWidth = true, isLoading = uploading || actions.busy != null,
            )
        }
        if (cameraRefused) {
            FamilyRefusalLine(session.fam("native.camera.denied"))
        } else if (photoFailed) {
            FamilyRefusalLine(session.famHome("home.ask.failed"))
        }
        actions.error?.let { FamilyRefusalLine(it) }
    }
}
