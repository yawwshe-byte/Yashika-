import React, { useEffect, useRef } from 'react';
import type { MonetizationConfig } from '../types';

interface AdBannerProps {
  config: MonetizationConfig | null;
  isPro: boolean;
  isOwner: boolean;
  isOnline: boolean;
  onUpgradeClick: () => void;
  onAdImpression?: () => void;
}

declare global {
  interface Window {
    adsbygoogle?: Record<string, unknown>[];
  }
}

const VALID_ADSENSE_CLIENT = /^ca-pub-\d{10,20}$/;
const VALID_ADSENSE_SLOT = /^\d{6,20}$/;

export const AdBanner: React.FC<AdBannerProps> = ({
  config,
  isPro,
  isOwner,
  isOnline,
  onUpgradeClick,
  onAdImpression,
}) => {
  const pushedRef = useRef(false);
  const impressionLoggedRef = useRef(false);

  const shouldShow = Boolean((config?.adsEnabled ?? true) && !isPro && !isOwner && isOnline);
  const clientId = config?.adsenseClientId?.trim() || '';
  const slotId = config?.adsenseSlotId?.trim() || '';
  const hasValidAdSense =
    VALID_ADSENSE_CLIENT.test(clientId) && VALID_ADSENSE_SLOT.test(slotId);

  useEffect(() => {
    if (!shouldShow) return;
    if (!impressionLoggedRef.current && onAdImpression) {
      impressionLoggedRef.current = true;
      onAdImpression();
    }
    if (!hasValidAdSense) return;

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[data-scripta-adsense="1"]'
    );
    if (!existingScript) {
      const script = document.createElement('script');
      script.async = true;
      script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(
        clientId
      )}`;
      script.crossOrigin = 'anonymous';
      script.setAttribute('data-scripta-adsense', '1');
      document.head.appendChild(script);
    }

    if (!pushedRef.current) {
      pushedRef.current = true;
      try {
        (window.adsbygoogle = window.adsbygoogle || []).push({});
      } catch {
        // ignore AdSense script readiness errors in preview
      }
    }
  }, [shouldShow, hasValidAdSense, clientId, onAdImpression]);

  if (!shouldShow) return null;

  return (
    <aside
      aria-label="Sponsored banner"
      className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 flex flex-wrap items-center justify-between gap-3"
    >
      {hasValidAdSense ? (
        <div className="flex-1 min-w-[260px]">
          <div className="text-[11px] font-mono text-[var(--text-muted)] mb-1">
            Sponsored · Free Online Tier
          </div>
          <ins
            className="adsbygoogle block"
            style={{ display: 'block', minHeight: '64px' }}
            data-ad-client={clientId}
            data-ad-slot={slotId}
            data-ad-format="auto"
            data-full-width-responsive="true"
          />
        </div>
      ) : (
        <div className="text-xs text-[var(--text-muted)]">
          <span className="font-semibold text-[var(--text-primary)] mr-1.5">
            Free Online Plan
          </span>
          <span>
            Supports ad-free unlimited handwriting OCR, PDF analysis &amp; live translation with Pro.
          </span>
        </div>
      )}

      <button
        type="button"
        onClick={onUpgradeClick}
        className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[var(--accent-soft)] text-[var(--accent)] hover:opacity-90 whitespace-nowrap shrink-0"
      >
        Remove Ads &amp; Go Pro
      </button>
    </aside>
  );
};
