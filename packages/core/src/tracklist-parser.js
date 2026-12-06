/**
 * Tracklist text parser and duration formatting utilities.
 */

/**
 * Format seconds as mm:ss (or h:mm:ss if >= 1 hour).
 * @param {number} seconds
 * @param {{ showTenths?: boolean }} [options]
 * @returns {string}
 */
export function formatDuration(seconds, options = {}) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const showTenths = Boolean(options.showTenths);
  if (showTenths) {
    const rounded = Math.round(seconds * 10) / 10;
    const mins = Math.floor(rounded / 60);
    const secs = rounded - mins * 60;
    const whole = Math.floor(secs);
    const tenths = Math.round((secs - whole) * 10);
    if (tenths === 10) {
      return formatDuration(mins * 60 + whole + 1, { showTenths: true });
    }
    return `${mins}:${String(whole).padStart(2, "0")}.${tenths}`;
  }
  const totalSec = Math.round(seconds);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

/**
 * Parse a duration string like "3:42", "03:42.5", "1:02:15", or "225" (seconds).
 * Returns seconds as a number, or null if invalid.
 * @param {string|number} input
 * @returns {number|null}
 */
export function parseDuration(input) {
  if (typeof input === "number") {
    return Number.isFinite(input) && input >= 0 ? input : null;
  }
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  // h:mm:ss(.fff)
  const hms = trimmed.match(/^(\d{1,2}):([0-5]\d):([0-5]\d(?:\.\d+)?)$/);
  if (hms) {
    return Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3]);
  }

  // mm:ss(.fff)
  const ms = trimmed.match(/^(\d{1,3}):([0-5]\d(?:\.\d+)?)$/);
  if (ms) {
    return Number(ms[1]) * 60 + Number(ms[2]);
  }

  // "3m 42s" or "3m42s"
  const human = trimmed.match(/^(\d{1,3})\s*m(?:in)?(?:\s*(\d{1,2}(?:\.\d+)?)\s*s(?:ec)?)?$/i);
  if (human) {
    return Number(human[1]) * 60 + (human[2] ? Number(human[2]) : 0);
  }

  // Plain seconds e.g. "215" or "215.5s"
  const secOnly = trimmed.match(/^(\d+(?:\.\d+)?)\s*s?$/i);
  if (secOnly) {
    return Number(secOnly[1]);
  }

  return null;
}

/**
 * Parse a pasted multi-line tracklist into structured tracks.
 * Supports lines like:
 *   "01. Opening Song - 3:42"
 *   "2) Second Track (04:15)"
 *   "3:18 Third Track"
 *   "Fourth Track\t05:01\tDKAA12600004"
 *   "Side A" / "Side B" headers (assigns side automatically)
 *
 * @param {string} text
 * @returns {Array<{ title: string, durationSec: number, side?: string, isrc?: string }>}
 */
export function parseTracklistText(text) {
  if (typeof text !== "string" || !text.trim()) return [];
  const lines = text.split(/\r?\n/);
  const tracks = [];
  let currentSide = undefined;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Detect "Side A", "SIDE B:", "--- Side C ---" headers
    const sideHeader = line.match(/^(?:[-=#*\s]*)(?:side|disc\s*\d+\s*side)\s*([A-D])(?:\s*[:\-].*)?$/i);
    if (sideHeader) {
      currentSide = sideHeader[1].toUpperCase();
      continue;
    }

    // Optional ISRC code anywhere on the line (e.g. DKAA12600001 or DK-AA1-26-00001)
    let working = line;
    let isrc = undefined;
    const isrcMatch = working.match(/\b([A-Z]{2}-?[A-Z0-9]{3}-?\d{2}-?\d{5})\b/);
    if (isrcMatch) {
      isrc = isrcMatch[1].replace(/-/g, "");
      working = working.replace(isrcMatch[0], " ").trim();
    }

    // Check duration at the end: "... 3:42", "... (3:42)", "... [03:42]", "... - 3:42", "...\t3:42"
    let durationSec = null;
    let title = "";

    const endMatch = working.match(/^(.*?)[\s,\t|;\-–—]*[\(\[]?(\d{1,2}:[0-5]\d(?::[0-5]\d)?(?:\.\d+)?)[\)\]]?\s*$/);
    const startMatch = !endMatch
      ? working.match(/^[\(\[]?(\d{1,2}:[0-5]\d(?::[0-5]\d)?(?:\.\d+)?)[\)\]]?[\s,\t|;\-–—]+(.*)$/)
      : null;

    if (endMatch) {
      title = endMatch[1].trim();
      durationSec = parseDuration(endMatch[2]);
    } else if (startMatch) {
      durationSec = parseDuration(startMatch[1]);
      title = startMatch[2].trim();
    } else {
      continue;
    }

    if (durationSec === null || durationSec <= 0) continue;

    // Strip leading track numbers like "01.", "1)", "A1 - ", "B02."
    const sidePrefix = title.match(/^([A-D])(\d{1,2})[\.\)\-:\s]+(.*)$/i);
    let trackSide = currentSide;
    if (sidePrefix) {
      trackSide = sidePrefix[1].toUpperCase();
      title = sidePrefix[3].trim();
    } else {
      title = title.replace(/^\d{1,2}[\.\)\-:\s]+/, "").trim();
    }

    // Clean trailing separators
    title = title.replace(/[\s\-–—|,;:]+$/, "").trim();
    if (!title) {
      title = `Track ${tracks.length + 1}`;
    }

    const track = { title, durationSec };
    if (trackSide) track.side = trackSide;
    if (isrc) track.isrc = isrc;
    tracks.push(track);
  }

  return tracks;
}
