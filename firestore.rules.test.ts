// Security Rules Verification Suite (reference specification for @firebase/rules-unit-testing)
// Documents the 12 adversarial payloads expected to return PERMISSION_DENIED.

export const DIRTY_DOZEN_CASES = [
  { name: '1. Unauthenticated note read', path: '/users/alice/notes/note-1', auth: null, expected: 'PERMISSION_DENIED' },
  { name: '2. Cross-user note get', path: '/users/alice/notes/note-1', auth: { uid: 'bob' }, expected: 'PERMISSION_DENIED' },
  { name: '3. Cross-user list query', path: '/users/alice/notes', auth: { uid: 'bob' }, expected: 'PERMISSION_DENIED' },
  { name: '4. Owner spoofing on create', path: '/users/bob/notes/note-1', payload: { ownerId: 'alice' }, expected: 'PERMISSION_DENIED' },
  { name: '5. Shadow field injection', path: '/users/bob/notes/note-1', payload: { isAdmin: true }, expected: 'PERMISSION_DENIED' },
  { name: '6. Client timestamp forgery', path: '/users/bob/notes/note-1', payload: { createdAt: '2020-01-01T00:00:00Z' }, expected: 'PERMISSION_DENIED' },
  { name: '7. Duplicate owner escalation', path: '/admins/bob', auth: { uid: 'bob', email_verified: true }, expected: 'PERMISSION_DENIED' },
  { name: '8. Self-upgrade Pro entitlement bypass', path: '/entitlements/bob', auth: { uid: 'bob' }, payload: { plan: 'pro_lifetime' }, expected: 'PERMISSION_DENIED' },
  { name: '9. License key list scraping', path: '/licenses', auth: { uid: 'bob' }, expected: 'PERMISSION_DENIED' },
  { name: '10. Duplicate license key redemption', path: '/licenses/KEY-1', auth: { uid: 'bob' }, payload: { status: 'redeemed' }, expected: 'PERMISSION_DENIED' },
  { name: '11. Fake revenue checkout event injection', path: '/revenue_events/evt-1', auth: { uid: 'bob' }, payload: { eventType: 'checkout', amount: 9999 }, expected: 'PERMISSION_DENIED' },
  { name: '12. Unverified session write', path: '/users/bob', auth: { uid: 'bob', email_verified: false }, expected: 'PERMISSION_DENIED' },
] as const;
