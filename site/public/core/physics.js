/**
 * Vinyl radial groove physics, linear groove velocity modeling,
 * cassette tape-balance modeling, and contiguous album side auto-balancer.
 */

import { getFormat } from "./formats.js";
import { formatDuration } from "./tracklist-parser.js";

/**
 * Compute linear groove velocity (mm/s) at a given disc radius (mm) and RPM.
 * Formula: v(r) = 2 * pi * r * (rpm / 60)
 *
 * @param {number} radiusMm
 * @param {number} rpm
 * @returns {number}
 */
export function linearVelocityMmPerSec(radiusMm, rpm) {
  return 2 * Math.PI * radiusMm * (rpm / 60);
}

/**
 * Determine how much of the physical recorded radial span [outerGrooveMm, innerGrooveMm]
 * a vinyl side uses based on its total played duration.
 * Shorter sides are cut with wider groove pitch and stop further from the center label.
 *
 * @param {number} totalSec
 * @param {object} format
 * @returns {number} fraction in [0, 1]
 */
export function computeUsedRadialFraction(totalSec, format) {
  if (totalSec <= 0) return 0;
  if (totalSec <= format.optimalSec) {
    // At optimalSec, variable-pitch lacquer cutting typically uses ~84% of the radial span,
    // leaving a comfortable run-out margin before the inner lock-groove.
    return Math.min(0.84, (totalSec / format.optimalSec) * 0.84);
  }
  if (totalSec <= format.standardSec) {
    const t = (totalSec - format.optimalSec) / Math.max(1, format.standardSec - format.optimalSec);
    return 0.84 + t * 0.11; // 0.84 -> 0.95
  }
  if (totalSec <= format.maxSec) {
    const t = (totalSec - format.standardSec) / Math.max(1, format.maxSec - format.standardSec);
    return 0.95 + t * 0.05; // 0.95 -> 1.00
  }
  return 1.0;
}

/**
 * Estimate relative cutting level trim (dB) compared to a full-level optimal side cut.
 *
 * @param {number} totalSec
 * @param {object} format
 * @returns {number} 0 or negative dB value rounded to 0.1 dB
 */
export function estimateCutLevelDb(totalSec, format) {
  if (format.media !== "vinyl" || totalSec <= format.optimalSec) return 0;
  if (totalSec <= format.standardSec) {
    const t = (totalSec - format.optimalSec) / Math.max(1, format.standardSec - format.optimalSec);
    return -Math.round(t * 2.0 * 10) / 10; // 0 to -2.0 dB
  }
  if (totalSec <= format.maxSec) {
    const t = (totalSec - format.standardSec) / Math.max(1, format.maxSec - format.standardSec);
    return -Math.round((2.0 + t * 2.5) * 10) / 10; // -2.0 to -4.5 dB
  }
  const overRatio = Math.min(1, (totalSec - format.maxSec) / 240);
  return -Math.round((4.5 + overRatio * 2.5) * 10) / 10; // -4.5 to -7.0 dB
}

/**
 * Classify a side's duration budget status.
 * @param {number} totalSec
 * @param {object} format
 * @returns {"empty"|"optimal"|"standard"|"tight"|"over"}
 */
export function classifySideStatus(totalSec, format) {
  if (totalSec <= 0) return "empty";
  if (totalSec <= format.optimalSec) return "optimal";
  if (totalSec <= format.standardSec) return "standard";
  if (totalSec <= format.maxSec) return "tight";
  return "over";
}

/**
 * Analyze a single side (vinyl or cassette) with ordered tracks.
 *
 * @param {string} sideId
 * @param {Array<object>} tracks
 * @param {string|object} formatOrId
 * @param {{ defaultGapSec?: number }} [options]
 */
