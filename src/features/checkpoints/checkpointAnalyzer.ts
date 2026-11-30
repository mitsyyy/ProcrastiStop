import {
  isNativeVisionAvailable,
  type LiveVisionFrameEvent,
  type MLKitImageLabel,
  runOnDeviceImageLabeling,
  type Vision3DDetection,
} from '@/services/native/focusVisionBridge';
import type { CheckpointTargetItem } from '@/types/task';

export interface CheckpointItemOption {
  key: CheckpointTargetItem;
  label: string;
  shortLabel: string;
  promptHint: string;
  detectorClasses: readonly string[];
  fineSynonyms: readonly string[];
  minAspectRatio: number;
  maxAspectRatio: number;
  minAreaRatio: number;
  minSpineStructure: number;
}

export const CHECKPOINT_ITEM_OPTIONS: readonly CheckpointItemOption[] = [
  {
    key: 'book',
    label: 'Book / Textbook',
    shortLabel: 'Book',
    promptHint:
      'Hover over your physical book, open pages, or textbook cover inside the brackets.',
    detectorClasses: ['book'],
    fineSynonyms: [
      'book',
      'textbook',
      'notebook',
      'publication',
      'novel',
      'magazine',
      'comics',
      'comic book',
      'fiction',
      'paperback',
      'hardcover',
      'journal',
      'diary',
      'manual',
      'binder',
      'dictionary',
      'encyclopedia',
      'literature',
    ],
    minAspectRatio: 0.3,
    maxAspectRatio: 2.8,
    minAreaRatio: 0.05,
    minSpineStructure: 0.16,
  },
  {
    key: 'laptop',
    label: 'Laptop / Computer',
    shortLabel: 'Laptop',
    promptHint: 'Hover the camera over your laptop, computer keyboard, or monitor screen.',
    detectorClasses: ['laptop', 'tv', 'keyboard'],
    fineSynonyms: [
      'laptop',
      'computer',
      'personal computer',
      'netbook',
      'monitor',
      'computer monitor',
      'display device',
      'flat panel display',
      'led display',
      'desktop',
      'computer hardware',
      'computer keyboard',
      'keyboard',
      'space bar',
      'touchpad',
      'office equipment',
      'electronic device',
      'electronics',
      'multimedia',
      'television',
    ],
    minAspectRatio: 0.35,
    maxAspectRatio: 3.4,
    minAreaRatio: 0.05,
    minSpineStructure: 0.15,
  },
  {
    key: 'notebook',
    label: 'Notebook / Paper',
    shortLabel: 'Notebook',
    promptHint:
      'Hover over your physical notebook, study paper, binder, or journal inside the brackets.',
    detectorClasses: ['book'],
    fineSynonyms: [
      'notebook',
      'notepad',
      'sketchbook',
      'diary',
      'journal',
      'book',
      'textbook',
      'binder',
      'publication',
      'paper',
      'paper product',
      'document',
      'handwriting',
      'stationery',
    ],
    minAspectRatio: 0.3,
    maxAspectRatio: 2.8,
    minAreaRatio: 0.05,
    minSpineStructure: 0.15,
  },
  {
    key: 'pen',
    label: 'Pen / Pencil',
    shortLabel: 'Pen',
    promptHint: 'Hover over your pen, pencil, marker, or stylus inside the guide brackets.',
    detectorClasses: ['pen', 'pencil', 'toothbrush', 'scissors'],
    fineSynonyms: [
      'pen',
      'pencil',
      'ballpoint',
      'writing implement',
      'marker',
      'highlighter',
      'stylus',
      'fountain pen',
      'office supplies',
      'stationery',
    ],
    minAspectRatio: 0.05,
    maxAspectRatio: 12.0,
    minAreaRatio: 0.015,
    minSpineStructure: 0.14,
  },
  {
    key: 'keyboard',
    label: 'Keyboard',
    shortLabel: 'Keyboard',
    promptHint: 'Hover over your computer or laptop keyboard inside the guide brackets.',
    detectorClasses: ['keyboard', 'laptop'],
    fineSynonyms: [
      'keyboard',
      'computer keyboard',
      'space bar',
      'laptop',
      'input device',
      'computer hardware',
      'office equipment',
      'electronic device',
    ],
    minAspectRatio: 0.35,
    maxAspectRatio: 5.0,
    minAreaRatio: 0.05,
    minSpineStructure: 0.15,
  },
  {
    key: 'workspace',
    label: 'Desk / Study Workspace',
    shortLabel: 'Workspace',
    promptHint: 'Hover over your study desk with your laptop, books, keyboard, or monitor.',
    detectorClasses: ['laptop', 'book', 'keyboard', 'tv', 'dining table', 'mouse'],
    fineSynonyms: [
      'desk',
      'table',
      'office',
      'workspace',
      'laptop',
      'computer',
      'book',
      'notebook',
      'keyboard',
      'space bar',
      'monitor',
      'display device',
      'office supplies',
      'office equipment',
    ],
    minAspectRatio: 0.22,
    maxAspectRatio: 4.2,
    minAreaRatio: 0.05,
    minSpineStructure: 0.15,
  },
] as const;

