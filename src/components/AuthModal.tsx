import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  GoogleAuthProvider,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signInWithPopup,
  type ConfirmationResult,
} from 'firebase/auth';
import { X, Phone, ShieldCheck, ArrowRight, KeyRound } from 'lucide-react';
import { auth } from '../lib/firebase';
import { ALL_COUNTRIES } from '../lib/countries';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function normalizePhoneNumber(rawInput: string, defaultCountryCode: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';

  // Remove spaces, dashes, dots, parentheses, slashes
  const compact = trimmed.replace(/[\s\-().\/]/g, '');

  if (compact.startsWith('+')) {
    const digits = compact.slice(1).replace(/\D/g, '');
    return digits ? `+${digits}` : '';
  }

  if (compact.startsWith('00')) {
    const digits = compact.slice(2).replace(/\D/g, '');
    return digits ? `+${digits}` : '';
  }

  const digits = compact.replace(/\D/g, '');
  if (!digits) return '';

  if (defaultCountryCode === 'custom') {
    return `+${digits}`;
  }

  const cleanCode = defaultCountryCode.replace(/[^\d+]/g, '');
  const codeDigits = cleanCode.replace(/^\+/, '');

  // If user already typed the country code without '+' (e.g. 14155552671 or 919876543210)
  if (digits.startsWith(codeDigits) && digits.length >= codeDigits.length + 9) {
    return `+${digits}`;
  }

  // Strip a single leading trunk '0' (e.g. 07911 123456 -> +447911123456)
  const localDigits = digits.startsWith('0') && digits.length > 7 ? digits.slice(1) : digits;
  return `${cleanCode}${localDigits}`;
}

