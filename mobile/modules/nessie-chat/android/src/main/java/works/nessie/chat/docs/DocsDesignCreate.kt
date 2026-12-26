package works.nessie.chat

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import works.nessie.ui.*

private val designIdeas = listOf("cafe", "portfolio", "event", "product")

/**
 * A new website or wireframe starts from what it is for. The designer is asked as the page is made, so the person
 * arrives at a page that is being drawn, as on the web (`DesignCreateDialog.tsx`).
 */
@Composable
internal fun DocsDesignCreate(
    session: PageSession, kind: DocsDesignKind, place: suspend () -> DocsDesignPlace, close: () -> Unit,
    created: (DocsStartedDesign) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var brief by remember(kind) { mutableStateOf("") }
    var name by remember(kind) { mutableStateOf("") }
    var photos by remember(kind) { mutableStateOf(emptyList<Uri>()) }
    var starting by remember(kind) { mutableStateOf(false) }
    var failed by remember(kind) { mutableStateOf(false) }

    fun start(words: String) {
        if (starting) return
        starting = true
        failed = false
        scope.launch {
            try {
                val wish = DocsDesignWish(kind, words.trim(), name.trim(), photos)
                created(DocsDesignStart.start(session, context, wish, place()))
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                // The sheet keeps what was typed and says so above it.
                failed = true
            } finally {
                starting = false
            }
        }
    }

    NessieSheet(
        session.docs(kind.title), isPresented = true, onClose = close, size = NessieSheetSize.Large,
        confirm = NessieSheetAction(
            session.docs("design.start"), enabled = brief.isNotBlank() && !starting, isLoading = starting,
        ) { start(brief) },
    ) {
        if (failed) {
            NessiePageMargin { NessieNotice(session.docs("design.failed"), tone = NessieTone.Danger) }
        }
        if (kind == DocsDesignKind.Wireframe) {
            NessiePageMargin {
                NessieText(
                    session.docs("design.wireframe.about"), role = NessieTextRole.Footnote,
                    color = NessieColorRole.InkMuted,
                )
            }
        }
        NessiePageMargin {
            NessieFormField(session.docs("design.brief"), help = session.docs("design.briefHelp")) {
                NessieTextArea(
                    brief, { brief = it }, session.docs("design.${kind.id}.example"), minLines = 5, maxLines = 12,
                )
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s6)) {
            NessiePageMargin {
                NessieText(
                    session.docs("design.ideas"), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
                )
            }
            NessieChipStrip {
                designIdeas.forEach { idea ->
                    NessieChip(
                        session.docs("design.ideas.$idea"), onClick = { brief = session.docs("design.briefs.$idea") },
                    )
                }
            }
        }
        // A wireframe says what a picture will be; it shows none.
        if (kind == DocsDesignKind.Website) DocsDesignPhotos(session, photos) { photos = it }
        NessiePageMargin {
            NessieFormField(session.docs("design.name")) {
                NessieTextField(name, { name = it }, session.docs("design.${kind.id}.name"))
            }
        }
        NessiePageMargin {
            NessieButton(session.docs("design.empty"), { start("") }, fullWidth = true, enabled = !starting)
        }
    }
}

@Composable
private fun DocsDesignPhotos(session: PageSession, photos: List<Uri>, change: (List<Uri>) -> Unit) {
    val chosen by rememberUpdatedState(photos)
    val picker = rememberLauncherForActivityResult(
        ActivityResultContracts.PickMultipleVisualMedia(DESIGN_PHOTOS),
    ) { uris -> change((chosen + uris).distinct().take(DESIGN_PHOTOS)) }
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
        NessiePageMargin {
            NessieFormField(session.docs("design.photosHelp")) {
                NessieButton(
                    session.docs("design.photos"),
                    { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                    icon = NessieIconName.Image, fullWidth = true, enabled = photos.size < DESIGN_PHOTOS,
                )
            }
        }
        if (photos.isNotEmpty()) {
            NessieChipStrip {
                photos.forEachIndexed { index, photo ->
                    NessieChip(
                        session.docs("design.photo", "number" to index + 1), icon = NessieIconName.Image,
                        onRemove = { change(photos - photo) },
                    )
                }
            }
        }
    }
}