export function getCheckpointItemOption(
  item?: CheckpointTargetItem | string | null,
): CheckpointItemOption {
  const normalized = typeof item === 'string' ? item.trim().toLowerCase() : '';
  return (
    CHECKPOINT_ITEM_OPTIONS.find((opt) => opt.key === normalized) ?? CHECKPOINT_ITEM_OPTIONS[0]
  );
}

export interface CheckpointDetectionAnalysis {
  detectedObjects: string[];
  rawLabels: MLKitImageLabel[];
  matchedObjects: string[];
  targetItem: CheckpointTargetItem;
  verificationResult: 'passed' | 'failed';
  confidence: number;
  headline: string;
  guidance: string;
  usedNativeVision: boolean;
}

export interface LiveFrameEvaluation {
  matched: boolean;
  confidence: number;
  matchedObjects: string[];
  topLabels: MLKitImageLabel[];
  ocrMatched: boolean;
  ocrSnippet: string;
  statusMessage: string;
  hardRejected?: boolean;
}

/**
 * Calibrated confidence threshold for 80-class int8 EfficientDet-Lite2 focal-loss outputs
 * (real books, laptops, monitors, and keyboards score 0.28–0.75 in COCO EfficientDet-Lite2).
 */
const MIN_MEDIAPIPE_3D_SCORE = 0.28;

/**
 * Direct ML Kit fine-classification threshold for explicit target object classes.
 */
const MIN_FINE_CLASS_CONFIDENCE = 0.45;

/**
 * Hard packaging, containers, cards, and phone spoof labels that must NEVER pass as a Book or Laptop.
 * Note: Human hand/finger/thumb/skin are intentionally NOT rejected so users can hold their open book or pen!
 */
const HARD_PACKAGING_AND_SPOOF_LABELS: readonly string[] = [
  'box',
  'cardboard',
  'carton',
  'packaging',
  'package',
  'wrapper',
  'packet',
  'plastic bag',
  'bag',
  'handbag',
  'backpack',
  'suitcase',
  'bottle',
  'cup',
  'mug',
  'can',
  'tin can',
  'bowl',
  'snack',
  'food',
  'fast food',
  'drink',
  'beverage',
  'cosmetics',
  'cell phone',
  'mobile phone',
  'smartphone',
  'telephony',
  'receipt',
  'business card',
  'credit card',
  'identity document',
  'banknote',
  'cash',
  'money',
  'ticket',
];

const PHONE_SPOOF_LABELS: readonly string[] = [
  'cell phone',
  'mobile phone',
  'smartphone',
  'telephony',
];

/**
 * Background cloth / bedding / room labels (rejected only when NO real target object is detected
 * inside the inner core — e.g. pointing the camera at an empty bedsheet, jeans, or pillow).
 */
const SOFT_BACKGROUND_REJECT_LABELS: readonly string[] = [
  'jeans',
  'denim',
  'trousers',
  'pants',
  'tire',
  'wheel',
  'automotive tire',
  'pillow',
  'cushion',
  'textile',
  'wool',
  'bedding',
  'bed',
  'bedsheet',
  'linens',
  'linen',
  'blanket',
  'duvet',
  'quilt',
  'mattress',
  'fabric',
  'cloth',
  'clothing',
  'apparel',
  'shirt',
  't-shirt',
  'sweater',
  'curtain',
  'carpet',
  'rug',
  'towel',
  'plush',
  'teddy bear',
  'stuffed toy',
  'dog',
  'cat',
  'pet',
  'ceiling',
];

