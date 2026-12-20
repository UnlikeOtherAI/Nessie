package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AttachmentPreviewTest {
    @Test
    fun previewUsesMediaTypeAndOnlyFallsBackToExtensionForUnknownTypes() {
        assertEquals(PreviewKind.Pdf, attachmentPreviewKind("Application/PDF; charset=binary", "file"))
        assertEquals(PreviewKind.Image, attachmentPreviewKind("image/png", "report.pdf"))
        assertEquals(PreviewKind.Pdf, attachmentPreviewKind("application/octet-stream", "report.PDF"))
        assertEquals(PreviewKind.Image, attachmentPreviewKind("", "report.WebP"))
        assertNull(attachmentPreviewKind("text/html", "report.pdf"))
        assertNull(attachmentPreviewKind("image/svg+xml", "report.png"))
        assertEquals(PreviewKind.Word, attachmentPreviewKind("", "report.DOCX"))
        assertEquals(PreviewKind.Workbook, attachmentPreviewKind("application/octet-stream", "report.xlsx"))
        assertEquals(PreviewKind.Slides, attachmentPreviewKind("", "report.pptx"))
        assertEquals(PreviewKind.Text, attachmentPreviewKind("text/csv", "export"))
        assertNull(attachmentPreviewKind("text/html", "report.docx"))
        assertNull(attachmentPreviewKind("", "macro.docm"))
    }

    @Test
    fun reviewKeepsFourKAtNativeResolutionAndRejectsUnsafeAllocations() {
        assertEquals(true, reviewableImage(4096, 2160, 128L * 1024 * 1024))
        assertEquals(false, reviewableImage(4096, 2160, 64L * 1024 * 1024))
        assertEquals(false, reviewableImage(Int.MAX_VALUE, Int.MAX_VALUE, Long.MAX_VALUE))
    }

    @Test
    fun previewKeepsSmallImagesAndBoundsLargeDecodes() {
        assertEquals(1, attachmentSampling(2048, 4096))
        assertEquals(2, attachmentSampling(2049, 4096))
        assertEquals(4, attachmentSampling(8192, 8192))
        assertEquals(256, attachmentSampling(Int.MAX_VALUE, 1))
    }
}
