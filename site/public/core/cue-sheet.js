/**
 * Lacquer Cutting / Vinyl & Cassette Mastering Cue Sheet Exporters.
 * Supports RFC 4180 CSV, clean Markdown, and plain-text email-ready cue sheets.
 */

import { formatDuration } from "./tracklist-parser.js";

function escapeCsvCell(value) {
  const str = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function escapeMdCell(value) {
  const str = value === null || value === undefined ? "" : String(value);
  return str.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function padRight(str, len) {
  const s = String(str);
  return s.length >= len ? s : s + " ".repeat(len - s.length);
}

function padLeft(str, len) {
  const s = String(str);
  return s.length >= len ? s : " ".repeat(len - s.length) + s;
}

function summarizeAudioRiskShort(track) {
  if (!track.audioRisk) return "Not scanned";
  const parts = [];
  const { subBass, sibilance } = track.audioRisk;
  if (subBass) {
    if (subBass.status === "mono") {
      parts.push("Sub: mono");
    } else {
      parts.push(`Sub r=${subBass.correlation.toFixed(2)} (${subBass.stereoWidthPct.toFixed(0)}% W)`);
    }
  }
  if (sibilance) {
    parts.push(`5-10k: ${sibilance.ratioDb.toFixed(1)} dB (${sibilance.level})`);
  }
  return parts.join("; ");
}

/**
 * Export a release analysis as an RFC 4180 CSV mastering / lacquer cutting cue sheet.
 *
 * @param {object} analysis - Return value of analyzeRelease()
 * @param {{
 *   artist?: string,
 *   title?: string,
 *   catalogNumber?: string,
 *   date?: string,
 *   engineerNotes?: string
 * }} [meta]
 * @returns {string}
 */
export function exportCueSheetCsv(analysis, meta = {}) {
  const isVinyl = analysis.format.media === "vinyl";
  const headers = isVinyl
    ? [
        "Side",
        "Position",
        "Title",
        "Duration",
        "DurationSec",
        "GapAfterSec",
        "SideStart",
        "SideEnd",
        "StartRadiusMm",
        "EndRadiusMm",
        "StartVelocityMmPerSec",
        "EndVelocityMmPerSec",
        "InnerGrooveZone",
        "Sub150HzCorr",
        "Sub150HzWidthPct",
        "Hf5to10kRatioDb",
        "SibilanceLevel",
        "ISRC",
        "Warnings",
      ]
    : [
        "Side",
        "Position",
        "Title",
        "Duration",
        "DurationSec",
        "GapAfterSec",
        "SideStart",
        "SideEnd",
        "Sub150HzCorr",
        "Sub150HzWidthPct",
        "Hf5to10kRatioDb",
        "SibilanceLevel",
        "ISRC",
        "Warnings",
      ];

  const rows = [headers.map(escapeCsvCell).join(",")];

  for (const side of analysis.sides) {
    for (const track of side.tracks) {
      const warningSummary = (track.warnings || []).map((w) => `[${w.severity.toUpperCase()}] ${w.title}`).join(" | ");
      const subCorr = track.audioRisk?.subBass ? track.audioRisk.subBass.correlation.toFixed(3) : "";
      const subWidth = track.audioRisk?.subBass ? track.audioRisk.subBass.stereoWidthPct.toFixed(1) : "";
      const hfRatio = track.audioRisk?.sibilance ? track.audioRisk.sibilance.ratioDb.toFixed(1) : "";
      const sibLevel = track.audioRisk?.sibilance ? track.audioRisk.sibilance.level : "";

      const base = [
        side.side,
        track.positionOnSide,
        track.title,
        formatDuration(track.durationSec),
        track.durationSec.toFixed(2),
        track.gapAfterSec,
        formatDuration(track.startSec),
        formatDuration(track.endSec),
      ];

      if (isVinyl) {
        const g = track.groove;
        rows.push(
          [
            ...base,
            g ? g.startRadiusMm.toFixed(2) : "",
            g ? g.endRadiusMm.toFixed(2) : "",
            g ? g.startVelocityMmPerSec.toFixed(1) : "",
            g ? g.endVelocityMmPerSec.toFixed(1) : "",
            g ? (g.inInnerZone ? "YES" : "NO") : "",
            subCorr,
            subWidth,
            hfRatio,
            sibLevel,
            track.isrc || "",
            warningSummary,
          ]
            .map(escapeCsvCell)
            .join(",")
        );
      } else {
        rows.push(
          [...base, subCorr, subWidth, hfRatio, sibLevel, track.isrc || "", warningSummary]
            .map(escapeCsvCell)
            .join(",")
        );
      }
    }
  }

  // Append side totals rows cleanly at the bottom for pressing/duplication reference
  for (const side of analysis.sides) {
    if (side.trackCount === 0) continue;
    const totalRow = isVinyl
      ? [
          side.side,
          "TOTAL",
          `Side ${side.side} Total (${side.trackCount} tracks, ${side.status.toUpperCase()})`,
          formatDuration(side.totalSec),
          side.totalSec.toFixed(2),
          side.gapTotalSec,
          "0:00",
          formatDuration(side.totalSec),
          analysis.format.outerGrooveMm.toFixed(2),
          side.endRadiusMm !== null ? side.endRadiusMm.toFixed(2) : "",
          side.outerVelocityMmPerSec !== null ? side.outerVelocityMmPerSec.toFixed(1) : "",
          side.endVelocityMmPerSec !== null ? side.endVelocityMmPerSec.toFixed(1) : "",
          "",
          "",
          "",
          "",
          "",
          meta.catalogNumber || "",
          `Est cut level: ${side.estimatedCutLevelDb.toFixed(1)} dB`,
        ]
      : [
          side.side,
          "TOTAL",
          `Side ${side.side} Total (${side.trackCount} tracks, ${side.status.toUpperCase()})`,
          formatDuration(side.totalSec),
          side.totalSec.toFixed(2),
          side.gapTotalSec,
          "0:00",
          formatDuration(side.totalSec),
          "",
          "",
          "",
          "",
          meta.catalogNumber || "",
          analysis.recommendedCassetteShell ? `Suggested custom shell: ${analysis.recommendedCassetteShell.customLabel}` : "",
        ];
    rows.push(totalRow.map(escapeCsvCell).join(","));
  }

  return rows.join("\r\n") + "\r\n";
}

/**
 * Export a release analysis as a Markdown Lacquer Cutting / Mastering Cue Sheet.
 *
 * @param {object} analysis
 * @param {{
 *   artist?: string,
 *   title?: string,
 *   catalogNumber?: string,
 *   date?: string,
 *   engineerNotes?: string
 * }} [meta]
 * @returns {string}
 */
export function exportCueSheetMarkdown(analysis, meta = {}) {
  const isVinyl = analysis.format.media === "vinyl";
  const heading = isVinyl ? "Lacquer Cutting & Vinyl Mastering Cue Sheet" : "Cassette Duplication & Mastering Cue Sheet";
  const dateStr = meta.date || new Date().toISOString().slice(0, 10);

  const lines = [];
  lines.push(`# ${heading}`);
  lines.push("");
  if (meta.artist) lines.push(`- **Artist:** ${meta.artist}`);
  if (meta.title) lines.push(`- **Release:** ${meta.title}`);
  if (meta.catalogNumber) lines.push(`- **Catalog Number:** ${meta.catalogNumber}`);
  lines.push(`- **Format:** ${analysis.format.name}`);
  lines.push(`- **Speed:** ${analysis.format.rpmLabel}`);
  lines.push(`- **Total Runtime:** ${formatDuration(analysis.totalSec)} (${analysis.totalTracks} tracks across ${analysis.sides.filter((s) => s.trackCount > 0).length} active sides)`);
  lines.push(`- **Side Imbalance:** ${formatDuration(analysis.sideImbalanceSec)}`);
  if (analysis.recommendedCassetteShell) {
    lines.push(`- **Suggested Custom Shell:** ${analysis.recommendedCassetteShell.customLabel} (longest side ${formatDuration(analysis.recommendedCassetteShell.perSideSec)}, dead tail ${formatDuration(analysis.recommendedCassetteShell.deadTailSec)})`);
  }
  lines.push(`- **Date:** ${dateStr}`);
  if (meta.engineerNotes && meta.engineerNotes.trim()) {
    lines.push(`- **Notes:** ${meta.engineerNotes.trim()}`);
  }
  lines.push("");

  for (const side of analysis.sides) {
    const statusLabel = side.status.toUpperCase();
    lines.push(`## Side ${side.side} (${formatDuration(side.totalSec)} | ${statusLabel})`);
    lines.push("");

    if (side.trackCount === 0) {
      lines.push("_No tracks assigned to this side._");
      lines.push("");
      continue;
    }

    if (isVinyl) {
      lines.push(
        `Audio: ${formatDuration(side.audioSec)} | Gaps: ${formatDuration(side.gapTotalSec)} | ` +
        `Outer -> Inner speed: ${side.outerVelocityMmPerSec} -> ${side.endVelocityMmPerSec} mm/s | ` +
        `End radius: ${side.endRadiusMm} mm | Est. cut level: ${side.estimatedCutLevelDb.toFixed(1)} dB`
      );
      lines.push("");
      lines.push("| # | Track | Duration | Gap | Side Time | Groove Speed | Audio Check | ISRC |");
      lines.push("| :--- | :--- | ---: | ---: | :--- | :--- | :--- | :--- |");
      for (const t of side.tracks) {
        const speedStr = t.groove
          ? `${t.groove.startVelocityMmPerSec} -> ${t.groove.endVelocityMmPerSec} mm/s${t.groove.inInnerZone ? " (inner)" : ""}`
          : "-";
        const sideTime = `${formatDuration(t.startSec)} - ${formatDuration(t.endSec)}`;
        const gapStr = t.gapAfterSec > 0 ? `${t.gapAfterSec}s` : "-";
        lines.push(
          `| ${side.side}${t.positionOnSide} | ${escapeMdCell(t.title)} | ${formatDuration(t.durationSec)} | ${gapStr} | ${sideTime} | ${speedStr} | ${escapeMdCell(summarizeAudioRiskShort(t))} | ${escapeMdCell(t.isrc || "________________")} |`
        );
      }
    } else {
      lines.push(`Audio: ${formatDuration(side.audioSec)} | Gaps: ${formatDuration(side.gapTotalSec)} | Tape speed: ${analysis.format.rpmLabel}`);
      lines.push("");
      lines.push("| # | Track | Duration | Gap | Side Time | Audio Check | ISRC |");
      lines.push("| :--- | :--- | ---: | ---: | :--- | :--- | :--- |");
      for (const t of side.tracks) {
        const sideTime = `${formatDuration(t.startSec)} - ${formatDuration(t.endSec)}`;
        const gapStr = t.gapAfterSec > 0 ? `${t.gapAfterSec}s` : "-";
        lines.push(
          `| ${side.side}${t.positionOnSide} | ${escapeMdCell(t.title)} | ${formatDuration(t.durationSec)} | ${gapStr} | ${sideTime} | ${escapeMdCell(summarizeAudioRiskShort(t))} | ${escapeMdCell(t.isrc || "________________")} |`
        );
      }
    }
    lines.push("");
  }

  lines.push("## Cutting & Mastering Notes");
  lines.push("");
  if (analysis.warnings.length === 0) {
    lines.push("- No side-length, balance, or scanned audio risks flagged.");
  } else {
    for (const w of analysis.warnings) {
      lines.push(`- **[${w.severity.toUpperCase()}] ${w.title}:** ${w.detail} _Action:_ ${w.fix}`);
    }
  }
  lines.push("");
  lines.push("---");
  lines.push("Generated locally with Vinyl & Cassette Side Planner by Tapetown Studio (https://vinylplanner.tapetownstudio.com/).");

  return lines.join("\n") + "\n";
}

/**
 * Export a release analysis as a plain-text monospaced cue sheet ready to paste into an email.
 *
 * @param {object} analysis
 * @param {{
 *   artist?: string,
 *   title?: string,
 *   catalogNumber?: string,
 *   date?: string,
 *   engineerNotes?: string
 * }} [meta]
 * @returns {string}
 */
export function exportCueSheetText(analysis, meta = {}) {
  const isVinyl = analysis.format.media === "vinyl";
  const dateStr = meta.date || new Date().toISOString().slice(0, 10);
  const lines = [];

  lines.push(isVinyl ? "LACQUER CUTTING / VINYL MASTERING CUE SHEET" : "CASSETTE DUPLICATION / MASTERING CUE SHEET");
  lines.push("========================================================================");
  if (meta.artist) lines.push(`Artist:         ${meta.artist}`);
  if (meta.title) lines.push(`Release:        ${meta.title}`);
  if (meta.catalogNumber) lines.push(`Catalog No.:    ${meta.catalogNumber}`);
  lines.push(`Format:         ${analysis.format.name}`);
  lines.push(`Speed:          ${analysis.format.rpmLabel}`);
  lines.push(`Total Runtime:  ${formatDuration(analysis.totalSec)} (${analysis.totalTracks} tracks)`);
  lines.push(`Side Imbalance: ${formatDuration(analysis.sideImbalanceSec)}`);
  if (analysis.recommendedCassetteShell) {
    lines.push(`Custom Shell:   ${analysis.recommendedCassetteShell.customLabel} (dead tail ${formatDuration(analysis.recommendedCassetteShell.deadTailSec)})`);
  }
  lines.push(`Date:           ${dateStr}`);
  if (meta.engineerNotes && meta.engineerNotes.trim()) {
    lines.push(`Notes:          ${meta.engineerNotes.trim()}`);
  }
  lines.push("");

  for (const side of analysis.sides) {
    const headerLine = isVinyl
      ? `SIDE ${side.side}  |  Total: ${formatDuration(side.totalSec)} (${side.status.toUpperCase()})  |  End radius: ${side.endRadiusMm ?? "-"} mm  |  Est. level: ${side.estimatedCutLevelDb.toFixed(1)} dB`
      : `SIDE ${side.side}  |  Total: ${formatDuration(side.totalSec)} (${side.status.toUpperCase()})  |  Gaps: ${formatDuration(side.gapTotalSec)}`;
    lines.push(headerLine);
    lines.push("------------------------------------------------------------------------");

    if (side.trackCount === 0) {
      lines.push("  (No tracks assigned)");
      lines.push("");
      continue;
    }

    for (const t of side.tracks) {
      const code = padRight(`${side.side}${t.positionOnSide}`, 4);
      const title = padRight(t.title.slice(0, 30), 31);
      const dur = padLeft(formatDuration(t.durationSec), 6);
      const gap = padLeft(t.gapAfterSec > 0 ? `+${t.gapAfterSec}s` : "end", 5);
      const isrc = t.isrc ? `ISRC: ${t.isrc}` : "ISRC: ____________";
      const vel = isVinyl && t.groove
        ? ` | ${padLeft(t.groove.endVelocityMmPerSec.toFixed(0), 3)} mm/s${t.groove.inInnerZone ? " [INNER]" : ""}`
        : "";
      lines.push(`  ${code} ${title} ${dur} (${gap})${vel} | ${isrc}`);
      if (t.audioRisk) {
        lines.push(`       Audio check: ${summarizeAudioRiskShort(t)}`);
      }
    }
    lines.push("");
  }

  lines.push("WARNINGS & MASTERING NOTES");
  lines.push("------------------------------------------------------------------------");
  if (analysis.warnings.length === 0) {
    lines.push("  None. Side durations, balance, and scanned tracks look clean.");
  } else {
    for (const w of analysis.warnings) {
      lines.push(`  [${w.severity.toUpperCase()}] ${w.title}`);
      lines.push(`         ${w.detail}`);
      lines.push(`         Fix: ${w.fix}`);
    }
  }
  lines.push("");
  lines.push("Generated locally with Vinyl & Cassette Side Planner by Tapetown Studio");
  lines.push("https://vinylplanner.tapetownstudio.com/");

  return lines.join("\n") + "\n";
}
