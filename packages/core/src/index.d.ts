export type MediaType = "vinyl" | "cassette";

export type FormatId =
  | "12-33"
  | "2xlp-12-33"
  | "12-45"
  | "2xlp-12-45"
  | "10-33"
  | "10-45"
  | "7-45"
  | "7-33"
  | "cassette-c30"
  | "cassette-c46"
  | "cassette-c60"
  | "cassette-c90";

export type SideId = "A" | "B" | "C" | "D";

export type SideStatus = "empty" | "optimal" | "standard" | "tight" | "over";

export type WarningSeverity = "info" | "warn" | "fail";

export interface FormatDefinition {
  readonly id: FormatId;
  readonly media: MediaType;
  readonly name: string;
  readonly shortName: string;
  readonly sizeInches?: number;
  readonly tapeLengthMin?: number;
  readonly tapeSpeedMmPerSec?: number;
  readonly rpm: number | null;
  readonly rpmLabel: string;
  readonly discs: number;
  readonly sides: readonly SideId[];
  readonly discRadiusMm?: number;
  readonly outerGrooveMm?: number;
  readonly innerGrooveMm?: number;
  readonly labelRadiusMm?: number;
  readonly innerDangerRadiusMm?: number;
  readonly innerDangerVelocityMmPerSec?: number;
  readonly optimalSec: number;
  readonly standardSec: number;
  readonly maxSec: number;
  readonly defaultGapSec: number;
  readonly balanceWarnDiffSec: number;
  readonly notes: string;
}

export interface SubBassAnalysis {
  cutoffHz: number;
  status: "mono" | "pass" | "warn" | "fail";
  lowRmsDb: number;
  correlation: number;
  minWindowCorrelation: number;
  stereoWidthPct: number;
}

export interface SibilanceAnalysis {
  bandHz: [number, number];
  level: "low" | "moderate" | "high";
  ratioDb: number;
  peakWindowRatioDb: number;
  hfRmsDb: number;
}

export interface WavHeaderInfo {
  container: "RIFF" | "RF64";
  audioFormat: number;
  formatName: string;
  channels: number;
  sampleRate: number;
  bitDepth: number;
  blockAlign: number;
  byteRate: number;
  dataOffset: number;
  dataSize: number;
  totalFrames: number;
  durationSec: number;
  fileSize: number;
}

export interface AudioRiskAnalysis {
  header: WavHeaderInfo;
  durationSec: number;
  sampleRate: number;
  bitDepth: number;
  channels: number;
  peakDb: number;
  rmsDb: number;
  subBass: SubBassAnalysis;
  sibilance: SibilanceAnalysis;
}

export interface TrackInput {
  id?: string;
  title: string;
  durationSec: number;
  side?: SideId;
  gapAfterSec?: number;
  isrc?: string;
  fileName?: string;
  audioRisk?: AudioRiskAnalysis | null;
}

export interface GrooveGeometry {
  startRadiusMm: number;
  endRadiusMm: number;
  midRadiusMm: number;
  startVelocityMmPerSec: number;
  endVelocityMmPerSec: number;
  midVelocityMmPerSec: number;
  velocityDropPct: number;
  inInnerZone: boolean;
}

export interface PlannerWarning {
  code: string;
  severity: WarningSeverity;
  side?: SideId;
  trackId?: string;
  title: string;
  detail: string;
  fix: string;
}

export interface AnalyzedTrack extends TrackInput {
  id: string;
  side: SideId;
  positionOnSide: number;
  gapAfterSec: number;
  startSec: number;
  endSec: number;
  groove: GrooveGeometry | null;
  warnings: PlannerWarning[];
}

export interface SideAnalysis {
  side: SideId;
  tracks: AnalyzedTrack[];
  trackCount: number;
  audioSec: number;
  gapTotalSec: number;
  totalSec: number;
  remainingToOptimalSec: number;
  remainingToStandardSec: number;
  remainingToMaxSec: number;
  fillPctOfMax: number;
  status: SideStatus;
  usedRadialFraction: number;
  outerVelocityMmPerSec: number | null;
  endRadiusMm: number | null;
  endVelocityMmPerSec: number | null;
  estimatedCutLevelDb: number;
  warnings: PlannerWarning[];
}

export interface RecommendedCassetteShell {
  customLabel: string;
  perSideSec: number;
  deadTailSec: number;
  fitsSelectedShell: boolean;
}

export interface ReleaseAnalysis {
  format: FormatDefinition;
  sides: SideAnalysis[];
  totalTracks: number;
  totalAudioSec: number;
  totalSec: number;
  totalOptimalSec: number;
  totalCapacitySec: number;
  sideImbalanceSec: number;
  recommendedCassetteShell: RecommendedCassetteShell | null;
  suggestedFormatId: FormatId | null;
  overallStatus: "empty" | "pass" | "warn" | "fail";
  warnings: PlannerWarning[];
}

export interface SideSplitSuggestion {
  tracks: TrackInput[];
  sides: Record<string, TrackInput[]>;
  analysis: ReleaseAnalysis;
  fitsFormat: boolean;
}

export interface CueSheetMetadata {
  artist?: string;
  title?: string;
  catalogNumber?: string;
  date?: string;
  engineerNotes?: string;
}

export declare const FORMATS: Readonly<Record<FormatId, FormatDefinition>>;
export declare const FORMAT_LIST: readonly FormatDefinition[];
export declare const VINYL_FORMATS: readonly FormatDefinition[];
export declare const CASSETTE_FORMATS: readonly FormatDefinition[];

export declare function getFormat(formatId: FormatId | string): FormatDefinition;

export declare function formatDuration(seconds: number, options?: { showTenths?: boolean }): string;
export declare function parseDuration(input: string | number): number | null;
export declare function parseTracklistText(text: string): TrackInput[];

export declare function linearVelocityMmPerSec(radiusMm: number, rpm: number): number;
export declare function computeUsedRadialFraction(totalSec: number, format: FormatDefinition): number;
export declare function estimateCutLevelDb(totalSec: number, format: FormatDefinition): number;
export declare function classifySideStatus(totalSec: number, format: FormatDefinition): SideStatus;

export declare function analyzeSide(
  sideId: SideId,
  tracks: TrackInput[],
  formatOrId: FormatId | FormatDefinition,
  options?: { defaultGapSec?: number }
): SideAnalysis;

export declare function analyzeRelease(
  tracks: TrackInput[],
  formatId: FormatId | string,
  options?: { defaultGapSec?: number }
): ReleaseAnalysis;

export declare function suggestSideSplits(
  tracks: TrackInput[],
  formatId: FormatId | string,
  options?: { defaultGapSec?: number }
): SideSplitSuggestion;

export declare function parseWavHeader(input: Blob | ArrayBuffer | ArrayBufferView): Promise<WavHeaderInfo>;

export declare function analyzeWavAudioRisk(
  input: Blob | ArrayBuffer | ArrayBufferView,
  options?: { chunkBytes?: number; onProgress?: (fraction: number) => void }
): Promise<AudioRiskAnalysis>;

export declare function exportCueSheetCsv(analysis: ReleaseAnalysis, meta?: CueSheetMetadata): string;
export declare function exportCueSheetMarkdown(analysis: ReleaseAnalysis, meta?: CueSheetMetadata): string;
export declare function exportCueSheetText(analysis: ReleaseAnalysis, meta?: CueSheetMetadata): string;
