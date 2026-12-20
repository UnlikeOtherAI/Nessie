package works.nessie.ui

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NessieHTMLPreviewTest {
    private val authored = "<!doctype html><html><head><style>p { color: red }</style></head><p>Original</p></html>"

    @Test fun offlineDocumentKeepsTheAuthoredMarkupBehindTheNetworkPolicy() {
        val document = nessiePreviewDocument(authored, remoteImages = false)
        val policy = document.removeSuffix(authored)
        assertTrue(document.endsWith(authored))
        assertTrue(policy.contains("default-src 'none'; img-src data:;"))
        assertTrue(policy.contains("form-action 'none'"))
        assertFalse(policy.contains("https:"))
    }

    @Test fun selectedPreviewWidthOverridesTheDocumentViewport() {
        val viewport = """<meta name="viewport" content="width=device-width,initial-scale=1">"""
        val document = nessiePreviewDocument(viewport + authored, remoteImages = false, viewportWidth = 640)
        assertTrue(document.contains("""name="viewport" content="width=640""""))
        assertFalse(document.contains(viewport))
        assertTrue(document.endsWith(authored))
    }

    @Test fun consentAllowsRemoteImageSourcesWithoutOpeningOtherResourceTypes() {
        val policy = nessiePreviewDocument(authored, remoteImages = true).removeSuffix(authored)
        assertTrue(policy.contains("default-src 'none'; img-src data: https: http:;"))
        assertTrue(policy.contains("style-src 'unsafe-inline'"))
    }

    @Test fun darkPaperKeepsPicturesInColourAndCannotGrantRemoteImageConsent() {
        val paper = nessiePreviewDocument(authored, remoteImages = false, darkPaper = true).removeSuffix(authored)
        assertTrue(paper.contains("html,img,video{filter:invert"))
        assertTrue(paper.contains("img-src data:;"))
        assertFalse(paper.contains("https:"))
    }
}
