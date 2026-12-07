"use strict";

const textDecoder = new TextDecoder();
const latin1Decoder = new TextDecoder('windows-1252');

function readText(bytes, start = 0, end = bytes.length) {
  return textDecoder.decode(bytes.subarray(start, end)).replace(/\0+$/, '').trim();
}

function readLatin1(bytes, start = 0, end = bytes.length) {
  return latin1Decoder.decode(bytes.subarray(start, end));
}

function readUint32BE(bytes, offset) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset);
}

function readUint32LE(bytes, offset) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, true);
}

function readSyncSafe(bytes, offset) {
  return (bytes[offset] & 0x7f) * 0x200000 +
    (bytes[offset + 1] & 0x7f) * 0x4000 +
    (bytes[offset + 2] & 0x7f) * 0x80 +
    (bytes[offset + 3] & 0x7f);
}

function decodeId3Text(bytes) {
  if (!bytes.length) return '';
  const encoding = bytes[0];
  const data = bytes.subarray(1);
  if (encoding === 1) return new TextDecoder('utf-16').decode(data).replace(/\0+$/, '').trim();
  if (encoding === 2) return new TextDecoder('utf-16be').decode(data).replace(/\0+$/, '').trim();
  if (encoding === 0) return latin1Decoder.decode(data).replace(/\0+$/, '').trim();
  return textDecoder.decode(data).replace(/\0+$/, '').trim();
}

function decodePicture(bytes, mime) {
  if (!bytes.length) return null;
  return { bytes: bytes.slice(), mime: mime || 'image/jpeg' };
}

function parseId3(bytes, metadata) {
  if (bytes.length < 10 || readLatin1(bytes, 0, 3) !== 'ID3') return;
  const version = bytes[3];
  if (version < 2 || version > 4) return;
  const tagEnd = Math.min(bytes.length, 10 + readSyncSafe(bytes, 6));
  let offset = 10;

  if (version !== 2 && bytes[5] & 0x40) {
    if (offset + 4 > tagEnd) return;
    const extendedSize = version === 4 ? readSyncSafe(bytes, offset) : readUint32BE(bytes, offset);
    offset += version === 4 ? extendedSize : extendedSize + 4;
  }

  const headerSize = version === 2 ? 6 : 10;
  while (offset + headerSize <= tagEnd) {
    const id = readLatin1(bytes, offset, offset + (version === 2 ? 3 : 4));
    if (!/^[A-Z0-9]{3,4}$/.test(id)) break;
    const frameSize = version === 2
      ? (bytes[offset + 3] << 16) | (bytes[offset + 4] << 8) | bytes[offset + 5]
      : version === 4
        ? readSyncSafe(bytes, offset + 4)
        : readUint32BE(bytes, offset + 4);
    const bodyStart = offset + headerSize;
    const bodyEnd = bodyStart + frameSize;
    if (frameSize <= 0 || bodyEnd > tagEnd) break;
    const body = bytes.subarray(bodyStart, bodyEnd);

    if (id[0] === 'T' && id !== 'TXXX') {
      const value = decodeId3Text(body);
      if (id === 'TIT2' || id === 'TT2') metadata.title = value || metadata.title;
      if (id === 'TPE1' || id === 'TP1') metadata.artist = value || metadata.artist;
      if (id === 'TALB' || id === 'TAL') metadata.album = value || metadata.album;
    } else if ((id === 'APIC' || id === 'PIC') && body.length > 5) {
      const encoding = body[0];
      let mime;
      let imageStart;
      if (id === 'PIC') {
        const format = readLatin1(body, 1, 4);
        mime = format === 'PNG' ? 'image/png' : format === 'JPG' ? 'image/jpeg' : '';
        imageStart = 5;
      } else {
        let mimeEnd = 1;
        while (mimeEnd < body.length && body[mimeEnd] !== 0) mimeEnd++;
        mime = readLatin1(body, 1, mimeEnd);
        imageStart = mimeEnd + 2;
      }
      const terminatorWidth = encoding === 1 || encoding === 2 ? 2 : 1;
      while (imageStart + terminatorWidth <= body.length) {
        const isTerminator = body[imageStart] === 0 &&
          (terminatorWidth === 1 || body[imageStart + 1] === 0);
        imageStart += terminatorWidth;
        if (isTerminator) break;
      }
      metadata.picture = decodePicture(body.subarray(imageStart), mime);
    }

    offset = bodyEnd;
  }
}

