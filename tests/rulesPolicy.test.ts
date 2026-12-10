import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const firestoreRules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf-8');

describe('Firestore Security Rules Policy Verification', () => {
  it('enforces global default-deny catch-all in Firestore rules and removes Storage rules file', () => {
    expect(firestoreRules).toContain('match /{document=**}');
    expect(firestoreRules).toContain('allow read, write: if false;');
    expect(fs.existsSync(path.resolve(process.cwd(), 'storage.rules'))).toBe(false);
  });

  it('mandates email_verified == true and blocks all client-side role changes', () => {
    expect(firestoreRules).toContain('request.auth.token.email_verified == true');
    expect(firestoreRules).toContain("incoming().role == 'user'");
    expect(firestoreRules).toContain('incoming().role == existing().role');

    const usersSection = firestoreRules.slice(
      firestoreRules.indexOf('match /users/{userId}'),
      firestoreRules.indexOf('match /items/{itemId}')
    );
    expect(usersSection).toContain('incoming().role == existing().role');
    expect(usersSection).toContain(
      "affectedKeys().hasOnly(['name', 'photoURL', 'fcmToken', 'updatedAt'])"
    );
    expect(usersSection).not.toContain("'role'");
  });

  it('isolates private item clues in a Master-Gated subcollection with list disabled', () => {
    expect(firestoreRules).toContain('match /private/{detailId}');
    expect(firestoreRules).toContain('allow list: if false;');
    expect(firestoreRules).toContain(
      'get(/databases/$(database)/documents/items/$(itemId)).data.reporterId == request.auth.uid'
    );
  });

  it('restricts claims visibility strictly to the two parties (claimant and finder) and locks after 3 attempts', () => {
    const claimsSection = firestoreRules.slice(
      firestoreRules.indexOf('match /claims/{claimId}'),
      firestoreRules.indexOf('match /notifications/{notificationId}')
    );
    expect(claimsSection).toContain('resource.data.claimantId == request.auth.uid');
    expect(claimsSection).toContain('resource.data.finderId == request.auth.uid');
    expect(claimsSection).not.toContain('isHubStaff()');
    expect(claimsSection).toContain('incoming().answers.size() == 0');
    expect(claimsSection).toContain('existing().locked == false');
    expect(claimsSection).toContain('existing().attemptCount < 3');
    expect(claimsSection).toContain('incoming().attemptCount == existing().attemptCount + 1');
    expect(claimsSection).toContain('existing().finderId == request.auth.uid');
    expect(claimsSection).toContain("!(existing().status in ['approved', 'rejected'])");
  });

  it('restricts Recovery Hub custody to hubStaff and final recovered status to claimantId or verified OTP handover', () => {
    expect(firestoreRules).toContain("incoming().status == 'received_at_hub'");
    expect(firestoreRules).toContain("incoming().status == 'released_by_hub'");
    expect(firestoreRules).toContain('existing().claimantId == request.auth.uid');
    expect(firestoreRules).toContain("incoming().status == 'recovered'");
  });

  it('secures Firestore-only items/{itemId}/media/{mediaId} subcollection with exact schema, 500 KB encoded cap, and owner-only writes', () => {
    expect(firestoreRules).toContain('match /media/{mediaId}');
    expect(firestoreRules).toContain('function isValidItemMedia(data)');
    expect(firestoreRules).toContain(
      "'imageData', 'mimeType', 'fileName', 'fileSize', 'userId', 'createdAt'"
    );
    expect(firestoreRules).toContain('isBoundedString(data.imageData, 1, 512000)');
    expect(firestoreRules).toContain('data.fileSize <= 512000');
    expect(firestoreRules).toContain("data.mimeType in ['image/jpeg', 'image/png', 'image/webp']");
    expect(firestoreRules).toContain(
      'getAfter(/databases/$(database)/documents/items/$(itemId)).data.reporterId == request.auth.uid'
    );
    expect(firestoreRules).toContain(
      'getAfter(/databases/$(database)/documents/items/$(itemId)).data.mediaId == mediaId'
    );
    expect(firestoreRules).not.toContain('storagePath');
    expect(firestoreRules).not.toContain('photoStorageMode');
  });
});