/**
 * Book-specific cover/page surface labels emitted by ML Kit Base Image Labeler when pointing at
 * illustrated paperback covers ("Poster"), hardcover journals ("Paper"), or open pages ("Paper", "Font").
 */
const BOOK_SURFACE_LABELS: readonly string[] = [
  'paper',
  'paper product',
  'poster',
  'document',
  'font',
  'handwriting',
  'art',
  'illustration',
  'drawing',
];

const EXPLICIT_BOOK_EDITION_TERMS =
  /\b(dictionary|edition|chapter|scene|act|volume|vol\.|isbn|author|published|publisher|press|textbook|workbook|handbook|encyclopedia|novel|shakespeare|webster|merriam|oxford|cambridge|penguin|introduction|preface|contents|index)\b/i;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function doesLabelMatchSynonyms(labelText: string, synonyms: readonly string[]): boolean {
  const normalized = labelText.trim().toLowerCase();
  if (!normalized) return false;
  return synonyms.some((syn) => {
    const cleanSyn = syn.trim().toLowerCase();
    if (!cleanSyn) return false;
    if (normalized === cleanSyn) return true;
    const pattern = new RegExp(`(^|\\b)${escapeRegex(cleanSyn)}(\\b|$)`, 'i');
    return pattern.test(normalized);
  });
}

function hasValid3DGeometry(
  det: Vision3DDetection,
  option: CheckpointItemOption,
): boolean {
  return (
    det.areaRatio >= option.minAreaRatio &&
    det.areaRatio <= 0.99 &&
    det.aspectRatio >= option.minAspectRatio &&
    det.aspectRatio <= option.maxAspectRatio &&
    det.spineStructureScore >= option.minSpineStructure
  );
}

/**
 * Evaluates a live camera frame using the 4-engine on-device vision ensemble:
 * 1) Full-frame + ROI MediaPipe EfficientDet-Lite2 3D Object Detector
 * 2) Direct ML Kit Fine Classification (inner-core bedsheet de-polluted)
 * 3) Open-Book Multi-Line Page Structure & Illustrated Book Cover + 3D Box Geometry
 *
 * Strictly blocks boxes, cartons, wrappers, bottles, phones, cards, receipts, and empty bedding.
 */
export interface VisionThresholdConfig {
  mediaPipeThreshold?: number;
  fineClassThreshold?: number;
}

