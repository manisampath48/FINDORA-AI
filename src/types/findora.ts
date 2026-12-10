export type UserRole = 'user' | 'hubStaff';

export type SupportedLanguage = 'en' | 'hi' | 'te';

export type ItemType = 'lost' | 'found';

export type ItemCategory =
  | 'electronics'
  | 'wallets_ids'
  | 'keys'
  | 'bags'
  | 'jewelry_watches'
  | 'clothing'
  | 'documents'
  | 'other';

export const ITEM_CATEGORIES: { value: ItemCategory; label: string }[] = [
  { value: 'electronics', label: 'Electronics & Devices' },
  { value: 'wallets_ids', label: 'Wallets, Cards & IDs' },
  { value: 'keys', label: 'Keys & Access Fobs' },
  { value: 'bags', label: 'Bags, Backpacks & Luggage' },
  { value: 'jewelry_watches', label: 'Watches & Jewelry' },
  { value: 'clothing', label: 'Clothing & Eyewear' },
  { value: 'documents', label: 'Documents & Books' },
  { value: 'other', label: 'Other Personal Items' },
];

export type ItemStatus =
  | 'open'
  | 'matched'
  | 'claim_pending'
  | 'approved'
  | 'recovered'
  | 'closed';

export type MatchStatus =
  | 'pending'
  | 'investigating'
  | 'claim_submitted'
  | 'resolved'
  | 'dismissed';

export type ClaimStatus =
  | 'questions_ready'
  | 'submitted'
  | 'locked'
  | 'approved'
  | 'rejected';

export type NotificationEventType =
  | 'match_found'
  | 'new_claim'
  | 'claim_approved'
  | 'claim_rejected'
  | 'recovery_update'
  | 'status_change';

export type RecoveryStatus =
  | 'scheduled'
  | 'received_at_hub'
  | 'released_by_hub'
  | 'recovered'
  | 'cancelled';

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  photoURL?: string;
  role: UserRole;
  fcmToken?: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface ExtractedAttributes {
  category: ItemCategory;
  colors: string[];
  brand: string;
  shape: string;
  materials: string[];
  marks: string[];
  keywords: string[];
  summary: string;
  source: 'multimodal' | 'text-only';
  detectedLanguage?: 'en' | 'hi' | 'te' | 'other';
  analyzedAt: string;
}

export interface ItemRecord {
  id: string;
  type: ItemType;
  reporterId: string;
  reporterName: string;
  title: string;
  category: ItemCategory;
  description: string;
  originalLanguage?: SupportedLanguage;
  hasPhoto?: boolean;
  mediaId?: string;
  eventTime: string; // ISO datetime string
  locationArea: string;
  approxLat: number;
  approxLng: number;
  placeId?: string;
  distinctiveTraits: string;
  extractedAttributes: ExtractedAttributes;
  hasPrivateClue: boolean;
  status: ItemStatus;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface ItemMediaRecord {
  imageData: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  fileName: string;
  fileSize: number;
  userId: string;
  createdAt: unknown;
}

export interface PrivateItemDetails {
  itemId: string;
  reporterId: string;
  exactAddress: string;
  exactLat: number;
  exactLng: number;
  hiddenDetail: string;
  privateNotes: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface MatchWeights {
  similarity: number;
  reasoning: number;
  distance: number;
  time: number;
}

export interface MatchBreakdown {
  similarity: number;
  reasoning: number;
  distance: number;
  time: number;
}

export interface MatchEvidence {
  supporting: string[];
  conflicting: string[];
  missing: string[];
  explanation: string;
  locationCompatibility: string;
  timeCompatibility: string;
  nextAction: string;
}

export interface InvestigationReport {
  matchingTraits: string[];
  conflictingTraits: string[];
  recommendation: 'proceed_to_verification' | 'human_review';
  rationale: string;
  investigatedAt: string;
}

export interface MatchRecord {
  id: string;
  lostItemId: string;
  foundItemId: string;
  lostItemTitle: string;
  foundItemTitle: string;
  lostReporterId: string;
  foundReporterId: string;
  participantIds: string[];
  score: number;
  breakdown: MatchBreakdown;
  weights: MatchWeights;
  evidence: MatchEvidence;
  investigation?: InvestigationReport;
  status: MatchStatus;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface VerificationQuestion {
  id: string;
  prompt: string;
  topic: string;
}

export interface ClaimHistoryEntry {
  action: string;
  actorId: string;
  at: string;
  note: string;
}

export interface ClaimRecord {
  id: string;
  matchId: string;
  lostItemId: string;
  foundItemId: string;
  itemTitle: string;
  claimantId: string;
  claimantName: string;
  finderId: string;
  finderName: string;
  questions: VerificationQuestion[];
  answers: string[];
  attemptCount: number;
  maxAttempts: number;
  locked: boolean;
  evaluationNotes?: string;
  reviewerDecision: 'pending' | 'approved' | 'rejected';
  reviewerNotes?: string;
  status: ClaimStatus;
  history: ClaimHistoryEntry[];
  createdAt: unknown;
  updatedAt: unknown;
}

export interface NotificationRecord {
  id: string;
  dedupeKey: string;
  userId: string;
  matchId: string;
  eventType: NotificationEventType;
  title: string;
  body: string;
  linkPath: string;
  read: boolean;
  cooldownUntil: number;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface RecoveryHub {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  hours: string;
  contactInstructions: string;
  staffEmails: string[];
  active: boolean;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface RecoveryAuditEntry {
  event: string;
  actorId: string;
  actorRole: UserRole;
  at: string;
  note: string;
}

export interface RecoveryRecord {
  id: string;
  claimId: string;
  matchId: string;
  lostItemId: string;
  foundItemId: string;
  itemTitle: string;
  claimantId: string;
  finderId: string;
  hubId: string;
  hubName: string;
  hubAddress: string;
  handoverSlot: string;
  coordinationNote: string;
  contactShared: string;
  hubReceiptConfirmedAt?: string;
  hubReceiptConfirmedBy?: string;
  hubReleaseConfirmedAt?: string;
  hubReleaseConfirmedBy?: string;
  userRecoveryConfirmedAt?: string;
  handoverCodeVerifiedAt?: string;
  handoverCodeVerifiedBy?: string;
  handoverVerificationMethod?: 'otp_code' | 'owner_direct';
  status: RecoveryStatus;
  auditTrail: RecoveryAuditEntry[];
  createdAt: unknown;
  updatedAt: unknown;
}
