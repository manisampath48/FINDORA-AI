# FINDORA AI — Security Specification & Threat Model

## 1. Core Data Invariants

1. **Identity & RBAC (`users/{uid}`)**: A user can only create their own document (`id == request.auth.uid`) with `role == 'user'`. Self-assignment of `hubStaff` is strictly forbidden. Only the bootstrapped admin can update roles.
2. **Private Clue Isolation (`items/{itemId}/private/{detailId}`)**: Exact addresses, exact GPS coordinates, and hidden verification clues live exclusively inside the `private` subcollection. Read/write access requires checking the parent `/items/{itemId}` document's `reporterId == request.auth.uid` (Master Gate) or `isHubStaff()`.
3. **Public Item Integrity (`items/{itemId}`)**: Every item has immutable `id`, `reporterId`, `type`, and `createdAt == request.time`. Terminal states (`recovered`, `closed`) cannot be reopened by non-admins.
4. **Match Participation (`matches/{matchId}`)**: Match IDs are deterministic (`lostItemId__foundItemId`). Both referenced items must exist (`exists()`). Only participants (`lostReporterId`, `foundReporterId`) or `hubStaff` can read or list matches.
5. **Ownership Verification (`claims/{claimId}`)**:
   - Only the lost-item reporter can create a claim for their own match (`claimantId == request.auth.uid`).
   - Only `claimantId` can submit answers while `!locked && attemptCount < 3` and `status` is non-terminal.
   - Only `finderId` (the original found-item reporter) or admin can set `reviewerDecision` (`approved` / `rejected`). Claimants can NEVER self-approve.
   - Once `status` is `approved` or `rejected`, non-admin edits are permanently blocked.
6. **Transactional Deduplicated Notifications (`notifications/{dedupeKey}`)**: Users can only read/list/mark-read notifications where `userId == request.auth.uid`.
7. **Recovery Hubs & Custody (`hubs/{hubId}`, `recovery_records/{recordId}`)**:
   - Only `hubStaff` / admin can create or update Recovery Hubs.
   - Only `hubStaff` / admin can confirm `received_at_hub` and `released_by_hub`.
   - Only `claimantId` (verified owner) can confirm final `recovered` status.

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Privilege Escalation**: Creating `/users/attacker` with `{ role: "hubStaff" }`.
2. **Role Tampering**: Updating `/users/uid` with `{ role: "hubStaff" }`.
3. **Shadow Field Injection**: Creating `/items/itm_1` with extra ghost field `{ isVerified: true }`.
4. **Private Clue Theft**: Claimant reading `/items/found_1/private/details`.
5. **Email Spoofing**: Writing `/hubs/hub_1` with `email == admin` while `email_verified == false`.
6. **Claim Self-Approval**: Claimant updating `/claims/clm_1` with `{ reviewerDecision: "approved", status: "approved" }`.
7. **Attempt Lock Bypass**: Claimant updating `/claims/clm_1` after `locked == true` or `attemptCount == 3`.
8. **Terminal Claim Reopening**: Updating an `approved` claim back to `submitted`.
9. **Unauthorized Hub Custody**: Regular `user` updating `/recovery_records/rec_1` to `status: "received_at_hub"`.
10. **Finder Forced Recovery**: Finder setting `/recovery_records/rec_1` to `status: "recovered"` without claimant confirmation.
11. **ID Poisoning / Oversized Payload**: Creating `/items/<200-char-invalid-id>` or a 10KB title string.
12. **Client Timestamp Forgery**: Creating `/items/itm_2` with client-forged `createdAt` instead of `request.time`.
