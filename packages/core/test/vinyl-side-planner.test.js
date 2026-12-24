import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  FORMATS,
  VINYL_FORMATS,
  CASSETTE_FORMATS,
  getFormat,
  formatDuration,
  parseDuration,
  parseTracklistText,
  linearVelocityMmPerSec,
  estimateCutLevelDb,
  analyzeSide,
  analyzeRelease,
  suggestSideSplits,
  parseWavHeader,
  analyzeWavAudioRisk,
  exportCueSheetCsv,
  exportCueSheetMarkdown,
  exportCueSheetText,
} from "../src/index.js";

/**
 * Helper: Build a synthetic WAV file (Uint8Array) in 16-bit PCM, 24-bit PCM, or 32-bit float.
 * Optionally inserts a JUNK metadata chunk before fmt to verify chunk skipping.
 */
function buildSyntheticWav({
  sampleRate = 44100,
  channels = 2,
  bitDepth = 16,
  isFloat = false,
  durationSec = 2.0,
  includeJunkChunk = false,
  sampleFn,
}) {
  const totalFrames = Math.round(sampleRate * durationSec);
  const bytesPerSample = bitDepth / 8;
  const blockAlign = channels * bytesPerSample;
  const dataSize = totalFrames * blockAlign;
  const junkChunkSize = includeJunkChunk ? 18 : 0; // 8-byte header + 10-byte payload
  const fmtChunkSize = 24; // 8-byte header + 16-byte PCM fmt
  const riffPayloadSize = 4 + junkChunkSize + fmtChunkSize + 8 + dataSize;

  const buf = new ArrayBuffer(8 + riffPayloadSize);
  const bytes = new Uint8Array(buf);
  const dv = new DataView(buf);

  const writeStr = (off, s) => {
    for (let i = 0; i < s.length; i++) bytes[off + i] = s.charCodeAt(i);
  };

  let off = 0;
  writeStr(off, "RIFF");
  dv.setUint32(off + 4, riffPayloadSize, true);
  writeStr(off + 8, "WAVE");
  off += 12;

  if (includeJunkChunk) {
    writeStr(off, "JUNK");
    dv.setUint32(off + 4, 10, true);
    off += 18;
  }

  writeStr(off, "fmt ");
  dv.setUint32(off + 4, 16, true);
  dv.setUint16(off + 8, isFloat ? 3 : 1, true);
  dv.setUint16(off + 10, channels, true);
  dv.setUint32(off + 12, sampleRate, true);
  dv.setUint32(off + 16, sampleRate * blockAlign, true);
  dv.setUint16(off + 20, blockAlign, true);
  dv.setUint16(off + 22, bitDepth, true);
  off += 24;

  writeStr(off, "data");
  dv.setUint32(off + 4, dataSize, true);
  off += 8;

  for (let i = 0; i < totalFrames; i++) {
    const t = i / sampleRate;
    const samples = sampleFn(t, i);
    for (let ch = 0; ch < channels; ch++) {
      const val = Math.max(-1, Math.min(1, samples[ch] ?? samples[0] ?? 0));
      if (isFloat && bitDepth === 32) {
        dv.setFloat32(off, val, true);
      } else if (bitDepth === 16) {
        dv.setInt16(off, Math.round(val * 32767), true);
      } else if (bitDepth === 24) {
        const int24 = Math.max(-8388608, Math.min(8388607, Math.round(val * 8388607)));
        bytes[off] = int24 & 0xff;
        bytes[off + 1] = (int24 >> 8) & 0xff;
        bytes[off + 2] = (int24 >> 16) & 0xff;
      } else if (bitDepth === 32) {
        dv.setInt32(off, Math.round(val * 2147483647), true);
      }
      off += bytesPerSample;
    }
  }

  return bytes;
}

test("Format catalog covers 12/10/7 inch vinyl, 2xLP, and C30/C46/C60/C90 cassettes", () => {
  assert.equal(VINYL_FORMATS.length, 8);
  assert.equal(CASSETTE_FORMATS.length, 4);
  assert.deepEqual(getFormat("12-33").sides, ["A", "B"]);
  assert.deepEqual(getFormat("2xlp-12-33").sides, ["A", "B", "C", "D"]);
  assert.equal(getFormat("12-33").optimalSec, 18 * 60);
  assert.equal(getFormat("12-33").standardSec, 20 * 60);
  assert.equal(getFormat("12-33").maxSec, 22 * 60);
  assert.equal(getFormat("7-45").maxSec, 4.5 * 60);
  assert.equal(getFormat("10-33").maxSec, 12 * 60);
  assert.equal(getFormat("cassette-c60").maxSec, 30 * 60);
  assert.throws(() => getFormat("unknown-format"), /Unknown format/);
});

