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
    fun slidesKeepInheritedContentInLayerOrderWithPartScopedRelationships() {
        val html = inheritedSlides().html
        assertTrue(html.indexOf("Master legend") in 0 until html.indexOf("Layout legend"))
        assertTrue(html.indexOf("Layout legend") in 0 until html.indexOf("Slide body"))
        assertTrue(html.contains("Master footer"))
        assertTrue(html.contains("Slide footer"))
        assertTrue(html.contains("left:10.0%;top:80.0px;width:20.0%;'><p"))
        assertTrue(html.contains("background-color:#FFAA00"))
        assertTrue(html.contains("<img src='data:image/png;base64,dGVzdA=='>"))
        assertFalse(html.contains("Master body prompt"))
        assertFalse(html.contains("Layout body prompt"))
        assertFalse(html.contains("Layout footer"))
        assertFalse(html.contains("Hidden classification"))
    }

    @Test
    fun slidesHonorMasterVisibilityAndFieldFlags() {
        for (html in listOf(
            inheritedSlides(slideFlags = "showMasterSp=\"0\"").html,
            inheritedSlides(layoutFlags = "showMasterSp=\"false\"").html,
        )) {
            assertFalse(html.contains("Master legend"))
            assertFalse(html.contains("Master footer"))
            assertTrue(html.contains("Layout legend"))
            assertTrue(html.contains("Slide body"))
        }
        val html = inheritedSlides(layoutFields = """<hf hdr="0"/>""").html
        assertFalse(html.contains("Master footer"))
        assertTrue(html.contains("Slide footer"))
    }

    @Test fun slideBackgroundInheritsOnlyUntilTheNearestOverride() {
        val solid = """<bg><bgPr><solidFill><srgbClr val="113355"/></solidFill></bgPr></bg>"""
        val picture = """<bg><bgPr><blipFill><blip embed="logo"/></blipFill></bgPr></bg>"""
        val clear = "<bg><bgPr><noFill/></bgPr></bg>"
        assertTrue(inheritedSlides(masterBg = solid).html.contains("background-color:#113355"))
        val inherited = inheritedSlides(masterBg = solid, layoutBg = picture).html
        assertTrue(inherited.contains("background:url(\"data:image/png"))
        assertFalse(inherited.contains("#113355"))
        assertFalse(inheritedSlides(masterBg = solid, slideBg = clear).html.contains("#113355"))
        assertFalse(inheritedSlides(slideBg = picture).html.contains("background:url"))
        assertFalse(inheritedSlides(slideBg = solid.replace("113355", "a;bad!")).html.contains("bad!"))
    }

    @Test fun inheritedGradientKeepsConsecutiveStopsAtTheSamePosition() {
        val fill = """<bg><bgPr><gradFill><gsLst>
            <gs pos="0"><srgbClr val="111111"/></gs>
            <gs pos="10000"><srgbClr val="112233"/></gs>
            <gs pos="10%"><srgbClr val="445566"/></gs>
            <gs pos="100000"><srgbClr val="FFFFFF"/></gs>
        </gsLst></gradFill></bgPr></bg>"""
        val html = inheritedSlides(masterBg = fill).html
        assertTrue(html.contains("#111111 0.0%,#112233 10.0%,#445566 10.0%,#FFFFFF 100.0%"))
    }

    @Test fun radialBackgroundAndShapeKeepTheirOwnGeometryAndStops() {
        val colors = """<gsLst><gs pos="0"><srgbClr val="101010"/></gs>
            <gs pos="100000"><srgbClr val="FFAAEE"/></gs></gsLst>"""
        val focus = """<path path="circle"><fillToRect l="25000" t="75%" r="75000" b="25%"/></path>"""
        val fill = "<bg><bgPr><gradFill>$colors$focus</gradFill></bgPr></bg>"
        val shape = """<gradFill>$colors<lin ang="5400000"/></gradFill>"""
        val html = inheritedSlides(masterBg = fill, shapeFill = shape).html
        assertTrue(html.contains("radial-gradient(circle at 25.0% 75.0%,#101010 0.0%,#FFAAEE 100.0%)"))
        assertTrue(html.contains("linear-gradient(180.0deg,#101010 0.0%,#FFAAEE 100.0%)"))
    }

    @Test fun arrowsRoundedAndCustomGeometryKeepTheirFillBehindTheText() {
        val arrow = inheritedSlides(geometry = """<prstGeom prst="rightArrow"/>""").html
        assertTrue(arrow.contains("M0 25H50V0L100 50"))
        assertTrue(arrow.contains("background-color:#FFAA00"))
        val rounded = inheritedSlides(geometry = """<prstGeom prst="roundRect"/>""").html
        assertTrue(rounded.contains("Q100 0 100 16"))
        val custom = """<custGeom><pathLst><path w="200" h="20">
            <moveTo><pt x="10" y="0"/></moveTo><lnTo><pt x="200" y="20"/></lnTo>
            <lnTo><pt x="0" y="20"/></lnTo><close/></path></pathLst></custGeom>"""
        assertTrue(inheritedSlides(geometry = custom).html.contains("M5.0 0.0 L100.0 100.0 L0.0 100.0 Z"))
        val invalid = inheritedSlides(geometry = custom.replace("x=\"10\"", "x=\"bad-path\"")).html
        assertFalse(invalid.contains("bad-path"))
        assertTrue(invalid.contains("Master legend"))
    }

    @Test fun groupedShapesUseTheirLocalFrameAndSkipHiddenChildren() {
        val diagram = """<grpSp>
            <grpSpPr><xfrm rot="5400000" flipH="1"><off x="50" y="50"/><ext cx="400" cy="200"/>
            <chOff x="300" y="500"/><chExt cx="800" cy="400"/></xfrm></grpSpPr>
            <sp><spPr><xfrm><off x="500" y="700"/><ext cx="400" cy="200"/></xfrm>
            <prstGeom prst="rightArrow"/><solidFill><srgbClr val="21ACFF"/></solidFill></spPr></sp>
            <sp><spPr><xfrm><off x="300" y="500"/><ext cx="200" cy="100"/></xfrm>
            <prstGeom prst="diamond"/><solidFill><srgbClr val="F29810"/></solidFill></spPr></sp>
            <sp><nvSpPr><cNvPr hidden="1"/></nvSpPr><txBody><p><r><t>Secret child</t></r></p></txBody></sp>
            </grpSp>"""
        val html = inheritedSlides(diagram = diagram).html
        assertTrue(html.contains("rotate(90.0deg) scale(-1,1)"))
        assertTrue(html.contains("left:25.0%;top:80.0px;width:50.0%;"))
        assertTrue(html.contains("M0 25H50V0L100 50"))
        assertTrue(html.contains("M50 0L100 50L50 100L0 50Z"))
        assertFalse(html.contains("Secret child"))
    }

    @Test fun customArcsSupportDimensionsAndCalculatedGuides() {
        val geometry = """<custGeom><gdLst><gd name="radius" fmla="*/ w 1 2"/></gdLst><pathLst><path>
            <moveTo><pt x="r" y="vc"/></moveTo><arcTo wR="radius" hR="hd2" stAng="0" swAng="cd2"/>
            <lnTo><pt x="hc" y="t"/></lnTo><close/></path></pathLst></custGeom>"""
        val html = inheritedSlides(geometry = geometry).html
        assertTrue(html.contains("M100.0 50.0 A50.0 50.0 0 0 1 "))
        assertTrue(html.contains("L50.0 0.0 Z"))
    }

    @Test fun rectangularAndShapeGradientsFollowTheirBoundariesAndInsets() {
        val fill = """<gradFill><gsLst><gs pos="0"><srgbClr val="000000"/></gs>
            <gs pos="100000"><srgbClr val="FFFFFF"/></gs></gsLst>
            <path path="shape"><fillToRect l="10%" t="25%" r="30%" b="25%"/></path></gradFill>"""
        val html = inheritedSlides(geometry = """<prstGeom prst="diamond"/>""", shapeFill = fill,
            masterBg = "<bg><bgPr>" + fill.replace("shape", "rect") + "</bgPr></bg>").html
        assertTrue(html.contains("id='outline1' d='M0 0H100V100H0Z'"))
        assertTrue(html.contains("id='outline2' d='M50 0L100 50L50 100L0 50Z'"))
        assertTrue(html.contains("translate(10.0 25.0) scale(0.6 0.5)"))
        assertFalse(html.contains("radial-gradient"))
    }

    private fun inheritedSlides(
        masterBg: String = "", layoutBg: String = "", slideBg: String = "",
        slideFlags: String = "",
        layoutFlags: String = "",
        layoutFields: String = "",
        diagram: String = "",
        geometry: String = """<prstGeom prst="rect"/>""",
        shapeFill: String = """<solidFill><srgbClr val="FFAA00"/></solidFill>""",
    ): OfficePreview {
        val relationship = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
        fun shape(label: String, ph: String = "", hidden: String = "", geometry: String = "") =
            """<sp><nvSpPr><cNvPr $hidden/><nvPr>$ph</nvPr></nvSpPr>
                $geometry<txBody><p><r><t>$label</t></r></p></txBody></sp>"""
        val body = """<ph type="body" idx="1"/>"""
        val footer = """<ph type="ftr" idx="4"/>"""
        val position = """<spPr><xfrm><off x="100" y="100"/><ext cx="200" cy="100"/></xfrm>
            $geometry$shapeFill</spPr>"""
        return preview(PreviewKind.Slides,
            "ppt/presentation.xml" to """<presentation><sldSz cx="1000" cy="1000"/></presentation>""",
            "ppt/slides/slide1.xml" to """<sld $slideFlags><cSld>$slideBg<spTree>
                $diagram
                ${shape("Slide body", body)}
                ${shape("Slide footer", footer)}
                <pic><blip embed="logo"/></pic>
                </spTree></cSld></sld>""",
            "ppt/slides/slide2.xml" to """<sld show="0"><cSld><spTree>
                ${shape("Hidden classification")}</spTree></cSld></sld>""",
            "ppt/slides/_rels/slide1.xml.rels" to """<Relationships>
                <Relationship Id="layout" Type="$relationship/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
                <Relationship Id="logo" Target="../media/blocked.png" TargetMode="External"/>
                </Relationships>""",
            "ppt/slideLayouts/slideLayout1.xml" to """<sldLayout $layoutFlags><cSld>$layoutBg<spTree>
                ${shape("Layout legend")}
                ${shape("Layout body prompt", body, geometry = position)}
                ${shape("Layout footer", footer)}
                <pic><blip embed="logo"/></pic>
                ${shape("Hidden classification", hidden = "hidden=\"1\"")}
                </spTree></cSld>$layoutFields</sldLayout>""",
            "ppt/slideLayouts/_rels/slideLayout1.xml.rels" to """<Relationships>
                <Relationship Id="master" Type="$relationship/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
                <Relationship Id="logo" Target="../media/logo.png"/>
                </Relationships>""",
            "ppt/slideMasters/slideMaster1.xml" to """<sldMaster><cSld>$masterBg<spTree>
                ${shape("Master legend")}
                ${shape("", geometry = position)}
                ${shape("Master body prompt", body)}
                ${shape("Master footer", """<ph type="hdr" idx="5"/>""")}
                </spTree></cSld></sldMaster>""",
            "ppt/media/logo.png" to "picture",
            "ppt/media/blocked.png" to "blocked",
        )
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
