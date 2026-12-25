package works.nessie.chat

import android.graphics.Bitmap
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import works.nessie.ui.*

/**
 * Frames a photo before it becomes the person's picture (`PictureCard.tsx`): how much larger, and
 * which part is kept. The cut itself is the profile page's ([AdminCrop]). [use] gets the finished
 * square.
 */
@Composable
internal fun FamilyMeCropSheet(
    session: PageSession, photo: Bitmap, name: String, saving: Boolean, problem: String?,
    onClose: () -> Unit, use: (AdminCrop) -> Unit,
) {
    // Per cent: 100 to 300 larger, and 0 to 100 across what is cut off.
    var zoom by remember(photo) { mutableIntStateOf(100) }
    var across by remember(photo) { mutableIntStateOf(50) }
    var down by remember(photo) { mutableIntStateOf(50) }
    val crop = AdminCrop(zoom / 100.0, across / 100.0, down / 100.0)
    NessieSheet(
        session.famHome("me.picture.cropTitle"), isPresented = true,
        onClose = { if (!saving) onClose() }, size = NessieSheetSize.Large,
        confirm = NessieSheetAction(
            session.famHome("me.picture.usePhoto"), enabled = !saving, isLoading = saving, onClick = { use(crop) },
        ),
    ) {
        NessiePageMargin {
            NessieText(
                session.famHome("me.picture.cropDescription"), role = NessieTextRole.Footnote,
                color = NessieColorRole.InkMuted)
        }
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            NessieAvatar(
                name, image = rememberAdminCrop(photo, crop), size = NessieAvatarSize.Xxl,
                shape = NessieAvatarShape.Tile)
        }
        FamilyCropControl(session.famHome("me.crop.zoom"), zoom, 100..300 step 10, !saving) { zoom = it }
        // A side is moved only when something of it is cut off.
        if (zoom > 100 || photo.width > photo.height) {
            FamilyCropControl(session.famHome("me.crop.horizontal"), across, 0..100 step 5, !saving) { across = it }
        }
        if (zoom > 100 || photo.height > photo.width) {
            FamilyCropControl(session.famHome("me.crop.vertical"), down, 0..100 step 5, !saving) { down = it }
        }
        if (problem != null) NessieErrorState(problem, layout = NessieStateLayout.Inline)
    }
}

@Composable
private fun FamilyCropControl(
    label: String, value: Int, choices: IntProgression, enabled: Boolean, choose: (Int) -> Unit,
) {
    NessiePageMargin {
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
            NessieText(label, role = NessieTextRole.Label, color = NessieColorRole.InkMuted)
            NessieSelect(label, value, choose, choices.map { NessieOption(it, "$it%") }, enabled = enabled)
        }
    }
}
