/**
 * Browser- and Node-compatible MPEG Layer III Xing/Info VBR TOC builder.
 * Prepends a standard Xing/Info frame with exact frame count, byte count, and 100-entry byte-offset TOC
 * so HTML5 <audio> reports exact sample-accurate duration and seeks without VBR drift after checkpoints.
 */

const BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const BITRATES_V2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
const SAMPLERATES_V1 = [44100, 48000, 32000, 0];
const SAMPLERATES_V2 = [22050, 24000, 16000, 0];
const SAMPLERATES_V25 = [11025, 12000, 8000, 0];

function skipId3v2(buf: Uint8Array): number {
  if (buf.length >= 10 && buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) {
    const flags = buf[5];
    const size =
      ((buf[6] & 0x7f) << 21) |
      ((buf[7] & 0x7f) << 14) |
      ((buf[8] & 0x7f) << 7) |
      (buf[9] & 0x7f);
    const footer = flags & 0x10 ? 10 : 0;
    return Math.min(buf.length, 10 + size + footer);
  }
  return 0;
}

function hasXingOrInfoTag(buf: Uint8Array, offset: number, frameLen: number): boolean {
  const end = Math.min(buf.length - 4, offset + Math.min(frameLen, 64));
  for (let i = offset + 4; i <= end; i++) {
    if (
      (buf[i] === 0x58 && buf[i + 1] === 0x69 && buf[i + 2] === 0x6e && buf[i + 3] === 0x67) ||
      (buf[i] === 0x49 && buf[i + 1] === 0x6e && buf[i + 2] === 0x66 && buf[i + 3] === 0x6f)
    ) {
      return true;
    }
  }
  return false;
}

function writeU32BE(out: Uint8Array, offset: number, val: number) {
  out[offset] = (val >>> 24) & 0xff;
  out[offset + 1] = (val >>> 16) & 0xff;
  out[offset + 2] = (val >>> 8) & 0xff;
  out[offset + 3] = val & 0xff;
}

export interface SeekableMp3Result {
  bytes: Uint8Array;
  durationSeconds: number;
  frameCount: number;
  isVbr: boolean;
  addedHeader: boolean;
}

/**
 * Parses all MPEG Layer III frames and prepends a valid Xing/Info frame with a 100-entry seek TOC
 * if one is not already present. Safe to run in both Node.js and browser environments.
 */
