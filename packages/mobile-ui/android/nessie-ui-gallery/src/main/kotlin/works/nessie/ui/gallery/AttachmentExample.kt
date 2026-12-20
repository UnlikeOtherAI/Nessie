package works.nessie.ui.gallery

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import works.nessie.ui.NessieAttachmentPreview

// The sample supplies the active raster page as a host's PDF renderer would.
@Composable
internal fun AttachmentExample(modifier: Modifier = Modifier) {
    var page by remember { mutableIntStateOf(1) }
    NessieAttachmentPreview("Proof.pdf", proofImage(page), "Loading…", modifier,
        page = page, pageCount = 2, onPageChange = { page = it })
}

@Composable
internal fun proofImage(page: Int) = remember(page) {
    val bitmap = Bitmap.createBitmap(240, 160, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    canvas.drawColor(Color.WHITE)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textSize = 20f
        color = Color.BLACK
    }
    canvas.drawText(if (page == 1) "Purchase order" else "Delivery address", 20f, 44f, paint)
    bitmap.asImageBitmap()
}