test("Linear groove velocity math matches IEC 60098 physics", () => {
  const lp33 = FORMATS["12-33"];
  const lp45 = FORMATS["12-45"];
  const seven33 = FORMATS["7-33"];

  const outer12_33 = linearVelocityMmPerSec(lp33.outerGrooveMm, lp33.rpm);
  const inner12_33 = linearVelocityMmPerSec(lp33.innerGrooveMm, lp33.rpm);
  assert.ok(Math.abs(outer12_33 - 509.8) < 0.3, `Expected ~509.8 mm/s, got ${outer12_33}`);
  assert.ok(Math.abs(inner12_33 - 210.6) < 0.3, `Expected ~210.6 mm/s, got ${inner12_33}`);

  const outer12_45 = linearVelocityMmPerSec(lp45.outerGrooveMm, lp45.rpm);
  const inner12_45 = linearVelocityMmPerSec(lp45.innerGrooveMm, lp45.rpm);
  assert.ok(Math.abs(outer12_45 - 688.2) < 0.4, `Expected ~688.2 mm/s, got ${outer12_45}`);
  assert.ok(Math.abs(inner12_45 - 284.3) < 0.4, `Expected ~284.3 mm/s, got ${inner12_45}`);

  const inner7_33 = linearVelocityMmPerSec(seven33.innerGrooveMm, seven33.rpm);
  assert.ok(Math.abs(inner7_33 - 188.4) < 0.4, `Expected ~188.4 mm/s, got ${inner7_33}`);
});

test("Tracklist parser handles messy pasted lists, side headers, and ISRCs", () => {
  assert.equal(parseDuration("3:42"), 222);
  assert.equal(parseDuration("1:02:15"), 3735);
  assert.equal(parseDuration("4m 05s"), 245);
  assert.equal(parseDuration("180"), 180);
  assert.equal(formatDuration(222), "3:42");
  assert.equal(formatDuration(3735), "1:02:15");

  const pasted = `
    Side A
    01. Opening Song - 3:42 DK-AA1-26-00001
    2) Second Track (04:15)
    3:18 Third Track

    SIDE B:
    B1 - Closing Track\t05:01\tDKAA12600004
  `;
  const parsed = parseTracklistText(pasted);
  assert.equal(parsed.length, 4);
  assert.equal(parsed[0].title, "Opening Song");
  assert.equal(parsed[0].durationSec, 222);
  assert.equal(parsed[0].side, "A");
  assert.equal(parsed[0].isrc, "DKAA12600001");

  assert.equal(parsed[1].title, "Second Track");
  assert.equal(parsed[1].durationSec, 255);
  assert.equal(parsed[1].side, "A");

  assert.equal(parsed[2].title, "Third Track");
  assert.equal(parsed[2].durationSec, 198);
  assert.equal(parsed[2].side, "A");

  assert.equal(parsed[3].title, "Closing Track");
  assert.equal(parsed[3].durationSec, 301);
  assert.equal(parsed[3].side, "B");
  assert.equal(parsed[3].isrc, "DKAA12600004");
});

