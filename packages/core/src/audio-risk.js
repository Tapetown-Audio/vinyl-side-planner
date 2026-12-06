/**
 * Lightweight streaming WAV header & PCM scanner for vinyl and cassette cutting risk.
 * Runs 100% locally (browser File/Blob via chunked slices, or Uint8Array/ArrayBuffer in Node).
 *
 * Measures:
 * 1. Exact track duration, sample rate, bit depth, and channel count.
 * 2. Sub-150 Hz stereo phase correlation and L-R width (4th-order low-pass) to flag
 *    vertical groove excursion and out-of-phase sub-bass before lacquer cutting.
 * 3. 5-10 kHz high-frequency / sibilance energy ratio (bandpass) to flag bright or
 *    sibilant tracks sitting near the slow inner groove.
 */

const DEFAULT_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MB streaming chunks
const HEADER_SCAN_LIMIT = 1024 * 1024; // 1 MB max scan for chunk headers before falling back to chunk hops

/**
 * Wrap a File, Blob, ArrayBuffer, Uint8Array, or custom reader into a unified async byte-range source.
 * @param {Blob|ArrayBuffer|ArrayBufferView|{ size: number, slice: Function }} input
 */
function toByteSource(input) {
  if (!input) {
    throw new Error("Expected a WAV File, Blob, ArrayBuffer, or Uint8Array.");
  }
  if (typeof input.read === "function" && typeof input.size === "number") {
    return input;
  }
  if (typeof input.arrayBuffer === "function" && typeof input.slice === "function" && typeof input.size === "number") {
    return {
      size: input.size,
      name: typeof input.name === "string" ? input.name : "",
      async read(start, end) {
        const clampedEnd = Math.min(end, input.size);
        if (start >= clampedEnd) return new Uint8Array(0);
        const buf = await input.slice(start, clampedEnd).arrayBuffer();
        return new Uint8Array(buf);
      },
    };
  }
  if (input instanceof ArrayBuffer) {
    const bytes = new Uint8Array(input);
    return {
      size: bytes.byteLength,
      name: "",
      async read(start, end) {
        return bytes.subarray(start, Math.min(end, bytes.byteLength));
      },
    };
  }
  if (ArrayBuffer.isView(input)) {
    const bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    return {
      size: bytes.byteLength,
      name: "",
      async read(start, end) {
        return bytes.subarray(start, Math.min(end, bytes.byteLength));
      },
    };
  }
  throw new Error("Unsupported input type for WAV analysis.");
}

