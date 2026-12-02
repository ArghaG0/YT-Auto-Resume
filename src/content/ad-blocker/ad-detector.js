/**
 * Ad State Detection Engine for YouTube Auto Resume
 * Multi-Signal Ad Detection (Fail-Closed, Zero Skip Button Clicking)
 */

import { SELECTORS } from '../../common/constants.js';
import { checkVisualVisibility } from '../../common/visibility.js';

/**
 * Derives a discrete identifier for an advertisement slot or pod.
 * @param {Element} playerElement
 * @param {Element} [overlayElement]
 * @returns {string}
 */
export function deriveAdUnitId(playerElement, overlayElement) {
  if (!playerElement) return 'ad-unknown';

  // 1. Check for pod badge / text (e.g. "Ad 1 of 2", "Ad 2 of 2")
  const textContainer = overlayElement?.querySelector?.(SELECTORS.AD_TEXT) ||
                        playerElement.querySelector(SELECTORS.AD_TEXT);
  const textContent = textContainer?.textContent?.trim?.() || '';

  const podMatch = textContent.match(/(\d+)\s*(?:of|\/)\s*(\d+)/i);
  if (podMatch) {
    return `ad-pod-${podMatch[1]}-of-${podMatch[2]}`;
  }

  // 2. Check for ad title or advertiser badge text
  const simpleBadge = overlayElement?.querySelector?.('.ytp-ad-simple-ad-badge') ||
                      playerElement.querySelector('.ytp-ad-simple-ad-badge');
  if (simpleBadge?.textContent?.trim?.()) {
    const badgeText = simpleBadge.textContent.trim().replace(/\s+/g, '-').slice(0, 20);
    return `ad-${badgeText}`;
  }

  // 3. Check video source as fallback
  const video = playerElement.querySelector('video');
  if (video?.src) {
    const srcKey = video.src.slice(-20).replace(/[^a-zA-Z0-9]/g, '');
    if (srcKey) return `ad-src-${srcKey}`;
  }

  return 'ad-unit-default';
}

/**
 * Detects whether an advertisement is actively playing using multi-signal correlation.
 * Fails closed if signals are ambiguous. Does NOT locate or interact with skip buttons.
 * @param {Document|Element} [root=document]
 * @returns {{
 *   isAdPlaying: boolean,
 *   state: 'not_found' | 'ad_playing' | 'ambiguous',
 *   playerElement?: Element,
 *   overlayElement?: Element,
 *   adUnitId?: string,
 *   reason?: string,
 *   details?: Record<string, any>
 * }}
 */
export function detectAdState(root = document) {
  const player = root.querySelector ? root.querySelector(SELECTORS.MOVIE_PLAYER) : null;
  if (!player) {
    return { isAdPlaying: false, state: 'not_found', reason: 'player_not_found' };
  }

  const classList = player.classList;
  const hasAdShowing = classList.contains('ad-showing');
  const hasAdInterrupting = classList.contains('ad-interrupting');
  const hasPlayerAdClass = hasAdShowing || hasAdInterrupting;

  const overlay = player.querySelector(SELECTORS.AD_OVERLAY);

  if (!hasPlayerAdClass) {
    if (overlay && checkVisualVisibility(overlay).isVisible) {
      return {
        isAdPlaying: false,
        state: 'ambiguous',
        playerElement: player,
        overlayElement: overlay,
        reason: 'overlay_present_without_player_ad_class',
        details: { classList: Array.from(classList) },
      };
    }
    return { isAdPlaying: false, state: 'not_found', playerElement: player };
  }

  const adUnitId = deriveAdUnitId(player, overlay);

  return {
    isAdPlaying: true,
    state: 'ad_playing',
    playerElement: player,
    overlayElement: overlay || undefined,
    adUnitId,
    details: {
      hasAdShowing,
      hasAdInterrupting,
      hasOverlay: Boolean(overlay),
    },
  };
}
