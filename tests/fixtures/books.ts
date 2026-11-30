import { zipSync, strToU8 } from 'fflate';

export function epubEntries() {
  const chapter = (title: string, prefix: string) => `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>不应进入正文</title><script>window.epubExecuted=true</script></head><body><h1>${title}</h1>${Array.from({ length: 1500 }, (_, i) => `<p>${prefix}第${String(i).padStart(5, '0')}段：山间的风吹过树梢，她打开书，读到一段写给未来的信。故事可以慢慢读。</p>`).join('')}<p hidden="hidden">隐藏文字</p></body></html>`;
  return {
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'OEBPS/book.opf': strToU8('<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>山间来信</dc:title></metadata><manifest><item id="two" href="two.xhtml" media-type="application/xhtml+xml"/><item id="one" href="one.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="one"/><itemref idref="two"/></spine></package>'),
    'OEBPS/two.xhtml': strToU8(chapter('第二章 晚风', '乙')),
    'OEBPS/one.xhtml': strToU8(chapter('第一章 初见', '甲'))
  };
}
export function makeEpub() { return Buffer.from(zipSync(epubEntries())); }

export function makePdf() {
  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 5 0 R 7 0 R] /Count 3 >>'
  ];
  const stream = (content: string, attributes = '') => `<< /Length ${Buffer.byteLength(content)} ${attributes} >>\nstream\n${content}\nendstream`;
  for (let i = 0; i < 3; i++) {
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 600] /Resources << /Font << /F1 9 0 R /F2 11 0 R >> /XObject << /Im1 10 0 R >> >> /Contents ${4 + i * 2} 0 R >>`);
    objects.push(stream(`q 0.25 0.4 0.32 rg 40 300 320 180 re f Q\nBT /F1 24 Tf 45 540 Td (Reading page ${i + 1}) Tj ET\nBT /F1 14 Tf 45 500 Td (A book, a quiet afternoon.) Tj ET\nBT /F2 18 Tf 45 460 Td <4F60597D> Tj ET\nq 120 0 0 120 50 100 cm /Im1 Do Q`));
  }
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  objects.push(stream('FF000000FF000000FFFFFFFF>', '/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode'));
  objects.push('<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [12 0 R] >>');
  objects.push('<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /DW 1000 /FontDescriptor << /Type /FontDescriptor /FontName /STSong-Light /Flags 4 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >> >>');
  let output = '%PDF-1.7\n'; const offsets = [0];
  for (let i = 0; i < objects.length; i++) { offsets.push(Buffer.byteLength(output)); output += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`; }
  const xref = Buffer.byteLength(output);
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(output);
}
