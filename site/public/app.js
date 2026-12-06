import {
  FORMATS,
  VINYL_FORMATS,
  CASSETTE_FORMATS,
  getFormat,
  formatDuration,
  parseDuration,
  parseTracklistText,
  analyzeRelease,
  suggestSideSplits,
  analyzeWavAudioRisk,
  exportCueSheetCsv,
  exportCueSheetMarkdown,
  exportCueSheetText,
} from "/core/index.js";

const SAMPLE_TRACKLIST = `Side A
01. Harbour Lights - 3:48
02. Static on the Wire - 4:12
03. Glass Floor - 3:35
04. North Wind - 4:44
05. Slow Burn - 4:05

Side B
06. Tape Loop - 3:56
07. Concrete Garden - 4:28
08. Late Train - 3:41
09. Low Tide - 4:18
10. Quiet Room - 4:32`;

let nextTrackId = 1;
const state = {
  media: "vinyl",
  formatId: "12-33",
  defaultGapSec: 2,
  tracks: [],
  dragTrackId: null,
  meta: {
    artist: "",
    title: "",
    catalogNumber: "",
  },
};

// DOM references
const els = {
  mediaBtns: Array.from(document.querySelectorAll(".mode-btn[data-media]")),
  formatButtons: document.getElementById("format-buttons"),
  formatNote: document.getElementById("format-note"),
  tracklistInput: document.getElementById("tracklist-input"),
  loadSampleBtn: document.getElementById("load-sample-btn"),
  importTextBtn: document.getElementById("import-text-btn"),
  appendTextBtn: document.getElementById("append-text-btn"),
  dropzone: document.getElementById("dropzone"),
  pickWavsBtn: document.getElementById("pick-wavs-btn"),
  wavInput: document.getElementById("wav-input"),
  progressBox: document.getElementById("progress-box"),
  progressLabel: document.getElementById("progress-label"),
  progressPct: document.getElementById("progress-pct"),
  progressFill: document.getElementById("progress-fill"),
  quickAddForm: document.getElementById("quick-add-form"),
  addTitle: document.getElementById("add-title"),
  addDur: document.getElementById("add-dur"),
  addSide: document.getElementById("add-side"),
  metaArtist: document.getElementById("meta-artist"),
  metaTitle: document.getElementById("meta-title"),
  metaCat: document.getElementById("meta-cat"),
  metaGap: document.getElementById("meta-gap"),
  summaryBar: document.getElementById("summary-bar"),
  verdictBadge: document.getElementById("verdict-badge"),
  verdictTitle: document.getElementById("verdict-title"),
  summaryStats: document.getElementById("summary-stats"),
  autobalanceBtn: document.getElementById("autobalance-btn"),
  switch2xLpBtn: document.getElementById("switch-2xlp-btn"),
  clearBtn: document.getElementById("clear-btn"),
  warningsList: document.getElementById("warnings-list"),
  visualizerArea: document.getElementById("visualizer-area"),
  sidesStack: document.getElementById("sides-stack"),
  exportBar: document.getElementById("export-bar"),
  copyTxtBtn: document.getElementById("copy-txt-btn"),
  dlCsvBtn: document.getElementById("dl-csv-btn"),
  dlMdBtn: document.getElementById("dl-md-btn"),
  dlTxtBtn: document.getElementById("dl-txt-btn"),
};

function escHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function makeTrack(partial) {
  return {
    id: `t-${nextTrackId++}`,
    title: partial.title || `Track ${nextTrackId}`,
    durationSec: Math.max(1, Number(partial.durationSec) || 180),
    side: partial.side || "A",
    gapAfterSec: Number.isFinite(partial.gapAfterSec) ? partial.gapAfterSec : undefined,
    isrc: partial.isrc || "",
    fileName: partial.fileName || "",
    audioRisk: partial.audioRisk || null,
  };
}

function cleanFileNameToTitle(fileName) {
  const noExt = fileName.replace(/\.(wav|bwf)$/i, "");
  return noExt
    .replace(/^\d{1,2}[\s._\-)]+/, "")
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim() || noExt;
}

function getCurrentAnalysis() {
  return analyzeRelease(state.tracks, state.formatId, {
    defaultGapSec: state.defaultGapSec,
  });
}

function renderFormatControls() {
  for (const btn of els.mediaBtns) {
    btn.setAttribute("aria-pressed", String(btn.dataset.media === state.media));
  }

  const list = state.media === "vinyl" ? VINYL_FORMATS : CASSETTE_FORMATS;
  els.formatButtons.innerHTML =
    `<span class="controls-label">format</span>` +
    list
      .map(
        (fmt) =>
          `<button type="button" class="fmt-btn" data-format="${fmt.id}" aria-pressed="${fmt.id === state.formatId}">${escHtml(fmt.shortName)}</button>`
      )
      .join("");

  const fmt = getFormat(state.formatId);
  els.formatNote.innerHTML =
    `<strong>${escHtml(fmt.name)}</strong> (${escHtml(fmt.rpmLabel)}): ` +
    `Optimal up to <strong>${formatDuration(fmt.optimalSec)}</strong> / side, ` +
    `standard up to <strong>${formatDuration(fmt.standardSec)}</strong>, ` +
    `max <strong>${formatDuration(fmt.maxSec)}</strong>. ${escHtml(fmt.notes)}`;

  // Sync quick-add Side selector
  const prevSide = els.addSide.value;
  els.addSide.innerHTML = fmt.sides.map((s) => `<option value="${s}">Side ${s}</option>`).join("");
  if (fmt.sides.includes(prevSide)) {
    els.addSide.value = prevSide;
  }
}

