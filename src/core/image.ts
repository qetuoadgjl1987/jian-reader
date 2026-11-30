export function imageData(bytes: Buffer): string {
  if (bytes.length > 16 * 1024 ** 2) throw new Error('图片超过 16 MiB 限额。');
  const mime = bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'image/png' : bytes[0] === 255 && bytes[1] === 216 ? 'image/jpeg' : /^GIF8[79]a/.test(bytes.toString('ascii', 0, 6)) ? 'image/gif' : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp' : undefined;
  if (!mime) throw new Error('仅支持 PNG、JPEG、GIF、WebP 位图。');
  return `data:${mime};base64,${bytes.toString('base64')}`;
}
