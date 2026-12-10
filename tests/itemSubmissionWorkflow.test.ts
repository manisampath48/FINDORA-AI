import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompressedImageResult } from '../src/lib/imageCompression';

const mockBatchSet = vi.fn();
const mockBatchCommit = vi.fn();
const mockGetDoc = vi.fn();
const mockGetDocs = vi.fn();
const mockApiExtractAttributes = vi.fn();

vi.mock('firebase/firestore', async () => {
  const actual = await vi.importActual<typeof import('firebase/firestore')>('firebase/firestore');
  return {
    ...actual,
    writeBatch: () => ({
      set: mockBatchSet,
      commit: mockBatchCommit,
    }),
    doc: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
    collection: (_db: unknown, name: string) => ({ name }),
    query: (...args: unknown[]) => ({ args }),
    where: (...args: unknown[]) => ({ args }),
    limit: (n: number) => ({ n }),
    getDoc: (...args: unknown[]) => mockGetDoc(...args),
    getDocs: (...args: unknown[]) => mockGetDocs(...args),
    serverTimestamp: () => 'SERVER_TIMESTAMP',
  };
});

vi.mock('../src/lib/firebase', () => ({
  auth: {
    currentUser: {
      uid: 'uid_finder_01',
      email: 'finder@example.com',
      emailVerified: true,
      isAnonymous: false,
      providerData: [{ providerId: 'google.com', email: 'finder@example.com' }],
    },
  },
  db: {},
}));

vi.mock('../src/lib/apiClient', () => ({
  apiExtractAttributes: (...args: unknown[]) => mockApiExtractAttributes(...args),
  apiScoreMatch: vi.fn(),
  apiInvestigateMatch: vi.fn(),
  apiGenerateVerificationQuestions: vi.fn(),
  apiEvaluateAnswers: vi.fn(),
}));

import { createItemReport, fetchItemMedia } from '../src/lib/dataService';
import { auth } from '../src/lib/firebase';
import { buildSafeMediaDataUrl, LIMITS } from '../src/lib/validation';

const sampleFormValues = {
  type: 'found' as const,
  title: 'Navy Leather Wallet',
  category: 'wallets_ids' as const,
  description: 'Found a folded navy leather bifold wallet near the south transit turnstile.',
  eventTime: new Date(Date.now() - 3600_000).toISOString(),
  locationArea: 'Downtown Transit Plaza',
  exactAddress: 'Gate 4 South Turnstile',
  lat: 37.7749,
  lng: -122.4194,
  distinctiveTraits: 'Silver corner clasp',
  hiddenDetail: 'Contains a green library card inside hidden slot',
  privateNotes: 'Held at front desk',
};

const sampleImage: CompressedImageResult = {
  blob: new Blob([new Uint8Array(1024)], { type: 'image/jpeg' }),
  imageData: 'AAAA',
  mimeType: 'image/jpeg',
  fileName: 'wallet.jpg',
  fileSize: 4,
  width: 640,
  height: 480,
  previewUrl: 'data:image/jpeg;base64,AAAA',
};