export function analyzeSide(sideId, tracks, formatOrId, options = {}) {
  const format = typeof formatOrId === "string" ? getFormat(formatOrId) : formatOrId;
  const defaultGapSec = Number.isFinite(options.defaultGapSec)
    ? Math.max(0, options.defaultGapSec)
    : format.defaultGapSec;

  let audioSec = 0;
  let gapTotalSec = 0;

  const normalized = tracks.map((track, idx) => {
    const durationSec = Math.max(0, Number(track.durationSec) || 0);
    const gapAfterSec = idx < tracks.length - 1
      ? (Number.isFinite(track.gapAfterSec) ? Math.max(0, track.gapAfterSec) : defaultGapSec)
      : 0;
    audioSec += durationSec;
    gapTotalSec += gapAfterSec;
    return {
      ...track,
      side: sideId,
      positionOnSide: idx + 1,
      durationSec,
      gapAfterSec,
    };
  });

  const totalSec = audioSec + gapTotalSec;
  const status = classifySideStatus(totalSec, format);
  const warnings = [];

  if (status === "over") {
    warnings.push({
      code: "SIDE_OVER_MAX",
      severity: "fail",
      side: sideId,
      title: `Side ${sideId} exceeds ${formatDuration(format.maxSec)} limit (${formatDuration(totalSec)})`,
      detail: format.media === "vinyl"
        ? `Side ${sideId} is ${formatDuration(totalSec - format.maxSec)} over the practical ${format.shortName} ceiling. Cutting level drops sharply and grooves may risk skipping or groove echo.`
        : `Side ${sideId} exceeds the ${formatDuration(format.maxSec)} cassette tape capacity by ${formatDuration(totalSec - format.maxSec)}.`,
      fix: format.media === "vinyl"
        ? "Move tracks to another side, switch to a 2xLP format, or trim total length."
        : "Move tracks to the other side or choose a longer cassette shell (such as C60 or C90).",
    });
  } else if (status === "tight") {
    warnings.push({
      code: "SIDE_TIGHT",
      severity: "warn",
      side: sideId,
      title: `Side ${sideId} is tight (${formatDuration(totalSec)} / ${formatDuration(format.maxSec)} max)`,
      detail: format.media === "vinyl"
        ? `Past the standard ${formatDuration(format.standardSec)} mark on ${format.shortName}. Expect roughly ${estimateCutLevelDb(totalSec, format).toFixed(1)} dB lower cut level and tighter inner grooves.`
        : `Side ${sideId} leaves less than 15 seconds of tape margin before the leader.`,
      fix: format.media === "vinyl"
        ? "If this record needs punchy bass and loud cut level, aim for 18:00-22:00 per side or consider a 2xLP."
        : "Confirm exact shell length with your duplicator before ordering.",
    });
  }

  let usedRadialFraction = 0;
  let outerVelocity = null;
  let endRadiusMm = null;
  let endVelocity = null;
  let cutLevelDb = 0;

  if (format.media === "vinyl") {
    usedRadialFraction = computeUsedRadialFraction(totalSec, format);
    outerVelocity = linearVelocityMmPerSec(format.outerGrooveMm, format.rpm);
    const maxSpan = format.outerGrooveMm - format.innerGrooveMm;
    endRadiusMm = format.outerGrooveMm - usedRadialFraction * maxSpan;
    endVelocity = linearVelocityMmPerSec(endRadiusMm, format.rpm);
    cutLevelDb = estimateCutLevelDb(totalSec, format);
  }

  let cursorSec = 0;
  const analyzedTracks = normalized.map((track) => {
    const startSec = cursorSec;
    const endSec = startSec + track.durationSec;
    cursorSec = endSec + track.gapAfterSec;

    const trackWarnings = [];
    let groove = null;

    if (format.media === "vinyl" && totalSec > 0) {
      const maxSpan = format.outerGrooveMm - format.innerGrooveMm;
      const usedSpan = usedRadialFraction * maxSpan;
      const startRadiusMm = format.outerGrooveMm - (startSec / totalSec) * usedSpan;
      const trackEndRadiusMm = format.outerGrooveMm - (endSec / totalSec) * usedSpan;
      const midRadiusMm = (startRadiusMm + trackEndRadiusMm) / 2;

      const startVel = linearVelocityMmPerSec(startRadiusMm, format.rpm);
      const trackEndVel = linearVelocityMmPerSec(trackEndRadiusMm, format.rpm);
      const midVel = linearVelocityMmPerSec(midRadiusMm, format.rpm);
      const velocityDropPct = outerVelocity > 0
        ? Math.round((1 - trackEndVel / outerVelocity) * 1000) / 10
        : 0;
      const inInnerZone = trackEndRadiusMm <= format.innerDangerRadiusMm ||
        trackEndVel <= format.innerDangerVelocityMmPerSec;

      groove = {
        startRadiusMm: round2(startRadiusMm),
        endRadiusMm: round2(trackEndRadiusMm),
        midRadiusMm: round2(midRadiusMm),
        startVelocityMmPerSec: round1(startVel),
        endVelocityMmPerSec: round1(trackEndVel),
        midVelocityMmPerSec: round1(midVel),
        velocityDropPct,
        inInnerZone,
      };

      // Check WAV audio risk metrics against vinyl physics
      if (track.audioRisk) {
        const { subBass, sibilance } = track.audioRisk;

        if (subBass && subBass.status === "fail") {
          const w = {
            code: "SUB_BASS_PHASE",
            severity: "fail",
            side: sideId,
            trackId: track.id,
            title: `Wide or out-of-phase sub-150 Hz bass on "${track.title}"`,
            detail: `Sub-150 Hz correlation is ${subBass.correlation.toFixed(2)} (width ${subBass.stereoWidthPct.toFixed(0)}%, worst 1s window ${subBass.minWindowCorrelation.toFixed(2)}). Stereo low end creates vertical groove motion that can make a stylus skip.`,
            fix: "Sum bass below 120-150 Hz to mono in mixing or ask your mastering engineer to apply elliptical EQ for the vinyl master.",
          };
          trackWarnings.push(w);
          warnings.push(w);
        } else if (subBass && subBass.status === "warn") {
          const w = {
            code: "SUB_BASS_WIDE",
            severity: "warn",
            side: sideId,
            trackId: track.id,
            title: `Noticeable stereo width below 150 Hz on "${track.title}"`,
            detail: `Sub-150 Hz correlation is ${subBass.correlation.toFixed(2)} (width ${subBass.stereoWidthPct.toFixed(0)}%). Wide low frequencies eat extra groove space and reduce maximum side level.`,
            fix: "Check low-end stereo imaging or note it on the cue sheet for vinyl mastering.",
          };
          trackWarnings.push(w);
          warnings.push(w);
        }

        if (sibilance && groove.inInnerZone) {
          if (sibilance.level === "high") {
            const w = {
              code: "INNER_GROOVE_SIBILANCE",
              severity: "fail",
              side: sideId,
              trackId: track.id,
              title: `Bright / sibilant track in the inner groove: "${track.title}"`,
              detail: `5-10 kHz energy is high (${sibilance.ratioDb.toFixed(1)} dB vs full band) while linear groove speed drops to ${groove.endVelocityMmPerSec} mm/s near the label. High frequencies here are prone to inner-groove distortion (sibilant "s" sounds and hash on cymbals).`,
              fix: "Move this track earlier on Side " + sideId + " (or onto an outer track of another side), and place a warmer or quieter track last.",
            };
            trackWarnings.push(w);
            warnings.push(w);
          } else if (sibilance.level === "moderate" && groove.endVelocityMmPerSec < 250) {
            const w = {
              code: "INNER_GROOVE_BRIGHT_WARN",
              severity: "warn",
              side: sideId,
              trackId: track.id,
              title: `Moderate high-frequency density near the label: "${track.title}"`,
              detail: `5-10 kHz energy sits at ${sibilance.ratioDb.toFixed(1)} dB while groove speed slows to ${groove.endVelocityMmPerSec} mm/s.`,
              fix: "Consider swapping with a calmer track earlier on the side, or flag for de-essing during vinyl mastering.",
            };
            trackWarnings.push(w);
            warnings.push(w);
          }
        }
      }
    } else if (format.media === "cassette" && track.audioRisk?.sibilance?.level === "high") {
      const w = {
        code: "CASSETTE_HF_SATURATION",
        severity: "info",
        side: sideId,
        trackId: track.id,
        title: `High 5-10 kHz density on "${track.title}" (cassette headroom note)`,
        detail: `5-10 kHz energy is ${track.audioRisk.sibilance.ratioDb.toFixed(1)} dB relative to full band. Cassette tape saturates earlier in the high frequencies than digital.`,
        fix: "Keep mastering level moderate for cassette duplication so bright cymbals and vocals stay clean.",
      };
      trackWarnings.push(w);
      warnings.push(w);
    }

    return {
      ...track,
      startSec: round2(startSec),
      endSec: round2(endSec),
      groove,
      warnings: trackWarnings,
    };
  });

  return {
    side: sideId,
    tracks: analyzedTracks,
    trackCount: analyzedTracks.length,
    audioSec: round2(audioSec),
    gapTotalSec: round2(gapTotalSec),
    totalSec: round2(totalSec),
    remainingToOptimalSec: round2(format.optimalSec - totalSec),
    remainingToStandardSec: round2(format.standardSec - totalSec),
    remainingToMaxSec: round2(format.maxSec - totalSec),
    fillPctOfMax: format.maxSec > 0 ? round1((totalSec / format.maxSec) * 100) : 0,
    status,
    usedRadialFraction: round3(usedRadialFraction),
    outerVelocityMmPerSec: outerVelocity !== null ? round1(outerVelocity) : null,
    endRadiusMm: endRadiusMm !== null ? round2(endRadiusMm) : null,
    endVelocityMmPerSec: endVelocity !== null ? round1(endVelocity) : null,
    estimatedCutLevelDb: cutLevelDb,
    warnings,
  };
}