export function evaluateLiveVisionFrame(
  frame: LiveVisionFrameEvent,
  targetItem: CheckpointTargetItem,
  thresholds?: VisionThresholdConfig,
): LiveFrameEvaluation {
  const minMediaPipeScore =
    typeof thresholds?.mediaPipeThreshold === 'number' &&
    Number.isFinite(thresholds.mediaPipeThreshold)
      ? Math.min(0.65, Math.max(0.15, thresholds.mediaPipeThreshold))
      : MIN_MEDIAPIPE_3D_SCORE;
  const minFineClassConf =
    typeof thresholds?.fineClassThreshold === 'number' &&
    Number.isFinite(thresholds.fineClassThreshold)
      ? Math.min(0.8, Math.max(0.25, thresholds.fineClassThreshold))
      : MIN_FINE_CLASS_CONFIDENCE;
  const option = getCheckpointItemOption(targetItem);
  const detections = [...(frame.detections ?? [])].sort((a, b) => b.score - a.score);
  const fineLabels = [...(frame.labels ?? [])].sort((a, b) => b.confidence - a.confidence);
  const ocrText = (frame.ocrText ?? '').trim();
  const ocrWords = frame.ocrWordCount ?? 0;
  const ocrChars = frame.ocrCharCount ?? 0;
  const ocrLines =
    frame.ocrLineCount ??
    (ocrText ? ocrText.split(/\r?\n/).filter((l) => l.trim().length > 0).length : 0);

  // Build clean display pills (3D object detections first, then fine labels)
  const combinedDisplay: MLKitImageLabel[] = [];
  for (const det of detections) {
    if (det.category && det.category !== 'object') {
      combinedDisplay.push({
        text: `3D:${det.category}`,
        confidence: det.score,
      });
    }
  }
  for (const lbl of fineLabels) {
    if (!combinedDisplay.some((d) => d.text.toLowerCase().endsWith(lbl.text.toLowerCase()))) {
      combinedDisplay.push(lbl);
    }
  }
  const topLabels = combinedDisplay.slice(0, 4);

  // Spoof & distractor checks
  const hardSpoof3D = detections.filter(
    (det) =>
      det.score >= 0.42 &&
      !doesLabelMatchSynonyms(det.category, option.detectorClasses) &&
      doesLabelMatchSynonyms(det.category, HARD_PACKAGING_AND_SPOOF_LABELS),
  );
  const hardSpoofFine = fineLabels.filter(
    (lbl) =>
      lbl.confidence >= 0.52 &&
      doesLabelMatchSynonyms(lbl.text, HARD_PACKAGING_AND_SPOOF_LABELS),
  );
  const softRejectFine = fineLabels.filter(
    (lbl) =>
      lbl.confidence >= 0.58 &&
      doesLabelMatchSynonyms(lbl.text, SOFT_BACKGROUND_REJECT_LABELS),
  );

  const hasPhoneSpoof =
    detections.some(
      (d) => d.score >= 0.35 && doesLabelMatchSynonyms(d.category, PHONE_SPOOF_LABELS),
    ) ||
    fineLabels.some(
      (l) => l.confidence >= 0.45 && doesLabelMatchSynonyms(l.text, PHONE_SPOOF_LABELS),
    );

  const topHardSpoofScore = Math.max(
    hardSpoof3D[0]?.score ?? 0,
    hardSpoofFine[0]?.confidence ?? 0,
  );
  const topSoftRejectScore = softRejectFine[0]?.confidence ?? 0;

  // ---------------------------------------------------------------------------
  // PATH 1: Explicit MediaPipe EfficientDet-Lite2 3D Object Detection
  // ---------------------------------------------------------------------------
  const matching3D = detections.filter(
    (det) =>
      det.source === 'mediapipe_3d' &&
      det.score >= minMediaPipeScore &&
      doesLabelMatchSynonyms(det.category, option.detectorClasses) &&
      hasValid3DGeometry(det, option),
  );

  if (matching3D.length > 0) {
    const best3D = matching3D[0];
    const overriddenByHardSpoof =
      (hardSpoof3D[0]?.score ?? 0) > best3D.score + 0.08 ||
      (hardSpoofFine[0]?.confidence ?? 0) >= 0.72;

    if (!overriddenByHardSpoof && !(option.key === 'laptop' && hasPhoneSpoof && best3D.score < 0.55)) {
      return {
        matched: true,
        confidence: Math.max(best3D.score, 0.72),
        matchedObjects: [option.shortLabel, `3D ${best3D.category}`],
        topLabels,
        ocrMatched: false,
        ocrSnippet: '',
        statusMessage: `3D ${option.shortLabel} verified (${Math.round(best3D.score * 100)}%) — unlocking...`,
      };
    }
  }

  // ---------------------------------------------------------------------------
  // PATH 2: Direct ML Kit Target Class Confirmation (Book, Laptop, Keyboard, Pen, etc.)
  // ---------------------------------------------------------------------------
  const matchingFine = fineLabels.filter(
    (lbl) =>
      lbl.confidence >= minFineClassConf &&
      doesLabelMatchSynonyms(lbl.text, option.fineSynonyms),
  );

  if (matchingFine.length > 0) {
    const bestFine = matchingFine[0];
    const isGenericElectronicsLabel = doesLabelMatchSynonyms(bestFine.text, [
      'electronic device',
      'electronics',
      'multimedia',
      'display device',
      'television',
    ]);
    const blockedByPhone =
      (option.key === 'laptop' || option.key === 'keyboard' || option.key === 'workspace') &&
      hasPhoneSpoof &&
      (isGenericElectronicsLabel || bestFine.confidence < 0.72);
    const blockedByHardPackaging = topHardSpoofScore >= bestFine.confidence + 0.05;
    const blockedByPureBedding =
      topSoftRejectScore >= 0.72 && bestFine.confidence < 0.55 && detections.length === 0;

    if (!blockedByPhone && !blockedByHardPackaging && !blockedByPureBedding) {
      return {
        matched: true,
        confidence: bestFine.confidence,
        matchedObjects: [bestFine.text],
        topLabels,
        ocrMatched: false,
        ocrSnippet: '',
        statusMessage: `${option.shortLabel} detected (${bestFine.text} ${Math.round(bestFine.confidence * 100)}%) — unlocking...`,
      };
    }
  }

  // ---------------------------------------------------------------------------
  // PATH 3: Physical Book / Notebook Cover & Open-Page Structural Verification
  // Handles:
  //  - Open book pages held in hand ("Paper 85%" + multi-line book typography)
  //  - Illustrated novel & textbook covers ("Poster 68–85%" + physical 3D book box + cover title)
  //  - Minimalist hardcover journals ("Paper 65%+" + physical 3D book box & spine)
  // Strictly blocked if ANY packaging/box/wrapper/bottle/card/phone/screen spoof is present!
  // ---------------------------------------------------------------------------
  if (
    (option.key === 'book' || option.key === 'notebook') &&
    topHardSpoofScore < 0.5 &&
    !hasPhoneSpoof
  ) {
    const hasScreenLabel = fineLabels.some(
      (l) =>
        l.confidence >= 0.52 &&
        doesLabelMatchSynonyms(l.text, [
          'television',
          'computer monitor',
          'display device',
          'laptop',
          'flat panel display',
        ]),
    );

    if (!hasScreenLabel) {
      const surfaceLabel = fineLabels.find(
        (l) => l.confidence >= 0.48 && doesLabelMatchSynonyms(l.text, BOOK_SURFACE_LABELS),
      );
      const paperLabel = fineLabels.find(
        (l) =>
          l.confidence >= 0.52 &&
          doesLabelMatchSynonyms(l.text, ['paper', 'paper product', 'document']),
      );
      const physicalBookBox = detections.find(
        (d) =>
          d.areaRatio >= 0.08 &&
          d.aspectRatio >= 0.34 &&
          d.aspectRatio <= 2.5 &&
          d.spineStructureScore >= 0.16,
      );
      const hasExplicitEditionWords = EXPLICIT_BOOK_EDITION_TERMS.test(ocrText);

      // 3A. Open book two-page or single-page literary/study spread (even when held by hand!)
      const isOpenBookPage =
        Boolean(surfaceLabel) &&
        ((ocrWords >= 10 && ocrLines >= 3) || ocrChars >= 50 || hasExplicitEditionWords);

      // 3B. Illustrated or graphic book cover (ML Kit labels cover artwork as "Poster" / "Art" / "Paper")
      //     Requires physical 3D book-proportioned object box + cover title/author text (or edition terms)
      //     and no pure wall/room dominance.
      const isWallOnly = fineLabels.some(
        (l) => l.confidence >= 0.68 && doesLabelMatchSynonyms(l.text, ['wall', 'room', 'building']),
      );
      const isIllustratedBookCover =
        Boolean(surfaceLabel) &&
        !isWallOnly &&
        (hasExplicitEditionWords ||
          (Boolean(physicalBookBox) && ocrWords >= 1 && ocrChars >= 4) ||
          ((surfaceLabel?.confidence ?? 0) >= 0.65 && ocrWords >= 2 && ocrLines >= 2 && ocrChars >= 10));

      // 3C. Minimalist hardcover book / notebook (e.g., "strive" hardcover on bedsheet):
      //     Strong Paper surface inside a localized physical 3D book-proportioned bounding box
      //     with clean spine/cover edges and zero dominant cloth/bedding inside the core.
      const isMinimalistHardcover =
        Boolean(paperLabel) &&
        (paperLabel?.confidence ?? 0) >= 0.56 &&
        Boolean(physicalBookBox) &&
        (physicalBookBox?.areaRatio ?? 0) >= 0.12 &&
        (physicalBookBox?.spineStructureScore ?? 0) >= 0.2 &&
        topSoftRejectScore < (paperLabel?.confidence ?? 0);

      if (isOpenBookPage || isIllustratedBookCover || isMinimalistHardcover) {
        const conf = Math.max(
          surfaceLabel?.confidence ?? 0.68,
          physicalBookBox?.score ?? 0.68,
        );
        return {
          matched: true,
          confidence: conf,
          matchedObjects: [option.shortLabel],
          topLabels,
          ocrMatched: ocrWords > 0,
          ocrSnippet: ocrText.slice(0, 60),
          statusMessage: `${option.shortLabel} verified (${Math.round(conf * 100)}%) — unlocking...`,
        };
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Non-match diagnostic feedback
  // ---------------------------------------------------------------------------
  const topSummary = topLabels
    .slice(0, 3)
    .map((l) => `${l.text} (${Math.round(l.confidence * 100)}%)`)
    .join(', ');

  const topRejectName =
    hardSpoof3D[0]?.category ??
    hardSpoofFine[0]?.text ??
    softRejectFine[0]?.text;
  const isHardRejected = topHardSpoofScore >= 0.52 || topSoftRejectScore >= 0.62;

  if (topRejectName && isHardRejected) {
    return {
      matched: false,
      confidence: topLabels[0]?.confidence ?? 0,
      matchedObjects: [],
      topLabels,
      ocrMatched: false,
      ocrSnippet: '',
      hardRejected: true,
      statusMessage: `Not a ${option.shortLabel.toLowerCase()} (saw ${topSummary || topRejectName}). Aim directly at your ${option.shortLabel.toLowerCase()}.`,
    };
  }

  return {
    matched: false,
    confidence: topLabels[0]?.confidence ?? 0,
    matchedObjects: [],
    topLabels,
    ocrMatched: false,
    ocrSnippet: '',
    hardRejected: false,
    statusMessage: topSummary
      ? `Scanner sees: ${topSummary}. Hold steady over your ${option.shortLabel.toLowerCase()}.`
      : `Center your ${option.shortLabel.toLowerCase()} inside the guide brackets...`,
  };
}

/**
 * Fallback single-shot offline vision check (kept for non-stream environments).
 */
export async function analyzeRealCheckpointImage(
  imageUri: string | null,
  targetItem: CheckpointTargetItem = 'book',
): Promise<CheckpointDetectionAnalysis> {
  const option = getCheckpointItemOption(targetItem);

  if (!imageUri) {
    return {
      detectedObjects: [],
      rawLabels: [],
      matchedObjects: [],
      targetItem: option.key,
      verificationResult: 'failed',
      confidence: 0,
      headline: 'Could not read camera frame',
      guidance: `Keep your ${option.shortLabel.toLowerCase()} centered inside the guide brackets.`,
      usedNativeVision: false,
    };
  }

  if (!isNativeVisionAvailable()) {
    return {
      detectedObjects: [],
      rawLabels: [],
      matchedObjects: [],
      targetItem: option.key,
      verificationResult: 'failed',
      confidence: 0,
      headline: 'Offline Vision requires the Android APK',
      guidance:
        'On-device MediaPipe 3D + ML Kit vision runs inside your built Android APK.',
      usedNativeVision: false,
    };
  }

  try {
    const rawLabels = await runOnDeviceImageLabeling(imageUri);
    const evaluation = evaluateLiveVisionFrame(
      {
        targetItem: option.key,
        detections: [],
        labels: rawLabels,
        ocrText: '',
        ocrWordCount: 0,
        ocrCharCount: 0,
        ocrLineCount: 0,
        timestampMs: Date.now(),
      },
      option.key,
    );

    if (evaluation.matched) {
      const bestLabel = evaluation.matchedObjects[0] ?? option.shortLabel;
      return {
        detectedObjects: evaluation.matchedObjects,
        rawLabels,
        matchedObjects: evaluation.matchedObjects,
        targetItem: option.key,
        verificationResult: 'passed',
        confidence: evaluation.confidence,
        headline: `${option.shortLabel} verified!`,
        guidance: `On-device AI confirmed "${bestLabel}" (${Math.round(evaluation.confidence * 100)}% confidence) offline.`,
        usedNativeVision: true,
      };
    }

    return {
      detectedObjects: rawLabels.slice(0, 4).map((l) => l.text),
      rawLabels,
      matchedObjects: [],
      targetItem: option.key,
      verificationResult: 'failed',
      confidence: evaluation.confidence,
      headline: `${option.shortLabel} not detected`,
      guidance: evaluation.statusMessage,
      usedNativeVision: true,
    };
  } catch (err) {
    return {
      detectedObjects: [],
      rawLabels: [],
      matchedObjects: [],
      targetItem: option.key,
      verificationResult: 'failed',
      confidence: 0,
      headline: 'Vision scan failed',
      guidance:
        err instanceof Error
          ? `${err.message}. Hold steady over your ${option.shortLabel.toLowerCase()}.`
          : `Hold steady over your ${option.shortLabel.toLowerCase()}.`,
      usedNativeVision: true,
    };
  }
}