export const AuthModal: React.FC<AuthModalProps> = ({ isOpen, onClose }) => {
  const [method, setMethod] = useState<'phone' | 'google'>('phone');
  const [countryCode, setCountryCode] = useState('+1');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);
  const [sentToNumber, setSentToNumber] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [needsPhoneEnableHint, setNeedsPhoneEnableHint] = useState(false);
  const recaptchaContainerRef = useRef<HTMLDivElement | null>(null);
  const recaptchaVerifierRef = useRef<RecaptchaVerifier | null>(null);

  const normalizedPreview = useMemo(
    () => normalizePhoneNumber(phoneNumber, countryCode),
    [phoneNumber, countryCode]
  );

  useEffect(() => {
    if (!isOpen && recaptchaVerifierRef.current) {
      try {
        recaptchaVerifierRef.current.clear();
      } catch {
        // ignore cleanup error
      }
      recaptchaVerifierRef.current = null;
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleGoogleSignIn = async () => {
    setError('');
    setLoading(true);
    try {
      const provider = new GoogleAuthProvider();
      await signInWithPopup(auth, provider);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      if (msg.includes('unauthorized-domain')) {
        setError(
          'This website domain is not yet listed in Firebase Console -> Authentication -> Settings -> Authorized domains.'
        );
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNeedsPhoneEnableHint(false);

    const e164 = normalizePhoneNumber(phoneNumber, countryCode);
    const digitCount = e164.replace(/\D/g, '').length;
    if (!e164 || digitCount < 6 || digitCount > 16) {
      setError('Please enter a phone number with at least 6 digits (any format accepted).');
      return;
    }

    setLoading(true);
    try {
      if (!recaptchaVerifierRef.current && recaptchaContainerRef.current) {
        recaptchaVerifierRef.current = new RecaptchaVerifier(auth, recaptchaContainerRef.current, {
          size: 'invisible',
        });
      }
      if (!recaptchaVerifierRef.current) {
        throw new Error('Verification widget failed to initialize.');
      }
      const result = await signInWithPhoneNumber(auth, e164, recaptchaVerifierRef.current);
      setSentToNumber(e164);
      setConfirmation(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to send OTP.';
      if (
        msg.includes('operation-not-allowed') ||
        msg.includes('invalid-app-credential') ||
        msg.includes('captcha-check-failed')
      ) {
        setNeedsPhoneEnableHint(true);
      }
      setError(msg);
      if (recaptchaVerifierRef.current) {
        try {
          recaptchaVerifierRef.current.clear();
        } catch {
          // ignore
        }
        recaptchaVerifierRef.current = null;
      }
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmation) return;
    setError('');
    setLoading(true);
    try {
      const cleanedOtp = otpCode.replace(/\D/g, '').trim();
      await confirmation.confirm(cleanedOtp);
      setConfirmation(null);
      setOtpCode('');
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid verification code.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        className="w-full max-w-md rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] p-6 shadow-xl space-y-5"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="auth-modal-title" className="font-display text-xl font-semibold">
              Sign in for Cloud Sync
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              Access your notes across devices with encrypted cloud backup.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign-in modal"
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[var(--bg-subtle)]">
          <button
            type="button"
            onClick={() => {
              setMethod('phone');
              setError('');
            }}
            className={`px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              method === 'phone'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            Phone + OTP
          </button>
          <button
            type="button"
            onClick={() => {
              setMethod('google');
              setError('');
            }}
            className={`px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              method === 'google'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            Google Account
          </button>
        </div>

        {method === 'phone' ? (
          !confirmation ? (
            <form onSubmit={handleSendOtp} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[var(--text-muted)] mb-1.5">
                  Phone Number (any format: local, spaces, dashes, or +country)
                </label>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Country dialing code"
                    value={countryCode}
                    onChange={(e) => setCountryCode(e.target.value)}
                    className="w-36 shrink-0 text-xs py-2.5 px-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  >
                    <option value="custom">Auto / Custom (+)</option>
                    {ALL_COUNTRIES.map((c) => (
                      <option key={`${c.iso}-${c.code}`} value={c.code}>
                        {c.name} ({c.code})
                      </option>
                    ))}
                  </select>

                  <div className="relative flex-1">
                    <Phone className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      required
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      placeholder="(415) 555-2671 or +91 98765 43210"
                      className="w-full pl-9 pr-3 py-2.5 text-sm rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-primary)] font-mono focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                    />
                  </div>
                </div>
                <p className="text-xs text-[var(--text-muted)] mt-1.5">
                  {normalizedPreview
                    ? `Verifying as ${normalizedPreview} via SMS OTP.`
                    : 'Supports local, spaced, dashed, 00-prefix, and +E.164 formats.'}
                </p>
              </div>

              <div ref={recaptchaContainerRef} />

              <button
                type="submit"
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-sm font-medium bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-50 transition-opacity"
              >
                <span>{loading ? 'Sending OTP...' : 'Send OTP Code'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[var(--text-muted)] mb-1.5">
                  Enter 6-Digit OTP sent to {sentToNumber || normalizedPreview}
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    inputMode="numeric"
                    required
                    maxLength={8}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    placeholder="123456"
                    className="w-full pl-9 pr-3 py-2.5 text-sm rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-primary)] font-mono tracking-widest focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmation(null);
                    setOtpCode('');
                  }}
                  className="px-3 py-2.5 text-xs font-medium rounded-lg border border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)]"
                >
                  Change Number
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="flex-1 py-2.5 px-4 rounded-lg text-sm font-medium bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-50 transition-opacity"
                >
                  {loading ? 'Verifying...' : 'Verify & Sign In'}
                </button>
              </div>
            </form>
          )
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-[var(--text-muted)]">
              Sign in with your Google account for instant multi-device synchronization and cloud backups.
            </p>
            <button
              type="button"
              disabled={loading}
              onClick={handleGoogleSignIn}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-sm font-medium bg-[var(--accent)] text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-50 transition-opacity"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>{loading ? 'Connecting...' : 'Continue with Google'}</span>
            </button>
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300 space-y-2">
            <p>{error}</p>
            {needsPhoneEnableHint && (
              <p className="text-[11px] leading-relaxed">
                To use Phone OTP in your Firebase project, open the Firebase Console &rarr; Authentication &rarr; Sign-in method &rarr; enable <strong>Phone</strong> (and optionally add test numbers), or use the <strong>Google Account</strong> tab right now.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