function readAscii(bytes, offset, length) {
  let out = "";
  for (let i = 0; i < length && offset + i < bytes.length; i++) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

/**
 * Parse a RIFF/WAVE or RF64/WAVE header without loading PCM audio into memory.
 *
 * @param {Blob|ArrayBuffer|ArrayBufferView} input
 * @returns {Promise<{
 *   container: "RIFF"|"RF64",
 *   audioFormat: number,
 *   formatName: string,
 *   channels: number,
 *   sampleRate: number,
 *   bitDepth: number,
 *   blockAlign: number,
 *   byteRate: number,
 *   dataOffset: number,
 *   dataSize: number,
 *   totalFrames: number,
 *   durationSec: number,
 *   fileSize: number
 * }>}
 */
export async function parseWavHeader(input) {
  const source = toByteSource(input);
  if (source.size < 44) {
    throw new Error("File is too small to be a valid WAV file.");
  }

  const head = await source.read(0, 12);
  const riffId = readAscii(head, 0, 4);
  const waveId = readAscii(head, 8, 4);

  if ((riffId !== "RIFF" && riffId !== "RF64") || waveId !== "WAVE") {
    throw new Error(`Not a valid WAV file (found "${riffId}" / "${waveId}").`);
  }

  let offset = 12;
  let fmt = null;
  let dataOffset = -1;
  let dataSize = 0;
  let rf64DataSize = null;

  let guard = 0;
  while (offset + 8 <= source.size && guard < 256) {
    guard++;
    const chunkHdr = await source.read(offset, offset + 8);
    if (chunkHdr.byteLength < 8) break;
    const view = new DataView(chunkHdr.buffer, chunkHdr.byteOffset, chunkHdr.byteLength);
    const id = readAscii(chunkHdr, 0, 4);
    const rawSize = view.getUint32(4, true);

    if (id === "ds64" && riffId === "RF64") {
      const ds64Bytes = await source.read(offset + 8, offset + 8 + Math.min(rawSize, 32));
      if (ds64Bytes.byteLength >= 16) {
        const dv = new DataView(ds64Bytes.buffer, ds64Bytes.byteOffset, ds64Bytes.byteLength);
        const low = dv.getUint32(8, true);
        const high = dv.getUint32(12, true);
        rf64DataSize = high * 4294967296 + low;
      }
    } else if (id === "fmt ") {
      const readLen = Math.min(rawSize, 64);
      const fmtBytes = await source.read(offset + 8, offset + 8 + readLen);
      if (fmtBytes.byteLength < 16) {
        throw new Error("Truncated WAV fmt chunk.");
      }
      const dv = new DataView(fmtBytes.buffer, fmtBytes.byteOffset, fmtBytes.byteLength);
      let audioFormat = dv.getUint16(0, true);
      const channels = dv.getUint16(2, true);
      const sampleRate = dv.getUint32(4, true);
      const byteRate = dv.getUint32(8, true);
      const blockAlign = dv.getUint16(12, true);
      const bitDepth = dv.getUint16(14, true);

      // WAVE_FORMAT_EXTENSIBLE (0xFFFE) stores actual format tag in first 2 bytes of SubFormat GUID at byte 24
      if (audioFormat === 0xfffe && fmtBytes.byteLength >= 26) {
        audioFormat = dv.getUint16(24, true);
      }

      fmt = { audioFormat, channels, sampleRate, byteRate, blockAlign, bitDepth };
    } else if (id === "data") {
      dataOffset = offset + 8;
      if (rawSize === 0xffffffff && rf64DataSize !== null) {
        dataSize = rf64DataSize;
      } else {
        dataSize = rawSize;
      }
      // Clamp to actual file length in case header over-reports
      const maxAvailable = Math.max(0, source.size - dataOffset);
      if (dataSize > maxAvailable) {
        dataSize = maxAvailable;
      }
    }

    if (fmt && dataOffset >= 0) {
      break;
    }

    const paddedSize = rawSize + (rawSize & 1);
    const nextOffset = offset + 8 + paddedSize;
    if (nextOffset <= offset || nextOffset > source.size + HEADER_SCAN_LIMIT) {
      break;
    }
    offset = nextOffset;
  }

  if (!fmt) {
    throw new Error("WAV file is missing a valid fmt chunk.");
  }
  if (dataOffset < 0) {
    throw new Error("WAV file is missing a data chunk.");
  }
  if (fmt.channels < 1 || fmt.sampleRate < 8000 || fmt.blockAlign < 1) {
    throw new Error("WAV file has invalid channel count, sample rate, or block alignment.");
  }

  const isPcmInt = fmt.audioFormat === 1 && (fmt.bitDepth === 16 || fmt.bitDepth === 24 || fmt.bitDepth === 32);
  const isFloat32 = fmt.audioFormat === 3 && fmt.bitDepth === 32;
  if (!isPcmInt && !isFloat32) {
    throw new Error(
      `Unsupported WAV encoding (format ${fmt.audioFormat}, ${fmt.bitDepth}-bit). Supported: 16/24/32-bit PCM and 32-bit float WAV.`
    );
  }

  const totalFrames = Math.floor(dataSize / fmt.blockAlign);
  const durationSec = totalFrames / fmt.sampleRate;
  const formatName = fmt.audioFormat === 3 ? `${fmt.bitDepth}-bit float WAV` : `${fmt.bitDepth}-bit PCM WAV`;

  return {
    container: riffId,
    audioFormat: fmt.audioFormat,
    formatName,
    channels: fmt.channels,
    sampleRate: fmt.sampleRate,
    bitDepth: fmt.bitDepth,
    blockAlign: fmt.blockAlign,
    byteRate: fmt.byteRate,
    dataOffset,
    dataSize,
    totalFrames,
    durationSec,
    fileSize: source.size,
  };
}

/**
 * Create a 2nd-order Butterworth biquad filter (Direct Form II Transposed, Float64 precision).
 * @param {"lowpass"|"highpass"} type
 * @param {number} fc
 * @param {number} fs
 */
function createButterworthBiquad(type, fc, fs) {
  const clampedFc = Math.max(10, Math.min(fc, fs * 0.45));
  const w0 = (2 * Math.PI * clampedFc) / fs;
  const cosw0 = Math.cos(w0);
  const sinw0 = Math.sin(w0);
  const alpha = sinw0 / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;

  let b0, b1, b2;
  if (type === "lowpass") {
    b0 = ((1 - cosw0) / 2) / a0;
    b1 = (1 - cosw0) / a0;
    b2 = b0;
  } else {
    b0 = ((1 + cosw0) / 2) / a0;
    b1 = -(1 + cosw0) / a0;
    b2 = b0;
  }
  const a1 = (-2 * cosw0) / a0;
  const a2 = (1 - alpha) / a0;

  let z1 = 0;
  let z2 = 0;

  return {
    process(x) {
      const y = b0 * x + z1;
      z1 = b1 * x - a1 * y + z2;
      z2 = b2 * x - a2 * y;
      return y;
    },
  };
}

function linearToDb(val) {
  if (val <= 1e-12) return -120;
  return 20 * Math.log10(val);
}

function powerRatioToDb(num, den) {
  if (den <= 1e-18) return -120;
  if (num <= 1e-18) return -120;
  return 10 * Math.log10(num / den);
}

/**
 * Stream-scan a WAV file to read exact duration and compute vinyl/cassette cutting risks:
 * - Sub-150 Hz stereo phase correlation and L-R width
 * - 5-10 kHz high-frequency / sibilance energy ratio
 *
 * @param {Blob|ArrayBuffer|ArrayBufferView} input
 * @param {{
 *   chunkBytes?: number,
 *   onProgress?: (fraction: number) => void
 * }} [options]
 */
export async function analyzeWavAudioRisk(input, options = {}) {
  const source = toByteSource(input);
  const header = await parseWavHeader(source);
  const {
    channels,
    sampleRate,
    bitDepth,
    audioFormat,
    blockAlign,
    dataOffset,
    dataSize,
    totalFrames,
    durationSec,
  } = header;

  const isStereo = channels >= 2;
  const bytesPerSample = bitDepth / 8;

  // 4th-order (cascaded Butterworth) 150 Hz low-pass per channel for clean sub-bass isolation
  const lpL1 = createButterworthBiquad("lowpass", 150, sampleRate);
  const lpL2 = createButterworthBiquad("lowpass", 150, sampleRate);
  const lpR1 = isStereo ? createButterworthBiquad("lowpass", 150, sampleRate) : null;
  const lpR2 = isStereo ? createButterworthBiquad("lowpass", 150, sampleRate) : null;

  // 5-10 kHz bandpass per channel (2nd-order Butterworth HP 5 kHz + LP 10 kHz)
  const hfUpper = Math.min(10000, sampleRate * 0.44);
  const hfLower = Math.min(5000, hfUpper * 0.6);
  const hpL = createButterworthBiquad("highpass", hfLower, sampleRate);
  const lpHfL = createButterworthBiquad("lowpass", hfUpper, sampleRate);
  const hpR = isStereo ? createButterworthBiquad("highpass", hfLower, sampleRate) : null;
  const lpHfR = isStereo ? createButterworthBiquad("lowpass", hfUpper, sampleRate) : null;

  // Compensate passband attenuation (~-1.94 dB at 7.07 kHz center for 5-10 kHz 2nd-order cascade)
  const HF_GAIN_COMP = 1.25;

  // Global accumulators
  let peakAbs = 0;
  let sumFull2 = 0;
  let sumHf2 = 0;
  let sumLL = 0;
  let sumRR = 0;
  let sumLR = 0;
  let sumM2 = 0;
  let sumS2 = 0;

  // 1-second window accumulators for worst-case sub-bass phase & peak sibilance bursts
  const windowFrames = Math.max(1, Math.round(sampleRate));
  let winCount = 0;
  let winLL = 0;
  let winRR = 0;
  let winLR = 0;
  let winFull2 = 0;
  let winHf2 = 0;
  let minWindowCorr = 1.0;
  let sawActiveSubWindow = false;
  let maxWindowHfRatioDb = -120;

  const flushWindow = () => {
    if (winCount === 0) return;
    if (isStereo) {
      const subWinRms = Math.sqrt((winLL + winRR) / (2 * winCount));
      // Only evaluate phase correlation on windows with meaningful sub-bass (> -42 dBFS)
      if (subWinRms > 0.008) {
        const denom = Math.sqrt(winLL * winRR);
        if (denom > 1e-12) {
          const c = Math.max(-1, Math.min(1, winLR / denom));
          if (!sawActiveSubWindow || c < minWindowCorr) {
            minWindowCorr = c;
            sawActiveSubWindow = true;
          }
        }
      }
    }
    const fullWinRms = Math.sqrt(winFull2 / winCount);
    if (fullWinRms > 0.01) {
      const winRatio = powerRatioToDb(winHf2, winFull2);
      if (winRatio > maxWindowHfRatioDb) {
        maxWindowHfRatioDb = winRatio;
      }
    }
    winCount = 0;
    winLL = 0;
    winRR = 0;
    winLR = 0;
    winFull2 = 0;
    winHf2 = 0;
  };

  const rawChunkBytes = Number.isFinite(options.chunkBytes) && options.chunkBytes >= blockAlign
    ? options.chunkBytes
    : DEFAULT_CHUNK_BYTES;
  const alignedChunkBytes = Math.max(blockAlign, Math.floor(rawChunkBytes / blockAlign) * blockAlign);
  const onProgress = typeof options.onProgress === "function" ? options.onProgress : null;

  let processedBytes = 0;
  const totalPcmBytes = totalFrames * blockAlign;

  while (processedBytes < totalPcmBytes) {
    const toRead = Math.min(alignedChunkBytes, totalPcmBytes - processedBytes);
    const chunk = await source.read(dataOffset + processedBytes, dataOffset + processedBytes + toRead);
    if (chunk.byteLength < blockAlign) break;

    const framesInChunk = Math.floor(chunk.byteLength / blockAlign);
    const dv = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);

    for (let f = 0; f < framesInChunk; f++) {
      const base = f * blockAlign;
      let l = 0;
      let r = 0;

      if (audioFormat === 3 && bitDepth === 32) {
        l = dv.getFloat32(base, true);
        r = isStereo ? dv.getFloat32(base + 4, true) : l;
      } else if (bitDepth === 16) {
        l = dv.getInt16(base, true) / 32768;
        r = isStereo ? dv.getInt16(base + 2, true) / 32768 : l;
      } else if (bitDepth === 24) {
        let vL = chunk[base] | (chunk[base + 1] << 8) | (chunk[base + 2] << 16);
        if (vL & 0x800000) vL |= ~0xffffff;
        l = vL / 8388608;
        if (isStereo) {
          const b2 = base + 3;
          let vR = chunk[b2] | (chunk[b2 + 1] << 8) | (chunk[b2 + 2] << 16);
          if (vR & 0x800000) vR |= ~0xffffff;
          r = vR / 8388608;
        } else {
          r = l;
        }
      } else if (bitDepth === 32) {
        l = dv.getInt32(base, true) / 2147483648;
        r = isStereo ? dv.getInt32(base + bytesPerSample, true) / 2147483648 : l;
      }

      const absL = Math.abs(l);
      const absR = Math.abs(r);
      if (absL > peakAbs) peakAbs = absL;
      if (absR > peakAbs) peakAbs = absR;

      const fullEnergy = isStereo ? 0.5 * (l * l + r * r) : l * l;
      sumFull2 += fullEnergy;
      winFull2 += fullEnergy;

      // Sub-150 Hz low-pass
      const lLow = lpL2.process(lpL1.process(l));
      if (isStereo) {
        const rLow = lpR2.process(lpR1.process(r));
        sumLL += lLow * lLow;
        sumRR += rLow * rLow;
        sumLR += lLow * rLow;
        const m = 0.5 * (lLow + rLow);
        const s = 0.5 * (lLow - rLow);
        sumM2 += m * m;
        sumS2 += s * s;

        winLL += lLow * lLow;
        winRR += rLow * rLow;
        winLR += lLow * rLow;
      } else {
        sumLL += lLow * lLow;
        sumRR += lLow * lLow;
        sumLR += lLow * lLow;
        sumM2 += lLow * lLow;
      }

      // 5-10 kHz bandpass
      const lHf = lpHfL.process(hpL.process(l)) * HF_GAIN_COMP;
      let hfEnergy;
      if (isStereo) {
        const rHf = lpHfR.process(hpR.process(r)) * HF_GAIN_COMP;
        hfEnergy = 0.5 * (lHf * lHf + rHf * rHf);
      } else {
        hfEnergy = lHf * lHf;
      }
      sumHf2 += hfEnergy;
      winHf2 += hfEnergy;

      winCount++;
      if (winCount >= windowFrames) {
        flushWindow();
      }
    }

    processedBytes += framesInChunk * blockAlign;
    if (onProgress) {
      onProgress(totalPcmBytes > 0 ? Math.min(1, processedBytes / totalPcmBytes) : 1);
    }
  }

  // Flush final partial window if >= 0.25s
  if (winCount >= windowFrames * 0.25) {
    flushWindow();
  }

  const frames = Math.max(1, totalFrames);
  const fullRms = Math.sqrt(sumFull2 / frames);
  const fullRmsDb = round1(linearToDb(fullRms));
  const peakDb = round1(linearToDb(peakAbs));

  // Sub-150 Hz summary
  const lowRms = Math.sqrt((sumLL + sumRR) / (2 * frames));
  const lowRmsDb = round1(linearToDb(lowRms));
  let subCorrelation = 1.0;
  let stereoWidthPct = 0;
  let subStatus = "pass";

  if (!isStereo) {
    subStatus = "mono";
    subCorrelation = 1.0;
    stereoWidthPct = 0;
    minWindowCorr = 1.0;
  } else if (lowRmsDb < -50) {
    subStatus = "pass";
    subCorrelation = 1.0;
    stereoWidthPct = 0;
    minWindowCorr = 1.0;
  } else {
    const denom = Math.sqrt(sumLL * sumRR);
    subCorrelation = denom > 1e-12 ? Math.max(-1, Math.min(1, sumLR / denom)) : 1.0;
    const totalMs = sumM2 + sumS2;
    stereoWidthPct = totalMs > 1e-12 ? Math.sqrt(sumS2 / totalMs) * 100 : 0;
    if (!sawActiveSubWindow) {
      minWindowCorr = subCorrelation;
    }

    if (subCorrelation < 0.35 || minWindowCorr < 0.0 || stereoWidthPct > 45) {
      subStatus = "fail";
    } else if (subCorrelation < 0.72 || minWindowCorr < 0.35 || stereoWidthPct > 28) {
      subStatus = "warn";
    } else {
      subStatus = "pass";
    }
  }

  // 5-10 kHz sibilance / high-frequency energy ratio
  const hfRatioDb = round1(powerRatioToDb(sumHf2, sumFull2));
  const hfRmsDb = round1(linearToDb(Math.sqrt(sumHf2 / frames)));
  const peakWinHfDb = maxWindowHfRatioDb > -119 ? round1(maxWindowHfRatioDb) : hfRatioDb;

  let sibilanceLevel = "low";
  if (fullRmsDb > -55) {
    if (hfRatioDb >= -12.0 || peakWinHfDb >= -8.0) {
      sibilanceLevel = "high";
    } else if (hfRatioDb >= -16.5 || peakWinHfDb >= -12.5) {
      sibilanceLevel = "moderate";
    }
  }

  return {
    header,
    durationSec: round2(durationSec),
    sampleRate,
    bitDepth,
    channels,
    peakDb,
    rmsDb: fullRmsDb,
    subBass: {
      cutoffHz: 150,
      status: subStatus,
      lowRmsDb,
      correlation: round3(subCorrelation),
      minWindowCorrelation: round3(minWindowCorr),
      stereoWidthPct: round1(stereoWidthPct),
    },
    sibilance: {
      bandHz: [Math.round(hfLower), Math.round(hfUpper)],
      level: sibilanceLevel,
      ratioDb: hfRatioDb,
      peakWindowRatioDb: peakWinHfDb,
      hfRmsDb,
    },
  };
}

function round1(v) {
  return Math.round(v * 10) / 10;
}
function round2(v) {
  return Math.round(v * 100) / 100;
}
function round3(v) {
  return Math.round(v * 1000) / 1000;
}
