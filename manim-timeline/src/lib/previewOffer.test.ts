import { beforeEach, describe, expect, it } from 'vitest';
import {
  measureDestinationLabel,
  previewOffKind,
  previewOffReason,
  previewOfferForOpen,
  previewOfferOutlived,
  previewOfferPatch,
  previewOfferSessionOf,
} from '@/lib/previewOffer';
import { useProjectFileStore } from '@/store/useProjectFileStore';

const project = (measureConfig: unknown) => ({ kind: 'project', data: { measureConfig } as never });

describe('preview opt-in on Open', () => {
  it('offers for a full project that saved either flag off, independently or together', () => {
    const serverOff = previewOfferForOpen(project({ url: 'http://127.0.0.1:8765', enabled: false, includePreview: true }));
    const picturesOff = previewOfferForOpen(project({ url: 'http://127.0.0.1:8765', enabled: true, includePreview: false }));
    const both = previewOfferForOpen(project({ url: 'http://127.0.0.1:8765', enabled: false, includePreview: false }));
    expect(serverOff?.kind).toBe('serverOff');
    expect(picturesOff?.kind).toBe('previewsOff');
    expect(both?.kind).toBe('serverOff');
    expect(serverOff!.message).toContain('http://127.0.0.1:8765');
    expect(serverOff!.title).toBe('Previews are off in this file');
    expect(serverOff!.message).toBe(
      "It turns the measure server off, so text has no preview. Enable previews sends the project's text and graphs to http://127.0.0.1:8765 to be typeset. Keep off leaves the file's settings as they are.",
    );
    expect(picturesOff!.message).toMatch(/^It turns preview pictures off/);
  });

  it('does not offer when both are on, for fragments, or for missing or odd settings', () => {
    expect(previewOfferForOpen(project({ url: 'u', enabled: true, includePreview: true }))).toBeNull();
    expect(previewOfferForOpen({ kind: 'fragment', data: { measureConfig: { url: 'u', enabled: false, includePreview: false } } })).toBeNull();
    expect(previewOfferForOpen(project(undefined))).toBeNull();
    expect(previewOfferForOpen(project({ url: 'u', enabled: 0, includePreview: 'no' }))).toBeNull();
  });

  it('only an explicit "enable" returns a change, turning both flags on and leaving the URL alone', () => {
    const offer = previewOfferForOpen(project({ url: 'http://x', enabled: false, includePreview: false }));
    expect(previewOfferPatch(offer, 'enable')).toEqual({ enabled: true, includePreview: true });
    expect(previewOfferPatch(offer, 'enable')).not.toHaveProperty('url');
    expect(previewOfferPatch(offer, 'keepOff')).toBeNull();
    expect(previewOfferPatch(offer, 'dismiss')).toBeNull();
    expect(previewOfferPatch(null, 'enable')).toBeNull();
  });

  it('shows the destination without credentials, query or fragment', () => {
    expect(measureDestinationLabel('https://user:secret@host.example:9000/api?token=abc#x')).toBe('https://host.example:9000/api');
    expect(measureDestinationLabel('http://127.0.0.1:8765/')).toBe('http://127.0.0.1:8765');
    expect(measureDestinationLabel('not a url?key=1')).toBe('not a url');
    expect(measureDestinationLabel('')).toMatch(/no measure server/);
    const offer = previewOfferForOpen(project({ url: 'https://u:p@h.example/', enabled: false, includePreview: true }));
    expect(offer!.message).not.toContain('u:p');
  });
});

describe('preview offer belongs to its load', () => {
  beforeEach(() => {
    useProjectFileStore.setState({ activeHandle: null, activeKind: null, activeTauriPath: null, savedContentKey: null, lastSavedAt: null, recoveredName: null });
  });
  const session = () => previewOfferSessionOf(useProjectFileStore.getState());

  it('without file handles (fallback picker), a recovery restore ends the offer', () => {
    const fs = useProjectFileStore.getState();
    fs.clearActiveProjectFile();
    fs.markSaved('opened-key');
    const atOffer = session();
    expect(atOffer.handle).toBeNull();
    // Saving the same project keeps it.
    useProjectFileStore.getState().markSaved('edited-and-saved');
    expect(previewOfferOutlived(atOffer, session())).toBe(false);
    // Restore of recovered work with or without a file name.
    useProjectFileStore.getState().markRecovered(null);
    expect(previewOfferOutlived(atOffer, session())).toBe(true);
    useProjectFileStore.getState().markSaved('opened-key');
    useProjectFileStore.getState().markRecovered('other.json');
    expect(previewOfferOutlived(atOffer, session())).toBe(true);
  });

  it('another file handle or desktop path ends the offer', () => {
    const handle = { name: 'a.mtproj' } as unknown as FileSystemFileHandle;
    useProjectFileStore.getState().setActiveProjectFile(handle, 'mtproj');
    useProjectFileStore.getState().markSaved('k');
    const atOffer = session();
    expect(previewOfferOutlived(atOffer, session())).toBe(false);
    useProjectFileStore.getState().setActiveProjectFile({ name: 'b.mtproj' } as unknown as FileSystemFileHandle, 'mtproj');
    expect(previewOfferOutlived(atOffer, session())).toBe(true);
    useProjectFileStore.getState().setActiveTauriPath('C:/p.mtproj');
    expect(previewOfferOutlived(atOffer, session())).toBe(true);
  });
});

describe('previewOffReason (inspector)', () => {
  const line = { raw: 'שורה', previewDataUrl: null, hasError: false };

  it('explains a project-disabled preview and points to the Open offer', () => {
    expect(previewOffKind({ enabled: false, includePreview: true })).toBe('serverOff');
    expect(previewOffReason({ enabled: false, includePreview: true }, line)).toMatch(/measure server off.*save first, then open the file again and choose Enable previews/);
    expect(previewOffReason({ enabled: true, includePreview: false }, line)).toMatch(/preview pictures off/);
  });

  it('stays quiet for empty lines, lines with a picture or an error, and enabled settings', () => {
    const off = { enabled: false, includePreview: false };
    expect(previewOffReason(off, { ...line, raw: '  ' })).toBeNull();
    expect(previewOffReason(off, { ...line, previewDataUrl: 'data:image/png;base64,AA==' })).toBeNull();
    expect(previewOffReason(off, { ...line, hasError: true })).toBeNull();
    expect(previewOffReason({ enabled: true, includePreview: true }, line)).toBeNull();
  });
});
