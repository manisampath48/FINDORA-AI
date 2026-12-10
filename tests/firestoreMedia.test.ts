import { describe, expect, it } from 'vitest';
import { app, auth, db, FIREBASE_PROJECT_INFO } from '../src/lib/firebase';
import { computeTargetDimensions } from '../src/lib/imageCompression';
import {
  buildSafeMediaDataUrl,
  LIMITS,
  sanitizeMediaFileName,
  validateFirestoreMedia,
  validateImageUpload,
} from '../src/lib/validation';

describe('Firebase Core Initialization (Firestore-Only, Zero Storage)', () => {
  it('initializes Firebase App, Auth, and Firestore bound to the real project without Storage', () => {
    expect(app).toBeDefined();
    expect(auth).toBeDefined();
    expect(db).toBeDefined();
    expect(app.options.projectId).toBe(FIREBASE_PROJECT_INFO.projectId);
    expect(FIREBASE_PROJECT_INFO.projectId).toBe('neon-imagery-wn50x');
    expect('storageBucket' in FIREBASE_PROJECT_INFO).toBe(false);
  });
});

describe('Image File Selection & Filename Sanitization', () => {
  it('accepts JPG, JPEG, PNG, and WEBP files within 5 MB raw selection limit', () => {
    const jpeg = new File([new Uint8Array(1024)], 'found-wallet.jpg', { type: 'image/jpeg' });
    const png = new File([new Uint8Array(1024)], 'laptop.png', { type: 'image/png' });
    const webp = new File([new Uint8Array(1024)], 'earbuds.webp', { type: 'image/webp' });

    expect(validateImageUpload(jpeg).valid).toBe(true);
    expect(validateImageUpload(png).valid).toBe(true);
    expect(validateImageUpload(webp).valid).toBe(true);
  });

  it('rejects unsupported file formats, empty files, and files over 5 MB', () => {
    const pdf = new File([new Uint8Array(1024)], 'receipt.pdf', { type: 'application/pdf' });
    const svg = new File(['<svg></svg>'], 'icon.svg', { type: 'image/svg+xml' });
    const empty = new File([], 'empty.jpg', { type: 'image/jpeg' });
    const huge = new File([new Uint8Array(5 * 1024 * 1024 + 10)], 'huge.jpg', {
      type: 'image/jpeg',
    });

    expect(validateImageUpload(pdf).valid).toBe(false);
    expect(validateImageUpload(svg).valid).toBe(false);
    expect(validateImageUpload(empty).valid).toBe(false);
    expect(validateImageUpload(huge).valid).toBe(false);
  });

  it('sanitizes media filenames and normalizes extensions to the compressed output MIME type', () => {
    expect(sanitizeMediaFileName('My Found Wallet (2026).png', 'image/jpeg')).toBe(
      'My_Found_Wallet_2026.jpg'
    );
    const sanitizedTraversal = sanitizeMediaFileName('../../etc/passwd.png', 'image/webp');
    expect(sanitizedTraversal).toBe('etc_passwd.webp');
    expect(sanitizedTraversal).not.toContain('..');
    expect(sanitizedTraversal).not.toContain('/');
    expect(sanitizeMediaFileName('   ', 'image/jpeg')).toBe('item_photo.jpg');
  });
});

describe('Browser Image Compression Scaling & Firestore Media Validation', () => {
  it('scales oversized photos proportionally within target dimension bounds', () => {
    expect(computeTargetDimensions(4000, 3000, 1024)).toEqual({ width: 1024, height: 768 });
    expect(computeTargetDimensions(1500, 3000, 800)).toEqual({ width: 400, height: 800 });
    expect(computeTargetDimensions(640, 480, 1024)).toEqual({ width: 640, height: 480 });
  });

  it('accepts valid compressed base64 media within 500 KB encoded ceiling', () => {
    const encoded = 'ABCD'.repeat(50_000); // 200,000 bytes (~195 KB, near 200 KB target)
    const result = validateFirestoreMedia({
      imageData: encoded,
      mimeType: 'image/jpeg',
      fileName: 'wallet.jpg',
      fileSize: encoded.length,
    });
    expect(result.valid).toBe(true);
  });

  it('rejects media exceeding strict 500 KB encoded limit and invalid base64/MIME', () => {
    const tooLarge = 'A'.repeat(LIMITS.MEDIA_MAX_ENCODED_BYTES + 1);
    const overLimit = validateFirestoreMedia({
      imageData: tooLarge,
      mimeType: 'image/jpeg',
      fileName: 'huge.jpg',
      fileSize: tooLarge.length,
    });
    expect(overLimit.valid).toBe(false);
    expect(overLimit.error).toMatch(/500\s*KB/i);

    const badMime = validateFirestoreMedia({
      imageData: 'AAAA',
      mimeType: 'image/svg+xml',
      fileName: 'bad.svg',
      fileSize: 4,
    });
    expect(badMime.valid).toBe(false);

    const badBase64 = validateFirestoreMedia({
      imageData: '<script>alert(1)</script>',
      mimeType: 'image/jpeg',
      fileName: 'xss.jpg',
      fileSize: 25,
    });
    expect(badBase64.valid).toBe(false);
  });

  it('builds safe data URLs for valid Firestore media and returns null for malformed records', () => {
    expect(buildSafeMediaDataUrl({ mimeType: 'image/jpeg', imageData: 'AAAA' })).toBe(
      'data:image/jpeg;base64,AAAA'
    );
    expect(buildSafeMediaDataUrl({ mimeType: 'image/webp', imageData: 'BBBB' })).toBe(
      'data:image/webp;base64,BBBB'
    );
    expect(buildSafeMediaDataUrl({ mimeType: 'image/svg+xml', imageData: 'AAAA' })).toBeNull();
    expect(
      buildSafeMediaDataUrl({ mimeType: 'image/jpeg', imageData: 'javascript:alert(1)' })
    ).toBeNull();
    expect(
      buildSafeMediaDataUrl({
        mimeType: 'image/jpeg',
        imageData: 'A'.repeat(LIMITS.MEDIA_MAX_ENCODED_BYTES + 10),
      })
    ).toBeNull();
  });
});