function statusBadgeClass(status) {
  if (status === "optimal" || status === "pass") return "badge-pass";
  if (status === "standard") return "badge-info";
  if (status === "tight" || status === "warn") return "badge-warn";
  if (status === "over" || status === "fail") return "badge-fail";
  return "badge-muted";
}

function renderDiscSvg(side, format) {
  const size = 260;
  const cx = 130;
  const cy = 130;
  const scale = 120 / format.discRadiusMm;

  const discR = format.discRadiusMm * scale;
  const outerR = format.outerGrooveMm * scale;
  const innerLimitR = format.innerGrooveMm * scale;
  const dangerR = format.innerDangerRadiusMm * scale;
  const labelR = format.labelRadiusMm * scale;

  let rings = "";
  let labels = "";

  // Base disc & unrecorded outer edge
  rings += `<circle cx="${cx}" cy="${cy}" r="${discR.toFixed(2)}" fill="#070707" stroke="#666666" stroke-width="1.2"/>`;
  rings += `<circle cx="${cx}" cy="${cy}" r="${outerR.toFixed(2)}" fill="#0e0e0e" stroke="#444444" stroke-width="0.7"/>`;

  // Concentric annular bands per track
  side.tracks.forEach((t, idx) => {
    if (!t.groove) return;
    const rStart = t.groove.startRadiusMm * scale;
    const rEnd = t.groove.endRadiusMm * scale;
    const bandWidth = Math.max(1.2, rStart - rEnd);
    const rMid = (rStart + rEnd) / 2;

    const hasFail = t.warnings.some((w) => w.severity === "fail");
    const hasWarn = t.warnings.some((w) => w.severity === "warn");

    let strokeColor = idx % 2 === 0 ? "#242424" : "#181818";
    if (hasFail) {
      strokeColor = "rgba(224, 90, 79, 0.42)";
    } else if (hasWarn) {
      strokeColor = "rgba(240, 193, 100, 0.32)";
    } else if (t.groove.inInnerZone) {
      strokeColor = idx % 2 === 0 ? "#2b2020" : "#221919";
    }

    const tooltip = `${side.side}${t.positionOnSide}. ${t.title} (${formatDuration(t.durationSec)}) | ${t.groove.startVelocityMmPerSec} -> ${t.groove.endVelocityMmPerSec} mm/s${t.groove.inInnerZone ? " [Inner groove]" : ""}`;

    rings += `<circle cx="${cx}" cy="${cy}" r="${rMid.toFixed(2)}" fill="none" stroke="${strokeColor}" stroke-width="${bandWidth.toFixed(2)}"><title>${escHtml(tooltip)}</title></circle>`;
    // Crisp groove divider line at end of track
    rings += `<circle cx="${cx}" cy="${cy}" r="${rEnd.toFixed(2)}" fill="none" stroke="#000000" stroke-width="0.9"/>`;

    // Track tag on top radial axis if band is tall enough
    if (bandWidth >= 9) {
      const yPos = cy - rMid + 3;
      const textFill = hasFail ? "#ffb3ac" : hasWarn ? "#f8db97" : "#cccccc";
      labels += `<text x="${cx}" y="${yPos.toFixed(1)}" text-anchor="middle" fill="${textFill}" font-family="IBM Plex Mono, monospace" font-size="8.5" font-weight="600">${side.side}${t.positionOnSide}</text>`;
    }
  });

  // Inner-groove danger zone dashed ring
  rings += `<circle cx="${cx}" cy="${cy}" r="${dangerR.toFixed(2)}" fill="none" stroke="#f0c164" stroke-width="1" stroke-dasharray="3 3" opacity="0.85"><title>Inner-groove danger zone (&lt; ${format.innerDangerRadiusMm} mm radius / &lt; ${format.innerDangerVelocityMmPerSec} mm/s)</title></circle>`;

  // Hard inner lock-groove limit
  rings += `<circle cx="${cx}" cy="${cy}" r="${innerLimitR.toFixed(2)}" fill="none" stroke="#e05a4f" stroke-width="0.9" opacity="0.7"><title>Minimum inner groove radius (${format.innerGrooveMm} mm)</title></circle>`;

  // Center label & spindle hole
  rings += `<circle cx="${cx}" cy="${cy}" r="${labelR.toFixed(2)}" fill="#000000" stroke="#ffffff" stroke-width="1.2"/>`;
  rings += `<circle cx="${cx}" cy="${cy}" r="4.2" fill="#0b0b0b" stroke="#8a8a8a" stroke-width="1"/>`;

  const labelText = `
    <text x="${cx}" y="${cy - 14}" text-anchor="middle" fill="#b5b5b5" font-family="IBM Plex Mono, monospace" font-size="9" letter-spacing="1.2">SIDE ${side.side}</text>
    <text x="${cx}" y="${cy + 17}" text-anchor="middle" fill="#ffffff" font-family="IBM Plex Mono, monospace" font-size="11" font-weight="600">${formatDuration(side.totalSec)}</text>
    <text x="${cx}" y="${cy + 29}" text-anchor="middle" fill="#8a8a8a" font-family="IBM Plex Mono, monospace" font-size="8.5">${escHtml(format.rpmLabel)}</text>
  `;

  return `<svg class="disc-svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="Side ${side.side} vinyl groove radius diagram, total duration ${formatDuration(side.totalSec)}">
    ${rings}
    ${labels}
    ${labelText}
  </svg>`;
}