function applyComments(bytes, metadata) {
  let offset = 0;
  let coverArt = '';
  let coverMime = '';
  if (bytes.length < 8) return;
  const vendorLength = readUint32LE(bytes, offset);
  offset += 4 + vendorLength;
  if (offset + 4 > bytes.length) return;
  const count = Math.min(readUint32LE(bytes, offset), 10000);
  offset += 4;

  for (let index = 0; index < count && offset + 4 <= bytes.length; index++) {
    const length = readUint32LE(bytes, offset);
    offset += 4;
    if (length > bytes.length - offset) break;
    const comment = readText(bytes, offset, offset + length);
    offset += length;
    const splitAt = comment.indexOf('=');
    if (splitAt < 1) continue;
    const key = comment.slice(0, splitAt).toUpperCase();
    const value = comment.slice(splitAt + 1).trim();
    if (key === 'TITLE') metadata.title = value || metadata.title;
    if (key === 'ARTIST' || key === 'ALBUMARTIST') metadata.artist = value || metadata.artist;
    if (key === 'ALBUM') metadata.album = value || metadata.album;
    if (key === 'METADATA_BLOCK_PICTURE') {
      const picture = parseBase64Picture(value, true);
      if (picture) metadata.picture = picture;
    } else if (key === 'COVERART') {
      coverArt = value;
    } else if (key === 'COVERARTMIME') {
      coverMime = value;
    }
  }
  if (!metadata.picture && coverArt) {
    const picture = parseBase64Picture(coverArt, false, coverMime);
    if (picture) metadata.picture = picture;
  }
}

function parseBase64Picture(value, isFlacBlock, imageMime = '') {
  try {
    const binary = atob(value);
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    if (isFlacBlock && bytes.length >= 32) {
      let offset = 0;
      const mimeLength = readUint32BE(bytes, offset);
      offset += 4;
      if (mimeLength > bytes.length - offset) return null;
      const mime = readText(bytes, offset, offset + mimeLength);
      offset += mimeLength + 4;
      if (offset + 20 > bytes.length) return null;
      const descriptionLength = readUint32BE(bytes, offset);
      offset += 4 + descriptionLength + 16;
      if (offset + 4 > bytes.length) return null;
      const imageLength = readUint32BE(bytes, offset);
      offset += 4;
      if (imageLength <= bytes.length - offset) {
        return decodePicture(bytes.subarray(offset, offset + imageLength), mime);
      }
    }
    const detectedMime = bytes[0] === 0x89 && bytes[1] === 0x50
      ? 'image/png'
      : bytes[0] === 0x47 && bytes[1] === 0x49
        ? 'image/gif'
        : 'image/jpeg';
    return decodePicture(bytes, imageMime || detectedMime);
  } catch {
    return null;
  }
}

function parseFlac(bytes, metadata) {
  if (readLatin1(bytes, 0, 4) !== 'fLaC') return;
  let offset = 4;
  let isLast = false;
  while (!isLast && offset + 4 <= bytes.length) {
    const header = bytes[offset];
    isLast = Boolean(header & 0x80);
    const type = header & 0x7f;
    const length = (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3];
    const start = offset + 4;
    const end = start + length;
    if (end > bytes.length) break;
    const block = bytes.subarray(start, end);

    if (type === 4) {
      applyComments(block, metadata);
    } else if (type === 6 && length >= 32) {
      const mimeLength = readUint32BE(block, 4);
      let pictureOffset = 8 + mimeLength;
      if (pictureOffset + 4 <= block.length) {
        const descriptionLength = readUint32BE(block, pictureOffset);
        pictureOffset += 4 + descriptionLength + 16;
        if (pictureOffset + 4 <= block.length) {
          const imageLength = readUint32BE(block, pictureOffset);
          pictureOffset += 4;
          if (imageLength <= block.length - pictureOffset) {
            metadata.picture = decodePicture(
              block.subarray(pictureOffset, pictureOffset + imageLength),
              readText(block, 8, 8 + mimeLength)
            );
          }
        }
      }
    }
    offset = end;
  }
}