test("Vinyl side budgets classify optimal, standard, tight, over, and suggest 2xLP", () => {
  const optSide = analyzeSide("A", [{ title: "A1", durationSec: 17 * 60 }], "12-33");
  assert.equal(optSide.status, "optimal");
  assert.equal(optSide.estimatedCutLevelDb, 0);

  const stdSide = analyzeSide("A", [{ title: "A1", durationSec: 19 * 60 }], "12-33");
  assert.equal(stdSide.status, "standard");
  assert.ok(stdSide.estimatedCutLevelDb < 0 && stdSide.estimatedCutLevelDb >= -2.0);

  const tightSide = analyzeSide("A", [{ title: "A1", durationSec: 21 * 60 }], "12-33");
  assert.equal(tightSide.status, "tight");
  assert.ok(tightSide.warnings.some((w) => w.code === "SIDE_TIGHT"));
  assert.equal(estimateCutLevelDb(22 * 60, FORMATS["12-33"]), -1.7);
  assert.equal(estimateCutLevelDb(24 * 60, FORMATS["12-33"]), -2.5);

  // 50-minute album stuffed onto 1xLP should fail and recommend 2xLP
  const longAlbum = Array.from({ length: 10 }, (_, i) => ({
    title: `Track ${i + 1}`,
    durationSec: 5 * 60,
    side: i < 5 ? "A" : "B",
  }));
  const rel = analyzeRelease(longAlbum, "12-33");
  assert.equal(rel.overallStatus, "fail");
  assert.equal(rel.suggestedFormatId, "2xlp-12-33");
  assert.ok(rel.warnings.some((w) => w.code === "SIDE_OVER_MAX"));
  assert.ok(rel.warnings.some((w) => w.code === "SUGGEST_2XLP"));

  // 7" 45 RPM over 4:30 fails
  const overSeven = analyzeSide("A", [
    { title: "Single A", durationSec: 200 },
    { title: "Bonus A2", durationSec: 200 },
  ], "7-45");
  assert.equal(overSeven.status, "over");

  // 10" 33 1/3 at 9:30 is optimal
  const optTen = analyzeSide("A", [{ title: "Ten Inch", durationSec: 570 }], "10-33");
  assert.equal(optTen.status, "optimal");
});

test("Cassette mode computes dead-silence tail and recommends custom shell", () => {
  const tracks = [
    { title: "A1", durationSec: 600, side: "A" },
    { title: "A2", durationSec: 600, side: "A" }, // Side A = 20:02
    { title: "B1", durationSec: 600, side: "B" }, // Side B = 10:00 (10:02 dead tail)
  ];
  const rel = analyzeRelease(tracks, "cassette-c46");
  assert.equal(rel.overallStatus, "warn");
  assert.ok(rel.warnings.some((w) => w.code === "CASSETTE_DEAD_TAIL"));
  assert.ok(rel.recommendedCassetteShell);
  assert.equal(rel.recommendedCassetteShell.customLabel, "C42");
  assert.equal(rel.recommendedCassetteShell.fitsSelectedShell, true);
  assert.equal(rel.sides[0].tracks[0].groove, null);
});

test("Auto-balancer splits contiguous 1xLP and 2xLP albums cleanly", () => {
  const tracks = [
    { title: "T1", durationSec: 240 },
    { title: "T2", durationSec: 210 },
    { title: "T3", durationSec: 260 },
    { title: "T4", durationSec: 225 },
    { title: "T5", durationSec: 245 },
    { title: "T6", durationSec: 230 },
    { title: "T7", durationSec: 250 },
    { title: "T8", durationSec: 220 },
  ];

  const split1lp = suggestSideSplits(tracks, "12-33");
  assert.equal(split1lp.fitsFormat, true);
  assert.deepEqual(
    split1lp.tracks.map((t) => t.title),
    tracks.map((t) => t.title),
    "Auto-balancer must preserve contiguous album order"
  );
  assert.equal(split1lp.sides.A.length, 4);
  assert.equal(split1lp.sides.B.length, 4);
  assert.ok(split1lp.analysis.sideImbalanceSec < 40);

  // 16 tracks x 3:40 (~59 min) on 2xLP should balance across A/B/C/D
  const doubleAlbum = Array.from({ length: 16 }, (_, i) => ({
    title: `Song ${i + 1}`,
    durationSec: 220,
  }));
  const split2lp = suggestSideSplits(doubleAlbum, "2xlp-12-33");
  assert.equal(split2lp.fitsFormat, true);
  assert.equal(split2lp.sides.A.length, 4);
  assert.equal(split2lp.sides.B.length, 4);
  assert.equal(split2lp.sides.C.length, 4);
  assert.equal(split2lp.sides.D.length, 4);
  assert.equal(split2lp.analysis.overallStatus, "pass");
});