function renderVinylVisualizer(analysis) {
  const fmt = analysis.format;
  const optPct = Math.min(100, (fmt.optimalSec / fmt.maxSec) * 100);
  const stdPct = Math.min(100, (fmt.standardSec / fmt.maxSec) * 100);

  const cards = analysis.sides
    .map((side) => {
      const fillPct = Math.min(100, side.fillPctOfMax);
      const speedText =
        side.trackCount > 0
          ? `${side.outerVelocityMmPerSec} -&gt; ${side.endVelocityMmPerSec} mm/s`
          : `${side.outerVelocityMmPerSec} mm/s outer`;
      const levelText = side.trackCount > 0 ? `${side.estimatedCutLevelDb.toFixed(1)} dB` : "0.0 dB";
      const remainLabel =
        side.remainingToMaxSec >= 0
          ? `${formatDuration(side.remainingToMaxSec)} to max`
          : `${formatDuration(Math.abs(side.remainingToMaxSec))} over max`;

      return `<div class="disc-card">
        <div class="disc-card-head">
          <h3 class="disc-card-title">Side ${side.side}</h3>
          <span class="badge ${statusBadgeClass(side.status)}">${side.status.toUpperCase()}</span>
        </div>
        <div class="disc-svg-wrap">${renderDiscSvg(side, fmt)}</div>
        <div class="budget-wrap">
          <div class="budget-bar" aria-label="Side ${side.side} duration budget">
            <div class="budget-fill status-${side.status}" style="width:${fillPct.toFixed(1)}%"></div>
            <div class="budget-tick" style="left:${optPct.toFixed(1)}%" title="Optimal (${formatDuration(fmt.optimalSec)})"></div>
            <div class="budget-tick" style="left:${stdPct.toFixed(1)}%" title="Standard (${formatDuration(fmt.standardSec)})"></div>
          </div>
          <div class="budget-labels num">
            <span>0:00</span>
            <span>opt ${formatDuration(fmt.optimalSec)}</span>
            <span>std ${formatDuration(fmt.standardSec)}</span>
            <span>max ${formatDuration(fmt.maxSec)}</span>
          </div>
        </div>
        <div class="disc-meta num">
          <div>Speed: <strong>${speedText}</strong></div>
          <div>Cut level: <strong>${levelText}</strong></div>
          <div>End radius: <strong>${side.endRadiusMm ?? "-"} mm</strong></div>
          <div>Margin: <strong>${remainLabel}</strong></div>
        </div>
      </div>`;
    })
    .join("");

  return `<div class="viz-grid">${cards}</div>
    <p class="small muted" style="margin-top:8px;">Dashed amber ring marks the inner-groove danger zone (&lt; ${fmt.innerDangerRadiusMm} mm radius / &lt; ${fmt.innerDangerVelocityMmPerSec} mm/s). Solid red ring marks the inner lock-groove ceiling (${fmt.innerGrooveMm} mm).</p>`;
}