describe('End-to-End Found Item Submission & Firestore Media Retrieval Workflow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (auth as { currentUser: unknown }).currentUser = {
      uid: 'uid_finder_01',
      email: 'finder@example.com',
      emailVerified: true,
      isAnonymous: false,
      providerData: [{ providerId: 'google.com', email: 'finder@example.com' }],
    };
    mockGetDocs.mockResolvedValue({ docs: [] });
    mockApiExtractAttributes.mockResolvedValue({
      category: 'wallets_ids',
      colors: ['navy'],
      brand: 'Unknown',
      shape: 'bifold',
      materials: ['leather'],
      marks: ['silver corner clasp'],
      keywords: ['wallet', 'navy', 'leather'],
      summary: 'Navy leather bifold wallet with silver clasp.',
      source: 'multimodal',
      analyzedAt: new Date().toISOString(),
    });
  });

  it('saves item metadata, private details, and compressed photo in items/{itemId}/media/{mediaId} atomically', async () => {
    mockBatchCommit.mockResolvedValue(undefined);

    const stages: string[] = [];
    const res = await createItemReport({
      uid: 'uid_finder_01',
      reporterName: 'Alex Finder',
      formValues: sampleFormValues,
      compressedImage: sampleImage,
      onStageChange: (s) => stages.push(s),
    });

    expect(stages).toEqual(['analyzing_ai', 'saving_firestore', 'scanning_matches']);
    expect(mockBatchSet).toHaveBeenCalledTimes(3);
    expect(mockBatchCommit).toHaveBeenCalledTimes(1);

    const [publicRef, publicPayload] = mockBatchSet.mock.calls[0] ?? [];
    const [privateRef, privatePayload] = mockBatchSet.mock.calls[1] ?? [];
    const [mediaRef, mediaPayload] = mockBatchSet.mock.calls[2] ?? [];

    expect(publicRef.path).toMatch(/^items\/itm_/);
    expect(privateRef.path).toMatch(/^items\/itm_.*\/private\/details$/);
    expect(mediaRef.path).toMatch(/^items\/itm_.*\/media\/med_/);

    // Public listing references mediaId cleanly without embedding base64 data or Storage URLs
    expect(publicPayload.type).toBe('found');
    expect(publicPayload.reporterId).toBe('uid_finder_01');
    expect(publicPayload.status).toBe('open');
    expect(publicPayload.hasPhoto).toBe(true);
    expect(publicPayload.mediaId).toMatch(/^med_/);
    expect(publicPayload.imageData).toBeUndefined();
    expect(publicPayload.imageUrl).toBeUndefined();
    expect(publicPayload.storagePath).toBeUndefined();

    // Private verification details isolated
    expect(privatePayload.hiddenDetail).toBe('Contains a green library card inside hidden slot');

    // Exact 6 fields stored in items/{itemId}/media/{mediaId}
    expect(Object.keys(mediaPayload).sort()).toEqual([
      'createdAt',
      'fileName',
      'fileSize',
      'imageData',
      'mimeType',
      'userId',
    ]);
    expect(mediaPayload.imageData).toBe('AAAA');
    expect(mediaPayload.mimeType).toBe('image/jpeg');
    expect(mediaPayload.fileName).toBe('wallet.jpg');
    expect(mediaPayload.fileSize).toBe(4);
    expect(mediaPayload.userId).toBe('uid_finder_01');

    expect(res.item.hasPhoto).toBe(true);
    expect(res.item.mediaId).toBe(publicPayload.mediaId);
    expect(res.mediaPreviewUrl).toBe('data:image/jpeg;base64,AAAA');
  });

  it('retrieves persisted item photograph from Firestore after page refresh and builds a renderable data URL', async () => {
    mockGetDoc.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({
        imageData: 'AAAA',
        mimeType: 'image/jpeg',
        fileName: 'wallet.jpg',
        fileSize: 4,
        userId: 'uid_finder_01',
        createdAt: 'SERVER_TIMESTAMP',
      }),
    });

    const media = await fetchItemMedia('itm_saved_01', 'med_saved_01');
    expect(mockGetDoc).toHaveBeenCalledWith({
      path: 'items/itm_saved_01/media/med_saved_01',
    });
    expect(media).not.toBeNull();
    expect(media?.fileName).toBe('wallet.jpg');
    expect(buildSafeMediaDataUrl(media!)).toBe('data:image/jpeg;base64,AAAA');
  });

  it('submits text-only items cleanly without creating a media document', async () => {
    mockBatchCommit.mockResolvedValue(undefined);
    mockApiExtractAttributes.mockResolvedValueOnce({
      category: 'wallets_ids',
      colors: ['navy'],
      brand: 'Unknown',
      shape: 'bifold',
      materials: ['leather'],
      marks: ['silver corner clasp'],
      keywords: ['wallet', 'navy'],
      summary: 'Navy leather bifold wallet.',
      source: 'text-only',
      analyzedAt: new Date().toISOString(),
    });

    const res = await createItemReport({
      uid: 'uid_finder_01',
      reporterName: 'Alex Finder',
      formValues: sampleFormValues,
      compressedImage: null,
    });

    expect(mockBatchSet).toHaveBeenCalledTimes(2);
    expect(res.item.hasPhoto).toBe(false);
    expect(res.item.mediaId).toBeUndefined();
    expect(res.mediaPreviewUrl).toBeUndefined();
  });

  it('rejects images larger than 500 KB encoded without writing to Firestore', async () => {
    const oversizedBase64 = 'A'.repeat(LIMITS.MEDIA_MAX_ENCODED_BYTES + 100);
    const oversizedImage: CompressedImageResult = {
      blob: new Blob([new Uint8Array(LIMITS.MEDIA_MAX_ENCODED_BYTES + 100)], {
        type: 'image/jpeg',
      }),
      imageData: oversizedBase64,
      mimeType: 'image/jpeg',
      fileName: 'huge.jpg',
      fileSize: oversizedBase64.length,
      width: 1024,
      height: 768,
      previewUrl: `data:image/jpeg;base64,${oversizedBase64}`,
    };

    await expect(
      createItemReport({
        uid: 'uid_finder_01',
        reporterName: 'Alex Finder',
        formValues: sampleFormValues,
        compressedImage: oversizedImage,
      })
    ).rejects.toMatchObject({ code: 'MEDIA_TOO_LARGE' });

    expect(mockBatchCommit).not.toHaveBeenCalled();
  });

  it('propagates Firestore batch commit failure without leaving partial records', async () => {
    mockBatchCommit.mockRejectedValue(new Error('Missing or insufficient permissions.'));

    await expect(
      createItemReport({
        uid: 'uid_finder_01',
        reporterName: 'Alex Finder',
        formValues: sampleFormValues,
        compressedImage: sampleImage,
      })
    ).rejects.toThrow(/Missing or insufficient permissions/);
  });

  it('rejects submission when user is unauthenticated', async () => {
    (auth as { currentUser: unknown }).currentUser = null;

    await expect(
      createItemReport({
        uid: 'uid_finder_01',
        reporterName: 'Alex Finder',
        formValues: sampleFormValues,
        compressedImage: sampleImage,
      })
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });

    expect(mockBatchCommit).not.toHaveBeenCalled();
  });
});