function parseOgg(bytes, metadata) {
  let offset = 0;
  let packetParts = [];
  let packetLength = 0;

  while (offset + 27 <= bytes.length) {
    if (readLatin1(bytes, offset, offset + 4) !== 'OggS') {
      offset++;
      continue;
    }
    const segmentCount = bytes[offset + 26];
    const tableStart = offset + 27;
    const bodyStart = tableStart + segmentCount;
    if (bodyStart > bytes.length) break;
    let bodyOffset = bodyStart;

    for (let segment = 0; segment < segmentCount; segment++) {
      const segmentLength = bytes[tableStart + segment];
      if (bodyOffset + segmentLength > bytes.length) return;
      packetParts.push(bytes.subarray(bodyOffset, bodyOffset + segmentLength));
      packetLength += segmentLength;
      bodyOffset += segmentLength;
      if (segmentLength < 255) {
        if (packetLength <= 16 * 1024 * 1024) {
          const packet = new Uint8Array(packetLength);
          let packetOffset = 0;
          for (const part of packetParts) {
            packet.set(part, packetOffset);
            packetOffset += part.length;
          }
          const signature = readLatin1(packet, 0, Math.min(packet.length, 8));
          if (signature.startsWith('\x03vorbis')) {
            applyComments(packet.subarray(7), metadata);
          } else if (signature.startsWith('OpusTags')) {
            applyComments(packet.subarray(8), metadata);
          }
        }
        packetParts = [];
        packetLength = 0;
      }
    }
    offset = bodyOffset;
  }
}

function parseWav(bytes, metadata) {
  if (readLatin1(bytes, 0, 4) !== 'RIFF' || readLatin1(bytes, 8, 12) !== 'WAVE') return;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const id = readLatin1(bytes, offset, offset + 4);
    const length = readUint32LE(bytes, offset + 4);
    const start = offset + 8;
    const end = Math.min(bytes.length, start + length);
    if (id === 'LIST' && readLatin1(bytes, start, start + 4) === 'INFO') {
      let infoOffset = start + 4;
      while (infoOffset + 8 <= end) {
        const tag = readLatin1(bytes, infoOffset, infoOffset + 4);
        const tagLength = readUint32LE(bytes, infoOffset + 4);
        const value = readLatin1(bytes, infoOffset + 8, Math.min(end, infoOffset + 8 + tagLength))
          .replace(/\0+$/, '').trim();
        if (tag === 'INAM') metadata.title = value || metadata.title;
        if (tag === 'IART') metadata.artist = value || metadata.artist;
        if (tag === 'IPRD') metadata.album = value || metadata.album;
        infoOffset += 8 + tagLength + (tagLength & 1);
      }
    }
    if (end >= bytes.length) break;
    offset = start + length + (length & 1);
  }
}

export async function readAudioMetadata(file) {
  const bytes = new Uint8Array(await file.slice(0, 32 * 1024 * 1024).arrayBuffer());
  const metadata = { title: '', artist: '', album: '', picture: null };
  const extension = file.name.split('.').pop().toLowerCase();

  if (extension === 'mp3') parseId3(bytes, metadata);
  else if (extension === 'flac') parseFlac(bytes, metadata);
  else if (extension === 'ogg') parseOgg(bytes, metadata);
  else if (extension === 'wav') parseWav(bytes, metadata);

  return metadata;
}