function renderCassetteVisualizer(analysis) {
  const fmt = analysis.format;
  const sideA = analysis.sides[0];
  const sideB = analysis.sides[1];
  const longestSec = Math.max(sideA?.totalSec || 0, sideB?.totalSec || 0);

  const rows = analysis.sides
    .map((side) => {
      const audioPct = Math.min(100, (side.totalSec / fmt.maxSec) * 100);
      const tailSec = Math.max(0, longestSec - side.totalSec);
      const tailPct = side.trackCount > 0 ? Math.min(100 - audioPct, (tailSec / fmt.maxSec) * 100) : 0;
      const isOver = side.status === "over";
      return `<div class="cassette-row">
        <div class="cassette-row-head num">
          <span><strong>Side ${side.side}</strong> (${side.trackCount} tracks)</span>
          <span>${formatDuration(side.totalSec)} / ${formatDuration(fmt.maxSec)} max${tailSec > 10 && side.trackCount > 0 ? ` | +${formatDuration(tailSec)} silent tail` : ""}</span>
        </div>
        <div class="cassette-track-bar">
          <div class="cassette-audio-seg ${isOver ? "status-over" : ""}" style="width:${audioPct.toFixed(1)}%"></div>
          ${tailPct > 0.5 ? `<div class="cassette-tail-seg" style="width:${tailPct.toFixed(1)}%" title="Blank tape tail: ${formatDuration(tailSec)}"></div>` : ""}
        </div>
      </div>`;
    })
    .join("");

  const customNote = analysis.recommendedCassetteShell
    ? `<p class="small muted">Suggested custom-loaded shell: <strong style="color:#fff">${escHtml(analysis.recommendedCassetteShell.customLabel)}</strong> (longest side ${formatDuration(analysis.recommendedCassetteShell.perSideSec)}, dead tail ${formatDuration(analysis.recommendedCassetteShell.deadTailSec)}). Constant tape speed: ${escHtml(fmt.rpmLabel)}.</p>`
    : `<p class="small muted">Constant tape speed: ${escHtml(fmt.rpmLabel)}. No inner-groove loss on cassette.</p>`;

  return `<div class="cassette-viz">
    <div style="display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:8px;">
      <h3 class="panel-title">Cassette Tape Balance (${escHtml(fmt.shortName)})</h3>
      <span class="small muted">Hatched amber = silent blank tape tail</span>
    </div>
    ${rows}
    ${customNote}
  </div>`;
}

function renderAudioChips(track) {
  if (!track.audioRisk) return "";
  const { subBass, sibilance, sampleRate, bitDepth } = track.audioRisk;
  const subCls =
    subBass.status === "fail" ? "chip-fail" : subBass.status === "warn" ? "chip-warn" : "chip-pass";
  const subLabel =
    subBass.status === "mono"
      ? "Sub-150: mono"
      : `Sub-150: r=${subBass.correlation.toFixed(2)} (${subBass.stereoWidthPct.toFixed(0)}% W)`;

  const sibCls =
    sibilance.level === "high"
      ? track.groove?.inInnerZone
        ? "chip-fail"
        : "chip-warn"
      : sibilance.level === "moderate"
        ? "chip-warn"
        : "chip-pass";
  const sibLabel = `5-10k: ${sibilance.ratioDb.toFixed(1)} dB (${sibilance.level})`;
  const specLabel = `${(sampleRate / 1000).toFixed(sampleRate % 1000 === 0 ? 0 : 1)}k/${bitDepth}b`;

  return `<div class="audio-chips">
    <span class="chip">${specLabel}</span>
    <span class="chip ${subCls}">${subLabel}</span>
    <span class="chip ${sibCls}">${sibLabel}</span>
  </div>`;
}

