# Vinyl & Cassette Side Planner (`@tapetown-audio/vinyl-side-planner`)

A 12-inch side at 33 1/3 RPM cuts well up to about 18 minutes, and most plants accept up to about 22. Vinyl & Cassette Side Planner splits your tracklist into sides and shows where each one lands, from a 7-inch single to a double LP or a tape. Use it at [vinylplanner.tapetownstudio.com](https://vinylplanner.tapetownstudio.com/).

Zero-dependency JavaScript/TypeScript library and browser-local web application for planning vinyl (12", 10", 7", 33 1/3 RPM, 45 RPM, 1xLP, 2xLP) and cassette (C30, C46, C60, C90) album sides before mastering and pressing.

- **Web App:** `https://vinylplanner.tapetownstudio.com/` (100% browser-local, zero uploads, zero accounts, zero tracking)
- **Library:** `@tapetown-audio/vinyl-side-planner` (`packages/core/`). Not published on npm: clone the repository to use it.
- **License:** MIT

## What It Solves

Independent bands and labels hit the same physical format traps right before vinyl mastering or lacquer cutting:

1. **Overstuffed vinyl sides:** Pushing a 12" 33 1/3 RPM side past 22 minutes forces tighter groove pitch, quieter playback level, and higher surface noise.
2. **Unbalanced sides:** A 14-minute Side A paired with a 23-minute Side B forces level compromises on vinyl and leaves minutes of blank tape silence on cassette.
3. **Inner-groove distortion:** Linear groove velocity on a 12" 33 1/3 LP drops from ~510 mm/s at the outer edge to ~211 mm/s near the center label. Placing bright, sibilant, or cymbal-heavy tracks last on a long side triggers harsh distortion on home turntables.
4. **Wide or out-of-phase sub-bass:** Heavy L-R difference below 150 Hz creates vertical groove excursion that eats disc space and can cause styli to skip.

## Features

- **Side limits:** The maximum per side is what most plants accept: 22:00 for a 12-inch at 33 1/3 and 12:00 at 45, 12:00 and 8:00 for a 10-inch, 6:00 and 4:30 for a 7-inch. The plant's own limit decides. Sources are in `packages/core/src/formats.js`.
- **Format Budgets:** IEC 60098 vinyl dimensions (`12-33`, `2xlp-12-33`, `12-45`, `2xlp-12-45`, `10-33`, `10-45`, `7-45`, `7-33`) and IEC 60094 cassette shells (`cassette-c30`, `cassette-c46`, `cassette-c60`, `cassette-c90`).
- **Radial Groove Velocity Model:** Computes per-track start/end radius (mm), outer-to-inner linear speed (mm/s), inner-groove danger zone flag, and estimated relative cut-level trim (dB).
- **Contiguous Album Auto-Balancer:** Splits a tracklist across 2 or 4 sides while keeping track order intact and factoring in inner-groove sibilance as a tie-breaker.
- **Browser-Local Streaming WAV Risk Scanner:** Reads 16-bit PCM, 24-bit PCM, 32-bit int PCM, and 32-bit float WAV files (including BWF and RF64) in chunked slices without uploading audio:
  - Auto-reads exact duration, sample rate, bit depth, and channels.
  - Runs a 4th-order 150 Hz low-pass filter to measure sub-bass stereo phase correlation, worst 1-second window correlation, and L-R vertical width percentage.
  - Runs a 5-10 kHz bandpass filter to score high-frequency / sibilance density and flag bright tracks placed in the inner groove.
- **Lacquer Cutting & Mastering Cue Sheets:** Exports clean RFC 4180 CSV, Markdown, and plain-text cue sheets with side totals, inter-track gaps, groove speed readouts, audio risk warnings, and ISRC slots.

## Quick Start (Library)

```js
import {
  parseTracklistText,
  suggestSideSplits,
  analyzeWavAudioRisk,
  exportCueSheetMarkdown,
} from "@tapetown-audio/vinyl-side-planner";

const tracks = parseTracklistText(`
  01. Opening Song - 3:48
  02. Second Track - 4:12
  03. Third Track - 3:55
  04. Closing Ballad - 4:30
`);

const plan = suggestSideSplits(tracks, "12-33", { defaultGapSec: 2 });
console.log(plan.analysis.overallStatus);
console.log(exportCueSheetMarkdown(plan.analysis, { artist: "Band Name", title: "Album Title" }));

// Optional local WAV scan (File/Blob in browser or Uint8Array/Buffer in Node.js)
// const risk = await analyzeWavAudioRisk(wavFile);
```

## Development & Tests

```sh
# Run unit test suite (Node.js built-in test runner, zero dependencies)
npm test

# Sync packages/core/src ESM modules into site/public/core/
npm run build

# Local preview at http://127.0.0.1:8789
npm run dev
```

## About Tapetown Studio

Built and maintained by [Tapetown Studio](https://www.tapetownstudio.com/): mix studio in central Aarhus (open and operating), recording studio on Djursland, and building [The Reserve](https://thereserve.dk/) at Friland on Djursland inside Mols Bjerge National Park (about 30 minutes from Aarhus, under 10 minutes from Aarhus Airport), opening in 2027.

Mastering at Tapetown Studio is handled in-house (Gustav Scheel), and with Emil Thomsen at ET Mastering ([tapetownstudio.com/online-mastering](https://www.tapetownstudio.com/online-mastering)).

- **Rasmus Bredvig** - producer and mixing engineer ([tapetownstudio.com/rasmus-bredvig](https://www.tapetownstudio.com/rasmus-bredvig), [ORCID](https://orcid.org/0009-0009-3449-3097))
- **Gustav Scheel** - mixing and mastering engineer ([tapetownstudio.com/gustav-scheel](https://www.tapetownstudio.com/gustav-scheel))

Related free resources from Tapetown Studio:
- [Vinyl Pressing Plant Directory](https://vinylpressing.tapetownstudio.com/)
- [Cassette Duplication Directory](https://cassetteduplication.tapetownstudio.com/)
- [Multitrack & Master Pre-Flight Checker](https://prep.tapetownstudio.com/)
- [Indie Record Labels Directory](https://indielabels.tapetownstudio.com/)
- [Tapetown Sessions Archive](https://sessions.tapetownstudio.com/)
