# Firestore Security Specification

## 1. Data Invariants
1. **Identity Isolation**: A user document at `/users/{userId}` can only be read, created, or updated by the verified authenticated user whose `request.auth.uid == userId`.
2. **Master Gate Ownership**: A note at `/users/{userId}/notes/{noteId}` or backup at `/users/{userId}/backups/{backupId}` cannot be created unless the parent `/users/{userId}` document exists and `ownerId == request.auth.uid == userId`.
3. **Verified Authentication**: Unverified email accounts or anonymous sessions cannot write or read private user data; callers must be signed in via Google (`email_verified == true`) or Phone OTP (`sign_in_provider == 'phone'`).
4. **Temporal & Immutable Integrity**: `createdAt`, `uid`, `id`, and `ownerId` / `ownerUid` are immutable after creation; `createdAt` and `updatedAt` must equal `request.time` at write time.
5. **Single-Owner Monetization Claim**: `/admins/{userId}` and `/monetization/config` can only be claimed atomically once before `/monetization/config` exists. Thereafter, only the verified owner (`isAdmin()`) can update pricing, AdSense config, issue/revoke license keys, or view `/revenue_events`.
6. **Atomic Plan Upgrades**: Regular users cannot self-upgrade `/entitlements/{userId}` to Pro; upgrades require either an owner grant (`isAdmin()`) or an atomic `writeBatch` redeeming an active `/licenses/{licenseId}` (`getAfter(...)` verified) alongside a matching `license_redeemed` event.
7. **Volumetric Bounds**: All strings, numeric prices/quotas, and arrays (`tags <= 15`, `noteIds <= 200`) are strictly bounded to prevent resource exhaustion.

## 2. Dirty Dozen Attack Payloads (All Expected: PERMISSION_DENIED)
1. **Unauthenticated Note Read**: `GET /users/alice/notes/note-1` with `auth = null`.
2. **Cross-User Note Read**: `GET /users/alice/notes/note-1` signed in as `bob`.
3. **Cross-User List Scraping**: `LIST /users/alice/notes` signed in as `bob`.
4. **Owner Spoofing on Create**: `CREATE /users/bob/notes/note-1` with `ownerId: "alice"`.
5. **Shadow Ghost Field Injection**: `CREATE /users/bob/notes/note-1` including unexpected key `isAdmin: true`.
6. **Client Timestamp Forgery**: `CREATE /users/bob/notes/note-1` with `createdAt: Timestamp(2020-01-01)` instead of `request.time`.
7. **Self-Assigned Owner Escalation**: `CREATE /admins/bob` after `/monetization/config` already exists.
8. **Self-Upgrade Entitlement Bypass**: `CREATE /entitlements/bob` with `plan: "pro_lifetime"` or `UPDATE /entitlements/bob` without redeeming an active license.
9. **License Key List Scraping**: `LIST /licenses` signed in as a non-owner `bob`.
10. **Duplicate License Redemption**: `UPDATE /licenses/KEY-1` when `status` is already `'redeemed'` or `'revoked'`.
11. **Revenue Inflation Forgery**: `CREATE /revenue_events/evt-1` as `bob` with `eventType: "checkout"` and `amount: 9999`.
12. **Unverified Email Provider Spoof**: `CREATE /users/bob` with `email_verified: false` and non-phone provider.