function renderSidesSequencer(analysis) {
  const fmt = analysis.format;
  const isVinyl = fmt.media === "vinyl";

  els.sidesStack.innerHTML = analysis.sides
    .map((side) => {
      const rowsHtml =
        side.tracks.length === 0
          ? `<div class="empty-side">No tracks assigned to Side ${side.side}. Drag a track here or click "${side.side}" on any track row.</div>`
          : `<div class="table-wrap"><table class="seq-table">
              <thead>
                <tr>
                  <th style="width:46px;">#</th>
                  <th>Track</th>
                  <th style="width:74px;text-align:right;">Length</th>
                  <th style="width:58px;text-align:right;">Gap</th>
                  ${isVinyl ? `<th style="width:140px;">Groove speed</th>` : `<th style="width:110px;">Side time</th>`}
                  <th style="width:136px;">ISRC</th>
                  <th style="width:168px;">Move / Side</th>
                </tr>
              </thead>
              <tbody>
                ${side.tracks
                  .map((t, idx) => {
                    const speedCell =
                      isVinyl && t.groove
                        ? `<td class="num">
                            <div>${t.groove.startVelocityMmPerSec} -&gt; ${t.groove.endVelocityMmPerSec} mm/s</div>
                            ${t.groove.inInnerZone ? `<span class="badge badge-warn" style="margin-top:3px;">inner groove</span>` : `<span class="small muted">${t.groove.endRadiusMm} mm</span>`}
                          </td>`
                        : `<td class="num small muted">${formatDuration(t.startSec)} - ${formatDuration(t.endSec)}</td>`;

                    const sidePills = fmt.sides
                      .map(
                        (sId) =>
                          `<button type="button" class="side-pill" data-action="set-side" data-id="${t.id}" data-side="${sId}" aria-pressed="${sId === side.side}" title="Move to Side ${sId}">${sId}</button>`
                      )
                      .join("");

                    const gapVal = t.gapAfterSec;
                    const isLastOnSide = idx === side.tracks.length - 1;

                    return `<tr draggable="true" data-track-id="${t.id}" data-side="${side.side}">
                      <td class="num">
                        <span class="drag-handle" title="Drag to reorder">::</span>${side.side}${t.positionOnSide}
                      </td>
                      <td>
                        <input type="text" class="inline-input inline-title" data-field="title" data-id="${t.id}" value="${escHtml(t.title)}" aria-label="Track title">
                        ${renderAudioChips(t)}
                      </td>
                      <td style="text-align:right;">
                        <input type="text" class="inline-input inline-dur" data-field="duration" data-id="${t.id}" value="${formatDuration(t.durationSec)}" aria-label="Track duration">
                      </td>
                      <td style="text-align:right;">
                        ${
                          isLastOnSide
                            ? `<span class="small muted">end</span>`
                            : `<input type="number" min="0" max="15" step="1" class="inline-input inline-gap" data-field="gap" data-id="${t.id}" value="${gapVal}" aria-label="Gap after track in seconds">`
                        }
                      </td>
                      ${speedCell}
                      <td>
                        <input type="text" class="inline-input inline-isrc" data-field="isrc" data-id="${t.id}" value="${escHtml(t.isrc || "")}" placeholder="Optional ISRC" aria-label="ISRC code">
                      </td>
                      <td>
                        <div class="row-actions">
                          <button type="button" class="btn btn-icon" data-action="move-up" data-id="${t.id}" ${idx === 0 ? "disabled" : ""} title="Move up" aria-label="Move track up">&uarr;</button>
                          <button type="button" class="btn btn-icon" data-action="move-down" data-id="${t.id}" ${isLastOnSide ? "disabled" : ""} title="Move down" aria-label="Move track down">&darr;</button>
                          <span class="side-switch-group">${sidePills}</span>
                          <button type="button" class="btn btn-icon" data-action="delete" data-id="${t.id}" title="Remove track" aria-label="Remove track">&times;</button>
                        </div>
                      </td>
                    </tr>`;
                  })
                  .join("")}
              </tbody>
            </table></div>`;

      const metaBits = isVinyl
        ? `<span>Total: <strong>${formatDuration(side.totalSec)}</strong></span>
           <span>Audio: ${formatDuration(side.audioSec)}</span>
           <span>Gaps: ${formatDuration(side.gapTotalSec)}</span>
           <span>Est. cut: ${side.estimatedCutLevelDb.toFixed(1)} dB</span>`
        : `<span>Total: <strong>${formatDuration(side.totalSec)}</strong></span>
           <span>Audio: ${formatDuration(side.audioSec)}</span>
           <span>Gaps: ${formatDuration(side.gapTotalSec)}</span>`;

      return `<div class="side-panel" data-drop-side="${side.side}">
        <div class="side-panel-head">
          <div class="side-panel-title">
            <span>Side ${side.side}</span>
            <span class="badge ${statusBadgeClass(side.status)}">${side.status.toUpperCase()}</span>
          </div>
          <div class="side-panel-meta num">${metaBits}</div>
        </div>
        ${rowsHtml}
      </div>`;
    })
    .join("");
}

function renderAll() {
  renderFormatControls();
  const analysis = getCurrentAnalysis();
  const fmt = analysis.format;

  // Summary bar
  els.summaryBar.className = `summary-bar status-${analysis.overallStatus}`;
  els.verdictBadge.className = `badge ${statusBadgeClass(analysis.overallStatus)}`;
  els.verdictBadge.textContent = analysis.overallStatus.toUpperCase();

  if (analysis.totalTracks === 0) {
    els.verdictTitle.textContent = "Add tracks or load the sample LP to start planning";
    els.summaryStats.innerHTML = `<span>Format: ${escHtml(fmt.name)}</span><span>Capacity: ${formatDuration(analysis.totalCapacitySec)} max</span>`;
    els.visualizerArea.innerHTML = "";
    els.warningsList.hidden = true;
    els.exportBar.hidden = true;
    els.switch2xLpBtn.hidden = true;
    els.autobalanceBtn.disabled = true;
    renderSidesSequencer(analysis);
    return;
  }

  els.autobalanceBtn.disabled = false;
  els.exportBar.hidden = false;

  if (analysis.overallStatus === "pass") {
    els.verdictTitle.textContent =
      fmt.media === "vinyl"
        ? "Sides sit inside a clean cutting budget"
        : "Cassette sides are balanced and fit the shell";
  } else if (analysis.overallStatus === "warn") {
    els.verdictTitle.textContent = "Fits with sequencing or mastering warnings to review";
  } else {
    els.verdictTitle.textContent = "Action needed before lacquer cutting or duplication";
  }

  const scannedCount = state.tracks.filter((t) => Boolean(t.audioRisk)).length;
  const stats = [
    `<span>Tracks: <strong>${analysis.totalTracks}</strong></span>`,
    `<span>Total: <strong>${formatDuration(analysis.totalSec)}</strong></span>`,
    `<span>Side spread: <strong>${formatDuration(analysis.sideImbalanceSec)}</strong></span>`,
  ];
  if (scannedCount > 0) {
    stats.push(`<span>WAVs scanned: <strong>${scannedCount}/${analysis.totalTracks}</strong></span>`);
  }
  if (analysis.recommendedCassetteShell) {
    stats.push(`<span>Custom shell: <strong>${escHtml(analysis.recommendedCassetteShell.customLabel)}</strong></span>`);
  }
  els.summaryStats.innerHTML = stats.join("");

  // Suggested 2xLP shortcut
  if (analysis.suggestedFormatId) {
    els.switch2xLpBtn.hidden = false;
    els.switch2xLpBtn.dataset.targetFormat = analysis.suggestedFormatId;
    els.switch2xLpBtn.textContent = `Switch to ${FORMATS[analysis.suggestedFormatId].shortName} & balance`;
  } else {
    els.switch2xLpBtn.hidden = true;
  }

  // Warnings list
  if (analysis.warnings.length > 0) {
    els.warningsList.hidden = false;
    els.warningsList.innerHTML = analysis.warnings
      .map(
        (w) => `<div class="issue-card sev-${w.severity}">
          <div class="issue-title">
            <span class="badge ${statusBadgeClass(w.severity)}">${w.severity.toUpperCase()}</span>
            <span>${escHtml(w.title)}</span>
          </div>
          <div class="issue-detail">${escHtml(w.detail)}</div>
          <div class="issue-fix">Action: ${escHtml(w.fix)}</div>
        </div>`
      )
      .join("");
  } else {
    els.warningsList.hidden = true;
    els.warningsList.innerHTML = "";
  }

  // Visualizer
  els.visualizerArea.innerHTML =
    fmt.media === "vinyl" ? renderVinylVisualizer(analysis) : renderCassetteVisualizer(analysis);

  // Per-side interactive sequencer
  renderSidesSequencer(analysis);
}