test("WAV scanner reads 16-bit mono-bass WAV cleanly with correlation near +1.0", async () => {
  const wav = buildSyntheticWav({
    sampleRate: 44100,
    channels: 2,
    bitDepth: 16,
    durationSec: 2.5,
    sampleFn: (t) => {
      const bass = 0.45 * Math.sin(2 * Math.PI * 80 * t);
      const mid = 0.2 * Math.sin(2 * Math.PI * 440 * t);
      return [bass + mid, bass + mid];
    },
  });

  const header = await parseWavHeader(wav);
  assert.equal(header.sampleRate, 44100);
  assert.equal(header.bitDepth, 16);
  assert.equal(header.channels, 2);
  assert.ok(Math.abs(header.durationSec - 2.5) < 0.005);

  const risk = await analyzeWavAudioRisk(wav);
  assert.equal(risk.durationSec, 2.5);
  assert.equal(risk.subBass.status, "pass");
  assert.ok(risk.subBass.correlation > 0.99, `Expected >0.99 corr, got ${risk.subBass.correlation}`);
  assert.ok(risk.subBass.stereoWidthPct < 1.0, `Expected <1% width, got ${risk.subBass.stereoWidthPct}`);
  assert.equal(risk.sibilance.level, "low");
});

test("WAV scanner flags 24-bit out-of-phase sub-150 Hz bass as fail", async () => {
  const wav = buildSyntheticWav({
    sampleRate: 48000,
    channels: 2,
    bitDepth: 24,
    durationSec: 2.0,
    includeJunkChunk: true,
    sampleFn: (t) => {
      const bass = 0.5 * Math.sin(2 * Math.PI * 75 * t);
      const mid = 0.15 * Math.sin(2 * Math.PI * 500 * t);
      return [bass + mid, -bass + mid]; // 180-degree inverted sub-bass!
    },
  });

  const risk = await analyzeWavAudioRisk(wav, { chunkBytes: 4096 });
  assert.equal(risk.sampleRate, 48000);
  assert.equal(risk.bitDepth, 24);
  assert.equal(risk.subBass.status, "fail");
  assert.ok(risk.subBass.correlation < -0.95, `Expected <-0.95 corr, got ${risk.subBass.correlation}`);
  assert.ok(risk.subBass.stereoWidthPct > 95, `Expected >95% width, got ${risk.subBass.stereoWidthPct}`);

  const release = analyzeRelease(
    [{ title: "Inverted Bass Track", durationSec: 240, side: "A", audioRisk: risk }],
    "12-33"
  );
  assert.equal(release.overallStatus, "fail");
  assert.ok(release.warnings.some((w) => w.code === "SUB_BASS_PHASE"));
});

test("WAV scanner detects 32-bit float high-frequency 5-10 kHz sibilance and triggers inner-groove warning only near the label", async () => {
  let progressCalls = 0;
  let lastProgress = 0;

  const brightWav = buildSyntheticWav({
    sampleRate: 44100,
    channels: 2,
    bitDepth: 32,
    isFloat: true,
    durationSec: 2.0,
    sampleFn: (t) => {
      const body = 0.25 * Math.sin(2 * Math.PI * 300 * t);
      const sibilance = 0.35 * Math.sin(2 * Math.PI * 7200 * t);
      return [body + sibilance, body + sibilance];
    },
  });

  const brightRisk = await analyzeWavAudioRisk(brightWav, {
    chunkBytes: 8192,
    onProgress: (p) => {
      progressCalls++;
      lastProgress = p;
    },
  });

  assert.ok(progressCalls > 2, "Expected chunked progress updates");
  assert.equal(lastProgress, 1);
  assert.equal(brightRisk.bitDepth, 32);
  assert.equal(brightRisk.sibilance.level, "high");
  assert.ok(brightRisk.sibilance.ratioDb > -5, `Expected strong 5-10 kHz ratio, got ${brightRisk.sibilance.ratioDb}`);

  // Case 1: Bright track placed LAST on a 19-minute 12" 33 1/3 side (deep in inner groove) -> FAIL
  const innerPlacement = analyzeRelease(
    [
      { title: "Warm Opener", durationSec: 300, side: "A" },
      { title: "Warm Mid 1", durationSec: 300, side: "A" },
      { title: "Warm Mid 2", durationSec: 300, side: "A" },
      { title: "Bright Sibilant Closer", durationSec: 240, side: "A", audioRisk: brightRisk },
    ],
    "12-33"
  );
  assert.equal(innerPlacement.sides[0].tracks[3].groove.inInnerZone, true);
  assert.ok(innerPlacement.warnings.some((w) => w.code === "INNER_GROOVE_SIBILANCE"));

  // Case 2: Same bright track placed FIRST on the outer edge (~510 mm/s) -> NO inner-groove sibilance warning
  const outerPlacement = analyzeRelease(
    [
      { title: "Bright Sibilant Opener", durationSec: 240, side: "A", audioRisk: brightRisk },
      { title: "Warm Mid 1", durationSec: 300, side: "A" },
      { title: "Warm Mid 2", durationSec: 300, side: "A" },
      { title: "Warm Closer", durationSec: 300, side: "A" },
    ],
    "12-33"
  );
  assert.equal(outerPlacement.sides[0].tracks[0].groove.inInnerZone, false);
  assert.equal(outerPlacement.warnings.some((w) => w.code === "INNER_GROOVE_SIBILANCE"), false);
});

