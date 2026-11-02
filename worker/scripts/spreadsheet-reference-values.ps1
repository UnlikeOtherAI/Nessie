param([Parameter(Mandatory=$true)][string]$Source, [string]$Rows='1,2,36790,73580')
$ErrorActionPreference='Stop'
Add-Type -ReferencedAssemblies System.IO.Compression,System.IO.Compression.FileSystem,System.Xml,System.Core -TypeDefinition @'
using System;
using System.IO.Compression;
using System.Collections.Generic;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml;
public class SpreadsheetReference {
  public int rows;
  public Dictionary<string,string> hashes = new Dictionary<string,string>();
  public static SpreadsheetReference Read(string path, string selected) {
    var result = new SpreadsheetReference();
    var requested = new HashSet<int>();
    foreach (var value in selected.Split(',')) requested.Add(Int32.Parse(value));
    var settings = new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null };
    using (var archive = ZipFile.OpenRead(path)) {
      if (archive.GetEntry("xl/sharedStrings.xml") != null) throw new Exception("Reference requires inline-string source.");
      using (var bytes = archive.GetEntry("xl/worksheets/sheet1.xml").Open())
      using (var reader = XmlReader.Create(bytes, settings)) {
        while (reader.Read()) {
          if (reader.NodeType != XmlNodeType.Element || reader.LocalName != "row") continue;
          int number = Int32.Parse(reader.GetAttribute("r"));
          result.rows = Math.Max(result.rows, number);
          if (!requested.Contains(number)) continue;
          var values = new string[] { "", "", "" };
          using (var row = reader.ReadSubtree()) {
            while (row.Read()) {
              if (row.NodeType != XmlNodeType.Element || row.LocalName != "c") continue;
              var reference = row.GetAttribute("r");
              if (reference == null || reference[0] < 'A' || reference[0] > 'C' || !Char.IsDigit(reference[1])) continue;
              var value = new StringBuilder();
              using (var cell = row.ReadSubtree()) {
                while (cell.Read()) {
                  if (cell.NodeType == XmlNodeType.Element && (cell.LocalName == "t" || cell.LocalName == "v")) {
                    value.Append(cell.ReadElementContentAsString());
                  }
                }
              }
              values[reference[0]-'A'] = Regex.Replace(value.ToString(), "_x([0-9a-fA-F]{4})_",
                m => ((char)Convert.ToInt32(m.Groups[1].Value,16)).ToString());
            }
          }
          var framed = new StringBuilder();
          foreach (var value in values) framed.Append(Encoding.UTF8.GetByteCount(value)).Append(":").Append(value);
          using (var sha = SHA256.Create()) result.hashes[number.ToString()] = BitConverter.ToString(
            sha.ComputeHash(Encoding.UTF8.GetBytes(framed.ToString()))).Replace("-", "").ToLowerInvariant();
        }
      }
    }
    return result;
  }
}
'@
$result=[SpreadsheetReference]::Read($Source,$Rows)
@{rows=$result.rows; hashes=$result.hashes} | ConvertTo-Json -Depth 4 -Compress