// Track manipulation helpers
function moveTrackWithinSide(trackId, delta) {
  const track = state.tracks.find((t) => t.id === trackId);
  if (!track) return;
  const sideIds = state.tracks.filter((t) => t.side === track.side).map((t) => t.id);
  const pos = sideIds.indexOf(trackId);
  const nextPos = pos + delta;
  if (nextPos < 0 || nextPos >= sideIds.length) return;

  const swapId = sideIds[nextPos];
  const idxA = state.tracks.findIndex((t) => t.id === trackId);
  const idxB = state.tracks.findIndex((t) => t.id === swapId);
  [state.tracks[idxA], state.tracks[idxB]] = [state.tracks[idxB], state.tracks[idxA]];
  renderAll();
}

function setTrackSide(trackId, newSide) {
  const idx = state.tracks.findIndex((t) => t.id === trackId);
  if (idx < 0) return;
  if (state.tracks[idx].side === newSide) return;
  const [item] = state.tracks.splice(idx, 1);
  item.side = newSide;
  state.tracks.push(item);
  renderAll();
}

function reorderDraggedTrack(dragId, targetId, targetSide) {
  if (!dragId || dragId === targetId) return;
  const fromIdx = state.tracks.findIndex((t) => t.id === dragId);
  if (fromIdx < 0) return;
  const [moved] = state.tracks.splice(fromIdx, 1);
  moved.side = targetSide;

  if (targetId) {
    const toIdx = state.tracks.findIndex((t) => t.id === targetId);
    if (toIdx >= 0) {
      state.tracks.splice(toIdx, 0, moved);
    } else {
      state.tracks.push(moved);
    }
  } else {
    state.tracks.push(moved);
  }
  renderAll();
}

function runAutoBalance() {
  if (state.tracks.length === 0) return;
  // Preserve side-by-side album listening order (A tracks, then B, then C, then D)
  const fmt = getFormat(state.formatId);
  const ordered = [];
  for (const s of fmt.sides) {
    for (const t of state.tracks) {
      if (t.side === s) ordered.push(t);
    }
  }
  for (const t of state.tracks) {
    if (!fmt.sides.includes(t.side)) ordered.push(t);
  }
  const split = suggestSideSplits(ordered, state.formatId, { defaultGapSec: state.defaultGapSec });
  state.tracks = split.tracks;
  renderAll();
}

function importFromTextarea(replace) {
  const parsed = parseTracklistText(els.tracklistInput.value);
  if (parsed.length === 0) {
    alert("Could not find tracks with durations (e.g. '01. Song Title - 3:42').");
    return;
  }
  const fmt = getFormat(state.formatId);
  const hasExplicitSides = parsed.some((p) => Boolean(p.side));
  const created = parsed.map((p) =>
    makeTrack({
      title: p.title,
      durationSec: p.durationSec,
      side: p.side && fmt.sides.includes(p.side) ? p.side : fmt.sides[0],
      isrc: p.isrc || "",
    })
  );

  if (replace) {
    state.tracks = created;
    if (!hasExplicitSides && created.length >= 2) {
      runAutoBalance();
      return;
    }
  } else {
    state.tracks.push(...created);
  }
  renderAll();
}

