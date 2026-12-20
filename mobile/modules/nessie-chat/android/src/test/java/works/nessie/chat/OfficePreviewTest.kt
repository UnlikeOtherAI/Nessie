package works.nessie.chat

import java.io.File
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.assertThrows
import org.junit.Test

class OfficePreviewTest {
    private fun preview(kind: PreviewKind, vararg parts: Pair<String, String>): OfficePreview {
        val file = File.createTempFile("preview", ".zip")
        return try {
            ZipOutputStream(file.outputStream()).use { zip ->
                for ((path, content) in parts) {
                    zip.putNextEntry(ZipEntry(path))
                    zip.write(content.toByteArray())
                    zip.closeEntry()
                }
            }
            officePreview(file, kind) {
                assertEquals("picture", it.decodeToString())
                "data:image/png;base64,dGVzdA=="
            }
        } finally {
            file.delete()
        }
    }

    @Test
    fun wordKeepsRunFormattingAndLocalPicturesButDoesNotLoadLinkedImagesOrCopyMarkup() {
        val doc = preview(PreviewKind.Word,
            "word/document.xml" to """<w:document xmlns:w="word" xmlns:r="rel" xmlns:a="drawing">
                <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Review &amp; &lt;script&gt;</w:t></w:r></w:p>
                <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Proof</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
                <a:blip r:embed="local"/><a:blip r:embed="remote"/><a:blip r:embed="outside"/>
            </w:document>""",
            "word/media/test.png" to "picture", "word/media/linked.png" to "blocked",
            "word/_rels/document.xml.rels" to """<Relationships>
                <Relationship Id="local" Target="media/test.png"/>
                <Relationship Id="remote" TargetMode="External" Target="media/linked.png"/>
                <Relationship Id="outside" Target="../word/media/linked.png"/>
            </Relationships>""")
        assertTrue(doc.html.contains("font-weight:bold"))
        assertTrue(doc.html.contains("Review &amp; &lt;script&gt;"))
        assertTrue(doc.html.contains("<table><tr><td>"))
        assertTrue(doc.html.contains("<img src='data:image/png;base64,dGVzdA=='>"))
    }

    @Test
    fun wordPreservesOnlyReferencedHeadersAndFootersInReadingOrder() {
        val doc = preview(PreviewKind.Word,
            "word/document.xml" to """<document><p><t>Body</t></p><sectPr>
                <headerReference id="top"/><footerReference id="bottom"/></sectPr></document>""",
            "word/header1.xml" to "<hdr><p><t>Private</t></p></hdr>",
            "word/header2.xml" to "<hdr><p><t>Unused</t></p></hdr>",
            "word/footer1.xml" to "<ftr><p><t>Contact</t></p></ftr>",
            "word/_rels/document.xml.rels" to """<Relationships>
                <Relationship Id="top" Target="header1.xml"/>
                <Relationship Id="bottom" Target="footer1.xml"/></Relationships>""")
        assertTrue(doc.html.indexOf("Private") in 0 until doc.html.indexOf("Body"))
        assertTrue(doc.html.indexOf("Contact") > doc.html.indexOf("Body"))
        assertFalse(doc.html.contains("Unused"))
    }

    @Test
    fun workbookUsesCellStylesAndWorkbookDateEpoch() {
        fun render(epoch: Boolean) = preview(PreviewKind.Workbook,
            "xl/workbook.xml" to """<workbook><workbookPr date1904="$epoch"/></workbook>""",
            "xl/styles.xml" to """<styleSheet><numFmts><numFmt numFmtId="166" formatCode="[${'$'}USD-409]#,##0.00"/></numFmts>
                <cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="166"/></cellXfs></styleSheet>""",
            "xl/worksheets/sheet1.xml" to """<worksheet><sheetData><row r="1">
                <c r="A1" s="1"><v>61</v></c><c r="B1" s="2"><v>12.5</v></c>
            </row></sheetData></worksheet>""").html
        val html = render(false)
        assertTrue(html.contains(String.format(java.util.Locale.getDefault(), "%04d-%02d-%02d", 1900, 3, 1)))
        assertTrue(html.contains("USD " + java.text.NumberFormat.getNumberInstance().apply {
            minimumFractionDigits = 2
        }.format(12.5)))
        assertTrue(render(true).contains(String.format(java.util.Locale.getDefault(), "%04d-%02d-%02d", 1904, 3, 2)))
    }

    @Test
    fun sheetKeepsBlankColumnsSharedStringsAndCachedValuesOnly() {
        val doc = preview(PreviewKind.Workbook,
            "xl/sharedStrings.xml" to "<sst><si><t>Studio</t></si></sst>",
            "xl/worksheets/sheet1.xml" to """<worksheet><sheetData><row r="1">
                <c t="s" r="A1"><v>0</v></c><c r="C1"><f>2+3</f><v>5</v></c>
            </row></sheetData></worksheet>""")
        assertTrue(doc.html.contains("<td>Studio</td><td colspan='1'></td><td>5</td>"))
        assertFalse(doc.html.contains("2+3"))
    }

    @Test
    fun chartOnlySlideUsesCachedSeriesAndProvidesTheSameReadableValues() {
        val doc = preview(PreviewKind.Slides,
            "ppt/slides/slide1.xml" to """<sld><cSld><spTree><graphicFrame>
                <chart id="local"/></graphicFrame></spTree></cSld></sld>""",
            "ppt/slides/_rels/slide1.xml.rels" to """<Relationships>
                <Relationship Id="local" Target="../charts/chart1.xml"/></Relationships>""",
            "ppt/charts/chart1.xml" to """<chartSpace><chart><title><t>Proofs</t></title>
                <plotArea><barChart><ser><tx><v>Sent</v></tx>
                <cat><strLit><pt idx="0"><v>May</v></pt></strLit></cat>
                <val><numRef><numCache><pt idx="0"><v>17</v></pt></numCache></numRef></val>
                </ser></barChart></plotArea></chart></chartSpace>""")
        val chart = doc.charts.single()
        assertEquals("Proofs", chart.title)
        assertEquals(listOf("Sent"), chart.series)
        assertEquals("May", chart.points.single().label)
        assertEquals(listOf(17.0), chart.points.single().values)
        assertTrue(doc.html.contains("<th>May</th><td>17</td>"))
    }

    @Test
    fun rejectsDocumentTypeDeclarationsAndOverBudgetPartsBeforeParsing() {
        val path = "word/document.xml"
        assertThrows(IllegalArgumentException::class.java) {
            preview(PreviewKind.Word, path to """<!DOCTYPE t [<!ENTITY title "Proof">]><t>&title;</t>""")
        }
        assertThrows(IllegalArgumentException::class.java) {
            preview(PreviewKind.Word, path to "<t>" + "x".repeat(4_000_000) + "</t>")
        }
    }
}
