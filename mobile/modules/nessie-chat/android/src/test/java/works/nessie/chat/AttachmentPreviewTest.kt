package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import works.nessie.ui.NessieMediaKind

class AttachmentPreviewTest {
    @get:Rule
    val folder = TemporaryFolder()

    @Test
    fun aLongTextFileShowsItsStartWithoutADividedCharacter() {
        val file = folder.newFile("export.csv").apply { writeText("ab\u20ACcd") }
        assertEquals("ab\u20ACcd" to false, textStart(file, 7).let { it.text to it.cut })
        assertEquals("ab\u20ACc" to true, textStart(file, 6).let { it.text to it.cut })
        assertEquals("ab\u20AC" to true, textStart(file, 5).let { it.text to it.cut })
        assertEquals("ab" to true, textStart(file, 4).let { it.text to it.cut })
        assertEquals("ab" to true, textStart(file, 3).let { it.text to it.cut })
    }

    @Test
    fun previewUsesMediaTypeAndOnlyFallsBackToExtensionForUnknownTypes() {
        assertEquals(PreviewKind.Pdf, attachmentPreviewKind("Application/PDF; charset=binary", "file"))
        assertEquals(PreviewKind.Image, attachmentPreviewKind("image/png", "report.pdf"))
        assertEquals(PreviewKind.Pdf, attachmentPreviewKind("application/octet-stream", "report.PDF"))
        assertEquals(PreviewKind.Image, attachmentPreviewKind("", "report.WebP"))
        // Text is drawn as text and never run, an HTML or SVG file included, as on the web.
        assertEquals(PreviewKind.Text, attachmentPreviewKind("text/html", "report.pdf"))
        assertEquals(PreviewKind.Text, attachmentPreviewKind("image/svg+xml", "report.png"))
        assertEquals(PreviewKind.Word, attachmentPreviewKind("", "report.DOCX"))
        assertEquals(PreviewKind.Workbook, attachmentPreviewKind("application/octet-stream", "report.xlsx"))
        assertEquals(PreviewKind.Slides, attachmentPreviewKind("", "report.pptx"))
        assertEquals(PreviewKind.Text, attachmentPreviewKind("text/csv", "export"))
        assertEquals(PreviewKind.Text, attachmentPreviewKind("text/html", "report.docx"))
        assertNull(attachmentPreviewKind("", "macro.docm"))
    }

    @Test
    fun codeHeicSoundAndVideoOpenAsTheWebOpensThem() {
        assertEquals(PreviewKind.Text, attachmentPreviewKind("application/json", "data"))
        assertEquals(PreviewKind.Text, attachmentPreviewKind("application/vnd.api+json", "data"))
        assertEquals(PreviewKind.Text, attachmentPreviewKind("application/xml; charset=utf-8", "data"))
        assertEquals(PreviewKind.Text, attachmentPreviewKind("application/yaml", "data"))
        assertEquals(PreviewKind.Text, attachmentPreviewKind("application/javascript", "app"))
        assertEquals(PreviewKind.Text, attachmentPreviewKind("application/octet-stream", "Main.KT"))
        assertEquals(PreviewKind.Text, attachmentPreviewKind("", "notes.log"))
        assertEquals(PreviewKind.Image, attachmentPreviewKind("image/heic", "photo"))
        assertEquals(PreviewKind.Image, attachmentPreviewKind("", "photo.HEIC"))
        assertEquals(PreviewKind.Audio, attachmentPreviewKind("audio/mpeg", "voice"))
        assertEquals(PreviewKind.Video, attachmentPreviewKind("video/mp4", "clip"))
        assertEquals(PreviewKind.Video, attachmentPreviewKind("application/octet-stream", "clip.MOV"))
        assertEquals(PreviewKind.Audio, attachmentPreviewKind("", "voice.opus"))
        // A specific binary type wins over the name.
        assertNull(attachmentPreviewKind("application/zip", "notes.txt"))
        assertNull(attachmentPreviewKind("application/zip", "clip.mp4"))
    }

    @Test
    fun soundAndVideoGoToThePlayerAndNothingElseDoes() {
        assertEquals(NessieMediaKind.Audio, PreviewKind.Audio.media)
        assertEquals(NessieMediaKind.Video, PreviewKind.Video.media)
        assertEquals(2, PreviewKind.entries.count { it.media != null })
    }

    @Test
    fun aMessageShowsPicturesThenVideosThenVoiceMessagesThenTheRest() {
        val types = listOf("application/pdf", "audio/ogg; codecs=opus", "image/png", "video/mp4", "text/plain")
        assertEquals(
            listOf("image/png", "video/mp4", "audio/ogg; codecs=opus", "application/pdf", "text/plain"),
            types.sortedBy(::inboxFileOrder),
        )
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
