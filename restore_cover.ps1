Add-Type -AssemblyName System.IO.Compression.FileSystem
$src=[IO.File]::Open('C:\Users\Admin\Desktop\klok.docx','Open','Read','ReadWrite')
$original=[IO.Compression.ZipArchive]::new($src)
$reader=[IO.StreamReader]::new($original.GetEntry('word/document.xml').Open())
$old=[xml]$reader.ReadToEnd(); $reader.Dispose()
$target='D:\klcn\klok_chu_den_co_khung_bia.docx'
Copy-Item -LiteralPath 'D:\klcn\klok_chu_den.docx' -Destination $target
$zip=[IO.Compression.ZipFile]::Open($target,'Update')
try {
 $entry=$zip.GetEntry('word/document.xml')
 $reader=[IO.StreamReader]::new($entry.Open())
 $doc=[Xml.XmlDocument]::new(); $doc.PreserveWhitespace=$true; $doc.LoadXml($reader.ReadToEnd()); $reader.Dispose()
 foreach($a in $old.DocumentElement.Attributes) {
  if($a.Prefix -eq 'xmlns' -and !$doc.DocumentElement.HasAttribute($a.Name)) {
   [void]$doc.DocumentElement.Attributes.Append($doc.ImportNode($a,$true))
  }
 }
 $entry.Delete(); $entry=$zip.CreateEntry('word/document.xml'); $stream=$entry.Open(); $doc.Save($stream); $stream.Dispose()
} finally { $zip.Dispose(); $original.Dispose(); $src.Dispose() }
Write-Output $target
