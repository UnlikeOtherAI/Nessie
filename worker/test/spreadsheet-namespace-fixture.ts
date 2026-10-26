/** Complete minimal XLSX package; only SpreadsheetML and relationship type namespaces vary. */
export const namespaceSpreadsheetParts = (strict: boolean): Array<[string, string]> => {
  const main = strict ? 'http://purl.oclc.org/ooxml/spreadsheetml/main'
    : 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const relation = strict ? 'http://purl.oclc.org/ooxml/officeDocument/relationships'
    : 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const packageNs = 'http://schemas.openxmlformats.org/package/2006/relationships'
  const types = 'application/vnd.openxmlformats-officedocument.spreadsheetml.'
  return [
    ['[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="${types}sheet.main+xml"/>
      <Override PartName="/xl/worksheets/sheet1.xml" ContentType="${types}worksheet+xml"/>
      <Override PartName="/xl/sharedStrings.xml" ContentType="${types}sharedStrings+xml"/>
      <Override PartName="/xl/styles.xml" ContentType="${types}styles+xml"/></Types>`],
    ['_rels/.rels', `<Relationships xmlns="${packageNs}"><Relationship Id="workbook"
      Type="${relation}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<s:workbook xmlns:s="${main}" xmlns:r="${relation}">
      <s:workbookPr date1904="1"/><s:sheets><s:sheet name="Namespace values" sheetId="1" r:id="sheet"/>
      </s:sheets></s:workbook>`],
    ['xl/_rels/workbook.xml.rels', `<Relationships xmlns="${packageNs}">
      <Relationship Id="sheet" Type="${relation}/worksheet" Target="worksheets/sheet1.xml"/>
      <Relationship Id="strings" Type="${relation}/sharedStrings" Target="sharedStrings.xml"/>
      <Relationship Id="styles" Type="${relation}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/worksheets/sheet1.xml', `<s:worksheet xmlns:s="${main}"><s:dimension ref="A1:E1"/>
      <s:sheetData><s:row r="1"><s:c r="A1" t="s"><s:v>0</s:v></s:c>
      <s:c r="B1" t="inlineStr"><s:is><s:r><s:t>Žluťoučký </s:t></s:r>
      <s:r><s:t>&amp; &lt;text&gt;</s:t></s:r></s:is></s:c>
      <s:c r="C1" s="1"><s:v>123</s:v></s:c><s:c r="D1" s="2"><s:v>1</s:v></s:c>
      <s:c r="E1" s="3"><s:v>1234.5</s:v></s:c></s:row></s:sheetData></s:worksheet>`],
    ['xl/sharedStrings.xml', `<s:sst xmlns:s="${main}" count="1" uniqueCount="1"><s:si>
      <s:r><s:t>rich,</s:t></s:r><s:r><s:t>😀</s:t></s:r></s:si></s:sst>`],
    ['xl/styles.xml', `<s:styleSheet xmlns:s="${main}"><s:numFmts count="3">
      <s:numFmt numFmtId="164" formatCode="000000"/><s:numFmt numFmtId="165" formatCode="yyyy-mm-dd"/>
      <s:numFmt numFmtId="166" formatCode="#,##0.00"/></s:numFmts>
      <s:fonts count="1"><s:font><s:sz val="11"/><s:name val="Calibri"/></s:font></s:fonts>
      <s:fills count="2"><s:fill><s:patternFill patternType="none"/></s:fill>
      <s:fill><s:patternFill patternType="gray125"/></s:fill></s:fills>
      <s:borders count="1"><s:border><s:left/><s:right/><s:top/><s:bottom/><s:diagonal/></s:border></s:borders>
      <s:cellStyleXfs count="1"><s:xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></s:cellStyleXfs>
      <s:cellXfs count="4"><s:xf numFmtId="0"/><s:xf numFmtId="164"/><s:xf numFmtId="165"/>
      <s:xf numFmtId="166"/></s:cellXfs></s:styleSheet>`],
  ]
}
