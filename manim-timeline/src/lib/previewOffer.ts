import type { MeasureConfig } from '@/types/scene';

/*
 * Previews switched off by a project file, and the offer to switch them back on after Open.
 *
 * A project file can turn the measure server off (`measureConfig.enabled === false`) or keep it on
 * without preview pictures (`includePreview === false`). Text is then not drawn on the canvas. The
 * inspector explains why (`previewOffReason`), and an explicit full-project Open of such a file
 * offers to turn both back on (`previewOfferForOpen`). Only the user's "Enable previews" answer
 * changes the settings (`previewOfferPatch`); nothing here guesses who wrote the file.
 */

/** What the settings switch off: the whole server, only the pictures, or nothing. */
export type PreviewOffKind = 'serverOff' | 'previewsOff';

export function previewOffKind(config: Pick<MeasureConfig, 'enabled' | 'includePreview'>): PreviewOffKind | null {
  if (config.enabled === false) return 'serverOff';
  if (config.includePreview === false) return 'previewsOff';
  return null;
}

/** Plain explanation of a switched-off preview, shared by the Open offer and the inspector. */
export function previewOffExplanation(kind: PreviewOffKind): string {
  return kind === 'serverOff'
    ? 'This project turns the measure server off, so text is not typeset and has no preview.'
    : 'This project turns preview pictures off, so text has no preview picture.';
}

/**
 * Inspector note for one text line: only when the line would show a preview but has none because
 * the project's settings turned previews off (nonempty, no picture, no error). Otherwise null: a
 * missing preview is still coming, or the error says why.
 */
export function previewOffReason(
  config: Pick<MeasureConfig, 'enabled' | 'includePreview'>,
  line: { raw: string; previewDataUrl?: string | null; hasError: boolean },
): string | null {
  if (!line.raw.trim() || line.previewDataUrl || line.hasError) return null;
  const kind = previewOffKind(config);
  if (!kind) return null;
  return `${previewOffExplanation(kind)} To turn previews on, save first, then open the file again and choose Enable previews.`;
}

/**
 * Where enabling would send project content, safe to show: scheme, host, port and path of the
 * configured URL, without user name, password, query or fragment. A URL that does not parse is
 * shown without anything after `@`, `?` or `#`.
 */
export function measureDestinationLabel(url: string): string {
  const raw = (url ?? '').trim();
  if (!raw) return '(no measure server address set)';
  try {
    const u = new URL(raw);
    const path = u.pathname === '/' ? '' : u.pathname;
    return `${u.protocol}//${u.host}${path}`;
  } catch {
    return raw.replace(/^[^/]*\/\/[^@/]*@/, '').replace(/[?#].*$/, '');
  }
}

export interface PreviewOffer {
  kind: PreviewOffKind;
  /** Configured server address as saved in the file (kept on acceptance). */
  url: string;
  title: string;
  /** Explanation, what enabling does, and the destination. */
  message: string;
}

/**
 * The offer to show after an explicit Open, or null. Only a successfully loaded **full project**
 * (`kind === 'project'`) whose saved `measureConfig` has `enabled === false` or
 * `includePreview === false` gets one; fragments, recovery and scene switches never call this.
 * Nothing is read from the filename, missing pictures or other parts of the file.
 */
export function previewOfferForOpen(loaded: {
  kind: string;
  data: { measureConfig?: Partial<MeasureConfig> | null };
}): PreviewOffer | null {
  if (loaded.kind !== 'project') return null;
  const cfg = loaded.data?.measureConfig;
  if (!cfg || typeof cfg !== 'object') return null;
  const kind: PreviewOffKind | null =
    cfg.enabled === false ? 'serverOff' : cfg.includePreview === false ? 'previewsOff' : null;
  if (!kind) return null;
  const url = typeof cfg.url === 'string' ? cfg.url : '';
  const effect =
    kind === 'serverOff'
      ? 'It turns the measure server off, so text has no preview.'
      : 'It turns preview pictures off, so text has no preview picture.';
  return {
    kind,
    url,
    title: 'Previews are off in this file',
    message:
      `${effect} Enable previews sends the project's text and graphs to ` +
      `${measureDestinationLabel(url)} to be typeset. Keep off leaves the file's settings as they are.`,
  };
}

/**
 * The open-project session an offer was made for (`useProjectFileStore` fields). Handles are
 * compared by identity; with no File System Access API both handle and path are null, so the
 * other fields tell a recovery restore apart.
 */
export interface PreviewOfferSession {
  handle: unknown;
  tauriPath: string | null;
  recoveredName: string | null;
  savedContentKey: string | null;
}

export function previewOfferSessionOf(s: {
  activeHandle: unknown;
  activeTauriPath: string | null;
  recoveredName: string | null;
  savedContentKey: string | null;
}): PreviewOfferSession {
  return {
    handle: s.activeHandle,
    tauriPath: s.activeTauriPath,
    recoveredName: s.recoveredName,
    savedContentKey: s.savedContentKey,
  };
}

/**
 * True once the project an offer was made for is no longer the open one: another file handle or
 * desktop path, or recovered work restored over it (`markRecovered` sets `recoveredName` and an
 * empty saved key). Saving to the same file keeps the offer.
 */
export function previewOfferOutlived(atOffer: PreviewOfferSession, now: PreviewOfferSession): boolean {
  if (now.handle !== atOffer.handle || now.tauriPath !== atOffer.tauriPath) return true;
  if (now.recoveredName !== atOffer.recoveredName) return true;
  return now.savedContentKey === '' && atOffer.savedContentKey !== '';
}

/** The user's answer to an offer. Dismissing (Escape, closing) counts as keeping them off. */
export type PreviewOfferAnswer = 'enable' | 'keepOff' | 'dismiss';

/**
 * Settings change for an answer: only "enable" returns a patch, turning both flags on and leaving
 * the URL as it is. Apply it once with `setMeasureConfig`.
 */
export function previewOfferPatch(
  offer: PreviewOffer | null,
  answer: PreviewOfferAnswer,
): Pick<MeasureConfig, 'enabled' | 'includePreview'> | null {
  if (!offer || answer !== 'enable') return null;
  return { enabled: true, includePreview: true };
}