test("WAV scanner handles mono WAV and rejects non-WAV input", async () => {
  const monoWav = buildSyntheticWav({
    sampleRate: 44100,
    channels: 1,
    bitDepth: 16,
    durationSec: 1.0,
    sampleFn: (t) => [0.4 * Math.sin(2 * Math.PI * 100 * t)],
  });
  const monoRisk = await analyzeWavAudioRisk(monoWav);
  assert.equal(monoRisk.subBass.status, "mono");
  assert.equal(monoRisk.subBass.stereoWidthPct, 0);

  const notWav = new TextEncoder().encode("ID3 fake mp3 bytes 0000000000000000000000000000000000000000");
  await assert.rejects(() => parseWavHeader(notWav), /Not a valid WAV file/);
});

test("Cue-sheet exporters produce valid CSV, Markdown, and plain-text reports", () => {
  const tracks = [
    { title: 'Opening, "Live" Song', durationSec: 230, side: "A", isrc: "DKAA12600001" },
    { title: "Second Song", durationSec: 260, side: "A" },
    { title: "Side B Opener", durationSec: 245, side: "B", isrc: "DKAA12600003" },
    { title: "Closing Ballad", durationSec: 255, side: "B" },
  ];
  const analysis = analyzeRelease(tracks, "12-33");
  const meta = {
    artist: "The Test Band",
    title: "Test LP",
    catalogNumber: "TT-042",
    date: "2026-12-06",
    engineerNotes: "Leave natural room decay on B2.",
  };

  const csv = exportCueSheetCsv(analysis, meta);
  assert.match(csv, /^Side,Position,Title,Duration,DurationSec/);
  assert.ok(csv.includes('"Opening, ""Live"" Song"'), "CSV must RFC-4180 escape commas and quotes");
  assert.ok(csv.includes("DKAA12600001"));
  assert.ok(csv.includes("A,TOTAL,"));
  assert.ok(csv.includes("B,TOTAL,"));

  const md = exportCueSheetMarkdown(analysis, meta);
  assert.ok(md.includes("# Lacquer Cutting & Vinyl Mastering Cue Sheet"));
  assert.ok(md.includes("**Artist:** The Test Band"));
  assert.ok(md.includes("**Catalog Number:** TT-042"));
  assert.ok(md.includes("## Side A (8:12 | OPTIMAL)"));
  assert.ok(md.includes("DKAA12600001"));
  assert.ok(md.includes("https://vinylplanner.tapetownstudio.com/"));

  const txt = exportCueSheetText(analysis, meta);
  assert.ok(txt.includes("LACQUER CUTTING / VINYL MASTERING CUE SHEET"));
  assert.ok(txt.includes("Artist:         The Test Band"));
  assert.ok(txt.includes("SIDE A"));
  assert.ok(txt.includes("ISRC: DKAA12600001"));
  assert.ok(txt.includes("ISRC: ____________"));
});

