import { open } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { Buffer } from 'node:buffer';
import { checkAbort } from './errors.js';

export function imageType(buffer) {
  if (buffer.length >= 12 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (buffer.length >= 4 && buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) return 'jpeg';
  if (buffer.subarray(0, 6).toString('ascii') === 'GIF87a' || buffer.subarray(0, 6).toString('ascii') === 'GIF89a') return 'gif';
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return '';
}
export function createMediaLoader(reader, ctx, config, signal) {
  let systemEmojis = null;
  return async (message, segment, imageCount, remainingBytes) => {
    checkAbort(signal);
    if (!config.privacy.uploadImages || remainingBytes < 128) return null;
    const cap = Math.floor(Math.min(config.privacy.maxImageMB * 1024 * 1024, remainingBytes));
    let path = '';
    // Only paths returned by trusted NT media APIs are opened; message-supplied paths/URLs are never opened.
    const token = String(segment.id || segment.md5 || '');
    if (segment.type === 'marketFace' && /^[a-fA-F0-9]{32}$/.test(token)) {
      // Resolve the QQ-owned sticker resource through the documented SDK.
      try { path = (await reader.call('emoji', 'fetchMarketFaceInfo', token, String(segment.md5 || ''), Number(segment.width) || 0))?.path || ''; } catch { checkAbort(signal); }
    } else if (segment.type === 'face' && /^\d{1,6}$/.test(token)) {
      if (!systemEmojis) {
        try { systemEmojis = await reader.call('emoji', 'fetchSysEmojis'); } catch { checkAbort(signal); systemEmojis = []; }
      }
      const info = systemEmojis.find?.(emoji => String(emoji.emojiId) === token);
      path = info?.pngPath || info?.apngPath || '';
      if (!path) { try { path = await reader.call('emoji', 'downloadBaseEmoji', token); } catch { checkAbort(signal); } }
    } else if (segment.type === 'image' && /^[a-zA-Z0-9_-]{8,200}$/.test(token)) {
      try { path = (await reader.call('file', 'getImageInfo', token))?.path || ''; } catch { checkAbort(signal); }
      if (!path) {
        try { path = (await reader.call('richMedia', 'downloadMediaByToken', token))?.path || ''; } catch { checkAbort(signal); }
      }
    }
    const mediaSegments = message.segments.filter(item => ['image', 'record', 'video', 'file', 'marketFace'].includes(item?.type));
    if (!path && (segment.extra?.elementId || (mediaSegments.length === 1 && imageCount === 1 && segment.type === 'image'))) {
      path = await reader.call('richMedia', 'downloadMessageMedia', message.peer, message.id, String(segment.extra?.elementId || ''), 2, 720);
    }
    checkAbort(signal);
    if (typeof path !== 'string' || !isAbsolute(path) || path.startsWith('\\\\') || path.startsWith('//')) return null;
    let handle, buffer;
    try {
      handle = await open(path, 'r'); const stat = await handle.stat();
      if (!stat.isFile() || stat.size <= 0 || stat.size > cap) return null;
      buffer = Buffer.alloc(cap + 1);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      if (bytesRead > cap) return null;
      buffer = buffer.subarray(0, bytesRead);
    } finally { await handle?.close(); }
    checkAbort(signal);
    if (!imageType(buffer) || !ctx.electron?.nativeImage) return null;
    // Decode and re-encode to strip file metadata. Animated images contribute their first frame.
    const image = ctx.electron.nativeImage.createFromBuffer(buffer);
    if (image.isEmpty()) return null;
    const size = image.getSize();
    if (!size.width || !size.height || size.width * size.height > 40_000_000) return null;
    const resized = Math.max(size.width, size.height) > 1024 ? image.resize(size.width >= size.height ? { width: 1024 } : { height: 1024 }) : image;
    const encoded = resized.toJPEG(82);
    if (encoded.length > cap) return null;
    return { dataUrl: `data:image/jpeg;base64,${encoded.toString('base64')}`, bytes: encoded.length };
  };
}