/**
 * Analyze a full release across all sides of a vinyl or cassette format.
 *
 * @param {Array<object>} tracks - Array of tracks with { id?, title, durationSec, side?, gapAfterSec?, isrc?, audioRisk? }
 * @param {string} formatId
 * @param {{ defaultGapSec?: number }} [options]
 */
export function analyzeRelease(tracks, formatId, options = {}) {
  const format = getFormat(formatId);
  const validSides = format.sides;
  const bySide = new Map(validSides.map((s) => [s, []]));

  // Place tracks onto their assigned side (or default to first side if unassigned / invalid for format)
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i];
    const sideKey = t.side && bySide.has(t.side) ? t.side : validSides[0];
    bySide.get(sideKey).push({
      ...t,
      id: t.id ?? `track-${i + 1}`,
      side: sideKey,
    });
  }

  const sides = validSides.map((s) => analyzeSide(s, bySide.get(s), format, options));
  const releaseWarnings = [];

  const nonEmptySides = sides.filter((s) => s.trackCount > 0);
  const totalSec = sides.reduce((acc, s) => acc + s.totalSec, 0);
  const totalAudioSec = sides.reduce((acc, s) => acc + s.audioSec, 0);
  const totalCapacitySec = format.maxSec * validSides.length;
  const totalOptimalSec = format.optimalSec * validSides.length;

  let sideImbalanceSec = 0;
  let longestSide = null;
  let shortestSide = null;

  if (nonEmptySides.length >= 2) {
    longestSide = nonEmptySides.reduce((a, b) => (b.totalSec > a.totalSec ? b : a));
    shortestSide = nonEmptySides.reduce((a, b) => (b.totalSec < a.totalSec ? b : a));
    sideImbalanceSec = round2(longestSide.totalSec - shortestSide.totalSec);

    if (sideImbalanceSec > format.balanceWarnDiffSec) {
      if (format.media === "vinyl") {
        releaseWarnings.push({
          code: "SIDE_IMBALANCE",
          severity: "warn",
          title: `Unbalanced sides: Side ${longestSide.side} (${formatDuration(longestSide.totalSec)}) vs Side ${shortestSide.side} (${formatDuration(shortestSide.totalSec)})`,
          detail: `A ${formatDuration(sideImbalanceSec)} gap between sides means the longer side has to be cut quieter than the shorter side, or both sides are pulled down to match.`,
          fix: "Move one track between sides or click Auto-balance sides to even out cutting levels.",
        });
      } else {
        releaseWarnings.push({
          code: "CASSETTE_DEAD_TAIL",
          severity: "warn",
          title: `Dead silence tail on Side ${shortestSide.side}: ${formatDuration(sideImbalanceSec)}`,
          detail: `Side ${longestSide.side} runs ${formatDuration(longestSide.totalSec)} while Side ${shortestSide.side} runs ${formatDuration(shortestSide.totalSec)}. Listeners on Side ${shortestSide.side} will sit through ${formatDuration(sideImbalanceSec)} of blank tape before the flip.`,
          fix: "Rebalance Side A and Side B, or ask your cassette duplicator for a custom-loaded shell length.",
        });
      }
    }
  }

  // Suggest 2xLP when 1xLP is over capacity
  let suggestedFormatId = null;
  if (format.id === "12-33" && (totalSec > format.maxSec * 2 || sides.some((s) => s.status === "over"))) {
    if (totalSec > format.standardSec * 2) {
      suggestedFormatId = "2xlp-12-33";
      releaseWarnings.push({
        code: "SUGGEST_2XLP",
        severity: "info",
        title: `Album length (${formatDuration(totalSec)}) fits cleaner on a 2xLP`,
        detail: `Total runtime is over the comfortable 1xLP budget (${formatDuration(format.standardSec * 2)}). Switching to 2x12" (Sides A/B/C/D) restores full cut level and open inner grooves.`,
        fix: "Try switching format to 2x12\" Double LP (33 1/3 RPM) and running Auto-balance.",
      });
    }
  } else if (format.id === "12-45" && totalSec > format.maxSec * 2) {
    suggestedFormatId = "2xlp-12-45";
  }

  // Cassette custom shell recommendation (total shell time needed = 2 * longestSide + 1 min margin)
  let recommendedCassetteShell = null;
  if (format.media === "cassette" && longestSide) {
    const customMinutes = Math.ceil((longestSide.totalSec * 2 + 30) / 60);
    // Round up to even number (standard custom load step e.g. C36, C42, C48)
    const evenCustomMin = customMinutes % 2 === 0 ? customMinutes : customMinutes + 1;
    recommendedCassetteShell = {
      customLabel: `C${evenCustomMin}`,
      perSideSec: round2(longestSide.totalSec),
      deadTailSec: round2(sideImbalanceSec),
      fitsSelectedShell: longestSide.totalSec <= format.maxSec,
    };
  }

  const allWarnings = [...releaseWarnings, ...sides.flatMap((s) => s.warnings)];
  const hasFail = allWarnings.some((w) => w.severity === "fail");
  const hasWarn = allWarnings.some((w) => w.severity === "warn");
  const overallStatus = tracks.length === 0 ? "empty" : hasFail ? "fail" : hasWarn ? "warn" : "pass";

  return {
    format,
    sides,
    totalTracks: tracks.length,
    totalAudioSec: round2(totalAudioSec),
    totalSec: round2(totalSec),
    totalOptimalSec,
    totalCapacitySec,
    sideImbalanceSec,
    recommendedCassetteShell,
    suggestedFormatId,
    overallStatus,
    warnings: allWarnings,
  };
}

