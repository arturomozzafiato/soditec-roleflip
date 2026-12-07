/**
 * Pure-TypeScript MPEG Audio (MP3) frame inspector, stripper, and silent-frame builder.
 * Runs 100% in serverless Node.js (Firebase App Hosting / Cloud Run / Cloudflare) with ZERO FFmpeg!
 */

const BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const BITRATES_V2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
const SAMPLERATES_V1 = [44100, 48000, 32000, 0];
const SAMPLERATES_V2 = [22050, 24000, 16000, 0];
const SAMPLERATES_V25 = [11025, 12000, 8000, 0];

export interface Mp3StreamInfo {
  framesBytes: Buffer;
  durationSeconds: number;
  frameCount: number;
  sampleRate: number;
  versionBits: number;
  channelMode: number;
  bitrateKbps: number;
}

function skipId3v2(buf: Buffer): number {
  if (
    buf.length >= 10 &&
    buf[0] === 0x49 && // 'I'
    buf[1] === 0x44 && // 'D'
    buf[2] === 0x33 // '3'
  ) {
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

function trimId3v1End(buf: Buffer): number {
  if (
    buf.length >= 128 &&
    buf[buf.length - 128] === 0x54 && // 'T'
    buf[buf.length - 127] === 0x41 && // 'A'
    buf[buf.length - 126] === 0x47 // 'G'
  ) {
    return buf.length - 128;
  }
  return buf.length;
}

function isXingOrInfoFrame(buf: Buffer, offset: number, frameLen: number): boolean {
  const end = Math.min(buf.length - 4, offset + Math.min(frameLen, 64));
  for (let i = offset + 4; i <= end; i++) {
    if (
      (buf[i] === 0x58 && buf[i + 1] === 0x69 && buf[i + 2] === 0x6e && buf[i + 3] === 0x67) || // Xing
      (buf[i] === 0x49 && buf[i + 1] === 0x6e && buf[i + 2] === 0x66 && buf[i + 3] === 0x6f) // Info
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Extracts clean MPEG Layer III audio frames (stripping ID3v2, ID3v1, and Xing/Info metadata frames)
 * and calculates exact sample-accurate duration in seconds.
 */
export function inspectAndCleanMp3(buf: Buffer): Mp3StreamInfo {
  let offset = skipId3v2(buf);
  const limit = trimId3v1End(buf);

  const cleanChunks: Buffer[] = [];
  let totalSeconds = 0;
  let frameCount = 0;
  let detectedSampleRate = 24000;
  let detectedVersionBits = 2; // MPEG 2
  let detectedChannelMode = 3; // Mono
  let detectedBitrateKbps = 64;

  while (offset + 4 <= limit) {
    if (buf[offset] !== 0xff || (buf[offset + 1] & 0xe0) !== 0xe0) {
      offset++;
      continue;
    }

    const b1 = buf[offset + 1];
    const b2 = buf[offset + 2];
    const b3 = buf[offset + 3];

    const versionBits = (b1 >> 3) & 0x03; // 3=V1, 2=V2, 0=V2.5
    const layerBits = (b1 >> 1) & 0x03; // 1=Layer III
    const bitrateIdx = (b2 >> 4) & 0x0f;
    const srIdx = (b2 >> 2) & 0x03;
    const padding = (b2 >> 1) & 0x01;
    const channelMode = (b3 >> 6) & 0x03;

    if (versionBits === 1 || layerBits !== 1 || bitrateIdx === 0 || bitrateIdx === 15 || srIdx === 3) {
      offset++;
      continue;
    }

    const sampleRate =
      versionBits === 3
        ? SAMPLERATES_V1[srIdx]
        : versionBits === 2
          ? SAMPLERATES_V2[srIdx]
          : SAMPLERATES_V25[srIdx];
    const bitrateKbps =
      versionBits === 3 ? BITRATES_V1_L3[bitrateIdx] : BITRATES_V2_L3[bitrateIdx];

    if (!sampleRate || !bitrateKbps) {
      offset++;
      continue;
    }

    const samplesPerFrame = versionBits === 3 ? 1152 : 576;
    const coeff = versionBits === 3 ? 144 : 72;
    const frameLen = Math.floor((coeff * bitrateKbps * 1000) / sampleRate) + padding;

    if (frameLen < 24 || offset + frameLen > limit) {
      // Last partial frame or false sync
      if (offset + frameLen > limit && frameCount > 0) break;
      offset++;
      continue;
    }

    if (frameCount === 0 && isXingOrInfoFrame(buf, offset, frameLen)) {
      offset += frameLen;
      continue;
    }

    if (frameCount === 0) {
      detectedSampleRate = sampleRate;
      detectedVersionBits = versionBits;
      detectedChannelMode = channelMode;
      detectedBitrateKbps = bitrateKbps;
    }

    cleanChunks.push(buf.subarray(offset, offset + frameLen));
    totalSeconds += samplesPerFrame / sampleRate;
    frameCount++;
    offset += frameLen;
  }

  return {
    framesBytes: Buffer.concat(cleanChunks),
    durationSeconds: totalSeconds,
    frameCount,
    sampleRate: detectedSampleRate,
    versionBits: detectedVersionBits,
    channelMode: detectedChannelMode,
    bitrateKbps: detectedBitrateKbps,
  };
}

/**
 * Generates valid silent MPEG Layer III frames matching the target stream's MPEG version, sample rate,
 * channel mode, and bitrate so concatenated sentences never trigger browser mid-stream decode stalls.
 */
export function buildSilentMp3Frames(
  seconds: number,
  sampleRate = 24000,
  versionBits = 2,
  channelMode = 3,
  preferredBitrateKbps?: number,
): { bytes: Buffer; durationSeconds: number } {
  const isV1 = versionBits === 3;
  const srTable = isV1 ? SAMPLERATES_V1 : versionBits === 2 ? SAMPLERATES_V2 : SAMPLERATES_V25;
  let srIdx = srTable.indexOf(sampleRate);
  if (srIdx < 0) {
    srIdx = 0;
    sampleRate = srTable[0];
  }
  const brTable = isV1 ? BITRATES_V1_L3 : BITRATES_V2_L3;
  const matchedBrIdx = preferredBitrateKbps ? brTable.indexOf(preferredBitrateKbps) : -1;
  // Pick matching bitrate index if valid, else clean 64 kbps (idx 5 on V1, idx 8 on V2/V2.5)
  const bitrateIdx = matchedBrIdx > 0 ? matchedBrIdx : isV1 ? 5 : 8;
  const bitrateKbps = brTable[bitrateIdx];
  const samplesPerFrame = isV1 ? 1152 : 576;
  const coeff = isV1 ? 144 : 72;
  const frameLen = Math.floor((coeff * bitrateKbps * 1000) / sampleRate);
  const frameDuration = samplesPerFrame / sampleRate;
  const count = Math.max(1, Math.round(seconds / frameDuration));

  const frame = Buffer.alloc(frameLen, 0);
  frame[0] = 0xff;
  frame[1] = 0xe0 | ((versionBits & 0x03) << 3) | (0x01 << 1) | 0x01; // Layer III, no CRC
  frame[2] = ((bitrateIdx & 0x0f) << 4) | ((srIdx & 0x03) << 2);
  frame[3] = ((channelMode & 0x03) << 6);
  // Set main_data_begin = 0 and all side-info bits = 0 -> pure digital silence in MPEG Layer III!

  const frames = Array.from({ length: count }, () => frame);
  return {
    bytes: Buffer.concat(frames),
    durationSeconds: count * frameDuration,
  };
}

/**
 * Verifies that every MPEG Layer III frame in a stitched stream has the exact same MPEG version and sample rate
 * so Chrome / Safari `HTMLAudioElement` never aborts mid-playback with `PIPELINE_ERROR_DECODE`.
 */
export function hasUniformMp3Format(buf: Buffer): boolean {
  let offset = skipId3v2(buf);
  const limit = trimId3v1End(buf);
  let refVer = -1;
  let refSr = -1;
  let count = 0;

  while (offset + 4 <= limit) {
    if (buf[offset] !== 0xff || (buf[offset + 1] & 0xe0) !== 0xe0) {
      offset++;
      continue;
    }
    const b1 = buf[offset + 1];
    const b2 = buf[offset + 2];
    const versionBits = (b1 >> 3) & 0x03;
    const layerBits = (b1 >> 1) & 0x03;
    const bitrateIdx = (b2 >> 4) & 0x0f;
    const srIdx = (b2 >> 2) & 0x03;
    const padding = (b2 >> 1) & 0x01;
    if (versionBits === 1 || layerBits !== 1 || bitrateIdx === 0 || bitrateIdx === 15 || srIdx === 3) {
      offset++;
      continue;
    }
    const sr =
      versionBits === 3
        ? SAMPLERATES_V1[srIdx]
        : versionBits === 2
          ? SAMPLERATES_V2[srIdx]
          : SAMPLERATES_V25[srIdx];
    const br = versionBits === 3 ? BITRATES_V1_L3[bitrateIdx] : BITRATES_V2_L3[bitrateIdx];
    const coeff = versionBits === 3 ? 144 : 72;
    const frameLen = Math.floor((coeff * br * 1000) / sr) + padding;
    if (frameLen < 24 || offset + frameLen > limit) break;

    if (refVer === -1) {
      refVer = versionBits;
      refSr = sr;
    } else if (versionBits !== refVer || sr !== refSr) {
      return false;
    }
    count++;
    offset += frameLen;
  }
  return count > 0;
}