export function ensureSeekableMp3(raw: Uint8Array): SeekableMp3Result {
  let offset = skipId3v2(raw);
  const limit =
    raw.length >= 128 &&
    raw[raw.length - 128] === 0x54 &&
    raw[raw.length - 127] === 0x41 &&
    raw[raw.length - 126] === 0x47
      ? raw.length - 128
      : raw.length;

  const frameOffsets: number[] = [];
  let versionBits = -1;
  let srIdx = -1;
  let sampleRate = 44100;
  let channelMode = 3;
  let firstBitrate = -1;
  let isVbr = false;
  let audioStart = -1;
  let audioEnd = 0;

  while (offset + 4 <= limit) {
    if (raw[offset] !== 0xff || (raw[offset + 1] & 0xe0) !== 0xe0) {
      offset++;
      continue;
    }
    const b1 = raw[offset + 1];
    const b2 = raw[offset + 2];
    const b3 = raw[offset + 3];
    const v = (b1 >> 3) & 0x03;
    const layer = (b1 >> 1) & 0x03;
    const bi = (b2 >> 4) & 0x0f;
    const si = (b2 >> 2) & 0x03;
    const pad = (b2 >> 1) & 0x01;
    const cm = (b3 >> 6) & 0x03;
    if (v === 1 || layer !== 1 || bi === 0 || bi === 15 || si === 3) {
      offset++;
      continue;
    }
    const sr = v === 3 ? SAMPLERATES_V1[si] : v === 2 ? SAMPLERATES_V2[si] : SAMPLERATES_V25[si];
    const br = v === 3 ? BITRATES_V1_L3[bi] : BITRATES_V2_L3[bi];
    const coeff = v === 3 ? 144 : 72;
    const frameLen = Math.floor((coeff * br * 1000) / sr) + pad;
    if (frameLen < 24 || offset + frameLen > limit) {
      if (offset + frameLen > limit && frameOffsets.length > 0) break;
      offset++;
      continue;
    }
    if (frameOffsets.length === 0 && hasXingOrInfoTag(raw, offset, frameLen)) {
      // Already has a Xing/Info header
      return { bytes: raw, durationSeconds: 0, frameCount: 0, isVbr: false, addedHeader: false };
    }
    if (frameOffsets.length === 0) {
      versionBits = v;
      srIdx = si;
      sampleRate = sr;
      channelMode = cm;
      firstBitrate = br;
      audioStart = offset;
    } else if (br !== firstBitrate) {
      isVbr = true;
    }
    frameOffsets.push(offset - audioStart);
    audioEnd = offset + frameLen;
    offset += frameLen;
  }

  const frameCount = frameOffsets.length;
  if (frameCount === 0 || audioStart < 0 || versionBits < 0) {
    return { bytes: raw, durationSeconds: 0, frameCount: 0, isVbr: false, addedHeader: false };
  }

  const isV1 = versionBits === 3;
  const samplesPerFrame = isV1 ? 1152 : 576;
  const durationSeconds = (frameCount * samplesPerFrame) / sampleRate;
  const sideInfoLen = isV1 ? (channelMode === 3 ? 17 : 32) : channelMode === 3 ? 9 : 17;
  const neededBytes = 4 + sideInfoLen + 4 + 4 + 4 + 4 + 100; // header + sideInfo + tag + flags + frames + bytes + 100-entry TOC

  // Pick matching bitrate for CBR streams (so every frame has identical bitrate) or smallest valid bitrate >= neededBytes for VBR
  const brTable = isV1 ? BITRATES_V1_L3 : BITRATES_V2_L3;
  const coeff = isV1 ? 144 : 72;
  let chosenBi = isV1 ? 9 : 8; // 128k V1 or 64k V2 fallback
  let xingFrameLen = Math.floor((coeff * brTable[chosenBi] * 1000) / sampleRate);
  const firstBi = brTable.indexOf(firstBitrate);
  if (!isVbr && firstBi > 0) {
    const fl = Math.floor((coeff * brTable[firstBi] * 1000) / sampleRate);
    if (fl >= neededBytes) {
      chosenBi = firstBi;
      xingFrameLen = fl;
    }
  } else {
    for (let i = 1; i <= 14; i++) {
      const fl = Math.floor((coeff * brTable[i] * 1000) / sampleRate);
      if (fl >= neededBytes) {
        chosenBi = i;
        xingFrameLen = fl;
        break;
      }
    }
  }

  const payloadLen = audioEnd - audioStart;
  const totalBytes = xingFrameLen + payloadLen;
  const out = new Uint8Array(totalBytes);

  // MPEG Layer III frame header (no CRC, padding=0)
  out[0] = 0xff;
  out[1] = 0xe0 | ((versionBits & 0x03) << 3) | (0x01 << 1) | 0x01;
  out[2] = ((chosenBi & 0x0f) << 4) | ((srIdx & 0x03) << 2);
  out[3] = (channelMode & 0x03) << 6;

  // Xing (VBR) or Info (CBR) tag right after side info
  let p = 4 + sideInfoLen;
  if (isVbr) {
    out[p] = 0x58; out[p + 1] = 0x69; out[p + 2] = 0x6e; out[p + 3] = 0x67; // 'Xing'
  } else {
    out[p] = 0x49; out[p + 1] = 0x6e; out[p + 2] = 0x66; out[p + 3] = 0x6f; // 'Info'
  }
  p += 4;
  writeU32BE(out, p, 0x00000007); // FRAMES | BYTES | TOC
  p += 4;
  writeU32BE(out, p, frameCount);
  p += 4;
  writeU32BE(out, p, totalBytes);
  p += 4;

  // Exact 100-entry seek TOC mapping percentage 0..99% -> byte position 0..255
  for (let i = 0; i < 100; i++) {
    const fIdx = Math.min(frameCount - 1, Math.floor((i * frameCount) / 100));
    const bytePos = xingFrameLen + frameOffsets[fIdx];
    out[p + i] = Math.min(255, Math.max(0, Math.round((bytePos / totalBytes) * 256)));
  }

  out.set(raw.subarray(audioStart, audioEnd), xingFrameLen);
  return { bytes: out, durationSeconds, frameCount, isVbr, addedHeader: true };
}