async function handleWavFiles(fileList) {
  const files = Array.from(fileList || []).filter((f) => /\.wav$|\.bwf$/i.test(f.name) || f.type.includes("wav"));
  if (files.length === 0) {
    alert("Please drop or select uncompressed WAV files (.wav or .bwf).");
    return;
  }
  // Sort by filename cleanly (natural numeric sort for 01_, 02_, ...)
  files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));

  els.progressBox.hidden = false;
  els.progressFill.style.width = "0%";
  const wasEmpty = state.tracks.length === 0;
  const errors = [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    els.progressLabel.textContent = `Scanning ${i + 1}/${files.length}: ${file.name}`;
    try {
      const risk = await analyzeWavAudioRisk(file, {
        onProgress: (frac) => {
          const overall = ((i + frac) / files.length) * 100;
          els.progressPct.textContent = `${Math.round(overall)}%`;
          els.progressFill.style.width = `${overall.toFixed(1)}%`;
        },
      });
      state.tracks.push(
        makeTrack({
          title: cleanFileNameToTitle(file.name),
          durationSec: risk.durationSec,
          side: getFormat(state.formatId).sides[0],
          fileName: file.name,
          audioRisk: risk,
        })
      );
    } catch (err) {
      errors.push(`${file.name}: ${err.message}`);
    }
  }

  els.progressBox.hidden = true;
  if (wasEmpty && state.tracks.length >= 2) {
    runAutoBalance();
  } else {
    renderAll();
  }

  if (errors.length > 0) {
    alert(`Some files could not be scanned:\n${errors.join("\n")}`);
  }
}

function downloadFile(content, fileName, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function getExportBaseName() {
  const slug = [state.meta.artist, state.meta.title]
    .filter(Boolean)
    .join("-")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return slug ? `${slug}-cue-sheet` : `vinyl-side-cue-sheet`;
}

// Event bindings
els.mediaBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    const nextMedia = btn.dataset.media;
    if (nextMedia === state.media) return;
    state.media = nextMedia;
    state.formatId = nextMedia === "vinyl" ? "12-33" : "cassette-c46";
    // Re-clamp tracks on C/D back to valid sides when switching from 2xLP
    const valid = getFormat(state.formatId).sides;
    state.tracks.forEach((t) => {
      if (!valid.includes(t.side)) t.side = valid[valid.length - 1];
    });
    renderAll();
  });
});

els.formatButtons.addEventListener("click", (e) => {
  const btn = e.target.closest(".fmt-btn");
  if (!btn) return;
  const nextId = btn.dataset.format;
  if (!nextId || nextId === state.formatId) return;
  const prevSides = getFormat(state.formatId).sides.length;
  state.formatId = nextId;
  const nextSides = getFormat(nextId).sides;
  if (nextSides.length > prevSides && state.tracks.length >= nextSides.length) {
    runAutoBalance();
  } else {
    state.tracks.forEach((t) => {
      if (!nextSides.includes(t.side)) t.side = nextSides[nextSides.length - 1];
    });
    renderAll();
  }
});

els.loadSampleBtn.addEventListener("click", () => {
  els.tracklistInput.value = SAMPLE_TRACKLIST;
  importFromTextarea(true);
});

els.importTextBtn.addEventListener("click", () => importFromTextarea(true));
els.appendTextBtn.addEventListener("click", () => importFromTextarea(false));

els.pickWavsBtn.addEventListener("click", () => els.wavInput.click());
els.wavInput.addEventListener("change", () => {
  handleWavFiles(els.wavInput.files);
  els.wavInput.value = "";
});

els.dropzone.addEventListener("dragover", (e) => {
  e.preventDefault();
  els.dropzone.classList.add("is-dragover");
});
els.dropzone.addEventListener("dragleave", () => els.dropzone.classList.remove("is-dragover"));
els.dropzone.addEventListener("drop", (e) => {
  e.preventDefault();
  els.dropzone.classList.remove("is-dragover");
  handleWavFiles(e.dataTransfer?.files);
});

els.quickAddForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const title = els.addTitle.value.trim();
  const durSec = parseDuration(els.addDur.value);
  if (!title || durSec === null || durSec <= 0) {
    els.addDur.focus();
    return;
  }
  state.tracks.push(
    makeTrack({
      title,
      durationSec: durSec,
      side: els.addSide.value || "A",
    })
  );
  els.addTitle.value = "";
  els.addDur.value = "";
  els.addTitle.focus();
  renderAll();
});

els.metaArtist.addEventListener("input", () => {
  state.meta.artist = els.metaArtist.value.trim();
});
els.metaTitle.addEventListener("input", () => {
  state.meta.title = els.metaTitle.value.trim();
});
els.metaCat.addEventListener("input", () => {
  state.meta.catalogNumber = els.metaCat.value.trim();
});
els.metaGap.addEventListener("change", () => {
  const val = Number(els.metaGap.value);
  state.defaultGapSec = Number.isFinite(val) && val >= 0 ? Math.min(15, val) : 2;
  els.metaGap.value = String(state.defaultGapSec);
  renderAll();
});

