package works.nessie.chat

import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import works.nessie.ui.*

/** What the sheet says about the picture it frames. */
internal class PhotoCropWords(
    val title: String, val description: String, val use: String,
    val zoom: String, val horizontal: String, val vertical: String,
)

/** Hands the finished picture to an upload as a PNG file, which is gone afterwards. */
internal suspend fun <T> Bitmap.asPngUpload(context: Context, upload: suspend (uri: String) -> T): T =
    withContext(Dispatchers.IO) {
        val file = File.createTempFile("avatar-", ".png", context.cacheDir)
        try {
            file.outputStream().use { check(compress(Bitmap.CompressFormat.PNG, 100, it)) }
            upload(Uri.fromFile(file).toString())
        } finally {
            file.delete()
        }
    }

/**
 * Frames a photo before it becomes somebody's or something's picture: how much larger, and which part is
 * kept. The cut itself is the profile page's ([AdminCrop]). [use] gets the finished square.
 */
@Composable
internal fun PhotoCropSheet(
    photo: Bitmap, name: String, words: PhotoCropWords, saving: Boolean, problem: String?,
    onClose: () -> Unit, use: (AdminCrop) -> Unit,
) {
    // Per cent: 100 to 300 larger, and 0 to 100 across what is cut off.
    var zoom by remember(photo) { mutableIntStateOf(100) }
    var across by remember(photo) { mutableIntStateOf(50) }
    var down by remember(photo) { mutableIntStateOf(50) }
    val crop = AdminCrop(zoom / 100.0, across / 100.0, down / 100.0)
    NessieSheet(
        words.title, isPresented = true,
        onClose = { if (!saving) onClose() }, size = NessieSheetSize.Large,
        confirm = NessieSheetAction(
            words.use, enabled = !saving, isLoading = saving, onClick = { use(crop) },
        ),
    ) {
        NessiePageMargin {
            NessieText(
                words.description, role = NessieTextRole.Footnote,
                color = NessieColorRole.InkMuted)
        }
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            NessieAvatar(
                name, image = rememberAdminCrop(photo, crop), size = NessieAvatarSize.Xxl,
                shape = NessieAvatarShape.Tile)
        }
        PhotoCropControl(words.zoom, zoom, 100..300 step 10, !saving) { zoom = it }
        // A side is moved only when something of it is cut off.
        if (zoom > 100 || photo.width > photo.height) {
            PhotoCropControl(words.horizontal, across, 0..100 step 5, !saving) { across = it }
        }
        if (zoom > 100 || photo.height > photo.width) {
            PhotoCropControl(words.vertical, down, 0..100 step 5, !saving) { down = it }
        }
        if (problem != null) NessieErrorState(problem, layout = NessieStateLayout.Inline)
    }
}

@Composable
private fun PhotoCropControl(
    label: String, value: Int, choices: IntProgression, enabled: Boolean, choose: (Int) -> Unit,
) {
    NessiePageMargin {
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
            NessieText(label, role = NessieTextRole.Label, color = NessieColorRole.InkMuted)
            NessieSelect(label, value, choose, choices.map { NessieOption(it, "$it%") }, enabled = enabled)
        }
    }
}
