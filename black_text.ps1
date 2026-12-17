Add-Type -AssemblyName System.IO.Compression
$source = 'D:\klcn\klok_bo_sung.docx'
$target = 'D:\klcn\klok_chu_den.docx'
Copy-Item -LiteralPath $source -Destination $target
$zip = [System.IO.Compression.ZipFile]::Open($target, 'Update')
try {
 foreach ($entry in @($zip.Entries)) {
  if ($entry.FullName -notmatch '^word/.*\.xml$') { continue }
  $reader = [System.IO.StreamReader]::new($entry.Open())
  $raw = $reader.ReadToEnd(); $reader.Dispose()
  $xml = [System.Xml.XmlDocument]::new(); $xml.PreserveWhitespace = $true; $xml.LoadXml($raw)
  $ns = [System.Xml.XmlNamespaceManager]::new($xml.NameTable)
  $w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  $ns.AddNamespace('w', $w)
  foreach ($r in @($xml.SelectNodes('//w:r', $ns))) {
   $pr = $r.SelectSingleNode('w:rPr', $ns)
   if (!$pr) { $pr = $xml.CreateElement('w','rPr',$w); [void]$r.PrependChild($pr) }
   $color = $pr.SelectSingleNode('w:color',$ns)
   if (!$color) { $color = $xml.CreateElement('w','color',$w); [void]$pr.AppendChild($color) }
   $color.RemoveAll(); $color.SetAttribute('val',$w,'000000')
  }
  foreach ($color in @($xml.SelectNodes('//w:color',$ns))) {
   $color.RemoveAll(); $color.SetAttribute('val',$w,'000000')
  }
  $name = $entry.FullName; $entry.Delete()
  $new = $zip.CreateEntry($name)
  $stream = $new.Open(); $xml.Save($stream); $stream.Dispose()
 }
} finally { $zip.Dispose() }
Write-Output $target