els.autobalanceBtn.addEventListener("click", runAutoBalance);

els.switch2xLpBtn.addEventListener("click", () => {
  const target = els.switch2xLpBtn.dataset.targetFormat;
  if (!target) return;
  state.media = "vinyl";
  state.formatId = target;
  runAutoBalance();
});

els.clearBtn.addEventListener("click", () => {
  state.tracks = [];
  els.tracklistInput.value = "";
  renderAll();
});

// Delegated interactions inside the sequencer tables
els.sidesStack.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-action]");
  if (!btn) return;
  const { action, id, side } = btn.dataset;
  if (action === "move-up") moveTrackWithinSide(id, -1);
  else if (action === "move-down") moveTrackWithinSide(id, 1);
  else if (action === "set-side") setTrackSide(id, side);
  else if (action === "delete") {
    state.tracks = state.tracks.filter((t) => t.id !== id);
    renderAll();
  }
});

els.sidesStack.addEventListener("change", (e) => {
  const input = e.target.closest("input[data-field]");
  if (!input) return;
  const track = state.tracks.find((t) => t.id === input.dataset.id);
  if (!track) return;
  const field = input.dataset.field;
  if (field === "title") {
    track.title = input.value.trim() || track.title;
  } else if (field === "duration") {
    const parsed = parseDuration(input.value);
    if (parsed !== null && parsed > 0) {
      track.durationSec = parsed;
    }
  } else if (field === "gap") {
    const g = Number(input.value);
    track.gapAfterSec = Number.isFinite(g) && g >= 0 ? Math.min(15, g) : state.defaultGapSec;
  } else if (field === "isrc") {
    track.isrc = input.value.trim().toUpperCase().replace(/\s+/g, "");
  }
  renderAll();
});

// HTML5 Drag & Drop across and within sides
els.sidesStack.addEventListener("dragstart", (e) => {
  const row = e.target.closest("tr[data-track-id]");
  if (!row) return;
  state.dragTrackId = row.dataset.trackId;
  row.classList.add("is-dragging");
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", state.dragTrackId);
});

els.sidesStack.addEventListener("dragend", () => {
  state.dragTrackId = null;
  els.sidesStack.querySelectorAll(".is-dragging, .drag-over, .is-drop-target").forEach((el) => {
    el.classList.remove("is-dragging", "drag-over", "is-drop-target");
  });
});

els.sidesStack.addEventListener("dragover", (e) => {
  if (!state.dragTrackId) return;
  e.preventDefault();
  const row = e.target.closest("tr[data-track-id]");
  const panel = e.target.closest(".side-panel[data-drop-side]");
  els.sidesStack.querySelectorAll(".drag-over, .is-drop-target").forEach((el) => {
    el.classList.remove("drag-over", "is-drop-target");
  });
  if (row) row.classList.add("drag-over");
  if (panel) panel.classList.add("is-drop-target");
});

els.sidesStack.addEventListener("drop", (e) => {
  if (!state.dragTrackId) return;
  e.preventDefault();
  const row = e.target.closest("tr[data-track-id]");
  const panel = e.target.closest(".side-panel[data-drop-side]");
  if (!panel) return;
  const targetSide = panel.dataset.dropSide;
  const targetId = row ? row.dataset.trackId : null;
  reorderDraggedTrack(state.dragTrackId, targetId, targetSide);
});

// Cue sheet export buttons
els.copyTxtBtn.addEventListener("click", async () => {
  const text = exportCueSheetText(getCurrentAnalysis(), state.meta);
  try {
    await navigator.clipboard.writeText(text);
    const orig = els.copyTxtBtn.textContent;
    els.copyTxtBtn.textContent = "Copied!";
    setTimeout(() => {
      els.copyTxtBtn.textContent = orig;
    }, 1800);
  } catch {
    downloadFile(text, `${getExportBaseName()}.txt`, "text/plain;charset=utf-8");
  }
});

els.dlCsvBtn.addEventListener("click", () => {
  const csv = exportCueSheetCsv(getCurrentAnalysis(), state.meta);
  downloadFile(csv, `${getExportBaseName()}.csv`, "text/csv;charset=utf-8");
});

els.dlMdBtn.addEventListener("click", () => {
  const md = exportCueSheetMarkdown(getCurrentAnalysis(), state.meta);
  downloadFile(md, `${getExportBaseName()}.md`, "text/markdown;charset=utf-8");
});

els.dlTxtBtn.addEventListener("click", () => {
  const txt = exportCueSheetText(getCurrentAnalysis(), state.meta);
  downloadFile(txt, `${getExportBaseName()}.txt`, "text/plain;charset=utf-8");
});

// Initial load: populate sample LP so the groove visualizer is immediately live and interactive
els.tracklistInput.value = SAMPLE_TRACKLIST;
importFromTextarea(true);