test("WAV scanner supports browser Blob slicing and mildly wide sub-bass warning", async () => {
  const wav = buildSyntheticWav({
    sampleRate: 44100,
    channels: 2,
    bitDepth: 24,
    durationSec: 2.0,
    sampleFn: (t) => {
      // Mid = 0.45, Side = 0.19 -> stereo width ~ 38.9% -> triggers "warn"
      const m = 0.45 * Math.sin(2 * Math.PI * 85 * t);
      const s = 0.19 * Math.sin(2 * Math.PI * 85 * t + 0.4);
      return [m + s, m - s];
    },
  });

  const blob = new Blob([wav], { type: "audio/wav" });
  const risk = await analyzeWavAudioRisk(blob, { chunkBytes: 16384 });
  assert.equal(risk.subBass.status, "warn");
  assert.ok(risk.subBass.stereoWidthPct > 28 && risk.subBass.stereoWidthPct <= 45);
});

test("Cassette cue-sheet exports include custom shell and omit vinyl groove columns", () => {
  const tracks = [
    { title: "Side A Track 1", durationSec: 500, side: "A" },
    { title: "Side A Track 2", durationSec: 460, side: "A" },
    { title: "Side B Track 1", durationSec: 480, side: "B" },
    { title: "Side B Track 2", durationSec: 470, side: "B" },
  ];
  const analysis = analyzeRelease(tracks, "cassette-c60");
  const csv = exportCueSheetCsv(analysis, { artist: "Tape Band", title: "Demo Tape" });
  assert.ok(!csv.includes("StartRadiusMm"), "Cassette CSV should not include vinyl radius columns");
  assert.ok(csv.includes("Suggested custom shell: C34"));

  const md = exportCueSheetMarkdown(analysis, { artist: "Tape Band", title: "Demo Tape" });
  assert.ok(md.includes("# Cassette Duplication & Mastering Cue Sheet"));
  assert.ok(md.includes("**Suggested Custom Shell:** C34"));

  const txt = exportCueSheetText(analysis, { artist: "Tape Band", title: "Demo Tape" });
  assert.ok(txt.includes("CASSETTE DUPLICATION / MASTERING CUE SHEET"));
  assert.ok(txt.includes("Custom Shell:   C34"));
});

test("Vinyl maximums sit at what most plants accept, on the second", () => {
  const limits = {
    "7-33": 360, "7-45": 270,
    "10-33": 720, "10-45": 480,
    "12-33": 1320, "12-45": 720,
    "2xlp-12-33": 1320, "2xlp-12-45": 720,
  };
  const vinylIds = Object.values(FORMATS).filter((f) => f.media === "vinyl").map((f) => f.id);
  assert.deepEqual(vinylIds.sort(), Object.keys(limits).sort());
  for (const [id, maxSec] of Object.entries(limits)) {
    const f = FORMATS[id];
    assert.equal(f.maxSec, maxSec, id);
    assert.ok(f.optimalSec < f.standardSec && f.standardSec < f.maxSec, id);
    const side = (durationSec) => analyzeSide("A", [{ title: "One", durationSec }], id);
    assert.equal(side(maxSec - 1).status, "tight");
    assert.equal(side(maxSec).status, "tight");
    const over = side(maxSec + 1);
    assert.equal(over.status, "over");
    assert.match(over.warnings.find((w) => w.code === "SIDE_OVER_MAX").detail, /most plants accept/);
    assert.ok(over.estimatedCutLevelDb < side(f.standardSec).estimatedCutLevelDb);
  }
});

test("The page table and llms.txt give the same side lengths as the planner", () => {
  const read = (name) => readFileSync(new URL(`../../../site/public/${name}`, import.meta.url), "utf8");
  const rows = [...read("index.html").matchAll(/<td>(\d+)&quot; [^<]*\((33 1\/3|45) RPM\)<\/td>\s*<td class="num">([\d:]+) \/ side<\/td>\s*<td class="num">([\d:]+) \/ side<\/td>\s*<td class="num">([\d:]+) \/ side/g)];
  assert.equal(rows.length, 6);
  const llms = read("llms.txt");
  for (const [, inch, rpm, ...shown] of rows) {
    const f = FORMATS[`${inch}-${rpm === "45" ? "45" : "33"}`];
    const planned = [f.optimalSec, f.standardSec, f.maxSec].map((v) => formatDuration(v));
    assert.deepEqual(shown, planned, f.id);
    const line = llms.split("\n").find((l) => l.startsWith(`- ${inch}"`) && l.includes(`(${rpm} RPM)`));
    assert.deepEqual(line.match(/\d+:\d\d/g), planned, f.id);
  }
});