/**
 * Propose balanced contiguous side splits (preserving album track order) for a tracklist.
 * Uses exact dynamic programming / partition search over the format's sides (2 or 4 sides).
 *
 * @param {Array<object>} tracks
 * @param {string} formatId
 * @param {{ defaultGapSec?: number }} [options]
 * @returns {{ tracks: Array<object>, sides: Record<string, Array<object>>, analysis: object, fitsFormat: boolean }}
 */
export function suggestSideSplits(tracks, formatId, options = {}) {
  const format = getFormat(formatId);
  const gap = Number.isFinite(options.defaultGapSec)
    ? Math.max(0, options.defaultGapSec)
    : format.defaultGapSec;
  const sideIds = format.sides;
  const k = sideIds.length;
  const n = tracks.length;

  if (n === 0) {
    const emptySides = Object.fromEntries(sideIds.map((s) => [s, []]));
    return {
      tracks: [],
      sides: emptySides,
      analysis: analyzeRelease([], formatId, options),
      fitsFormat: true,
    };
  }

  // If fewer tracks than sides, assign one track per side sequentially
  if (n <= k) {
    const assigned = tracks.map((t, idx) => ({ ...t, side: sideIds[idx] }));
    const sidesMap = Object.fromEntries(sideIds.map((s) => [s, []]));
    for (const t of assigned) sidesMap[t.side].push(t);
    const analysis = analyzeRelease(assigned, formatId, options);
    return {
      tracks: assigned,
      sides: sidesMap,
      analysis,
      fitsFormat: analysis.sides.every((s) => s.status !== "over"),
    };
  }

  // Precompute prefix sums of track durations so range [i, j) duration is O(1)
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    prefix[i + 1] = prefix[i] + Math.max(0, Number(tracks[i].durationSec) || 0);
  }
  const rangeSec = (start, end) => {
    const count = end - start;
    if (count <= 0) return 0;
    return (prefix[end] - prefix[start]) + Math.max(0, count - 1) * gap;
  };

  // Total runtime including minimal gaps for k sides
  const targetPerSide = (prefix[n] + Math.max(0, n - k) * gap) / k;

  // Score a single side segment [start, end)
  const segmentPenalty = (start, end) => {
    const dur = rangeSec(start, end);
    let penalty = 0;

    // 1. Over-limit penalty (dominant)
    if (dur > format.maxSec) {
      const over = dur - format.maxSec;
      penalty += 1e7 + over * over * 100;
    } else if (dur > format.standardSec) {
      const tight = dur - format.standardSec;
      penalty += 5e4 + tight * tight * 4;
    } else if (dur > format.optimalSec) {
      const aboveOpt = dur - format.optimalSec;
      penalty += aboveOpt * aboveOpt * 0.5;
    }

    // 2. Balance around targetPerSide
    const diff = dur - targetPerSide;
    penalty += diff * diff * 2;

    // 3. Mild inner-groove sibilance tie-breaker on vinyl: avoid ending a side on a high-sibilance track
    if (format.media === "vinyl" && end > start) {
      const lastTrack = tracks[end - 1];
      if (lastTrack?.audioRisk?.sibilance?.level === "high" && dur > format.optimalSec * 0.65) {
        penalty += 4500; // ~47 seconds equivalent tie-breaker
      }
    }

    return penalty;
  };

  // Exact partition search for k = 2 or k = 4 (general DP for any k >= 1)
  // dp[s][i] = min penalty to partition first i tracks into s non-empty sides
  const dp = Array.from({ length: k + 1 }, () => new Float64Array(n + 1).fill(Infinity));
  const parent = Array.from({ length: k + 1 }, () => new Int32Array(n + 1).fill(-1));
  dp[0][0] = 0;

  for (let s = 1; s <= k; s++) {
    const minEnd = s;
    const maxEnd = n - (k - s);
    for (let end = minEnd; end <= maxEnd; end++) {
      const minStart = s - 1;
      for (let start = minStart; start < end; start++) {
        if (!Number.isFinite(dp[s - 1][start])) continue;
        const cost = dp[s - 1][start] + segmentPenalty(start, end);
        if (cost < dp[s][end]) {
          dp[s][end] = cost;
          parent[s][end] = start;
        }
      }
    }
  }

  // Reconstruct splits
  const boundaries = new Array(k + 1);
  boundaries[k] = n;
  for (let s = k; s >= 1; s--) {
    boundaries[s - 1] = parent[s][boundaries[s]];
  }

  const assigned = [];
  const sidesMap = {};
  for (let s = 0; s < k; s++) {
    const sideId = sideIds[s];
    sidesMap[sideId] = [];
    for (let i = boundaries[s]; i < boundaries[s + 1]; i++) {
      const t = { ...tracks[i], side: sideId };
      assigned.push(t);
      sidesMap[sideId].push(t);
    }
  }

  const analysis = analyzeRelease(assigned, formatId, options);
  return {
    tracks: assigned,
    sides: sidesMap,
    analysis,
    fitsFormat: analysis.sides.every((s) => s.status !== "over"),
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
