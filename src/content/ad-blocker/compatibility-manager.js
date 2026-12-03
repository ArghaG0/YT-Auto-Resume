/**
 * YouTube Compatibility Manager & Selective Fail-Closed Circuit Breaker (Phase 6)
 *
 * Monitors watch-page player health, media errors, anti-adblock enforcement notices,
 * and SPA navigation integrity. Performs **selective tier rollback** (disabling cosmetic
 * filtering first on enforcement warnings before escalating to network rollback) while
 * leaving the independent Auto Resume subsystem completely uninterrupted.
 * Does NOT circumvent DRM, paywalls, bait checks, or access controls.
 */

import { SELECTORS, DIAGNOSTIC_EVENTS, LIMITS } from '../../common/constants.js';
import { checkVisualVisibility } from '../../common/visibility.js';
import { logDiagnosticEvent } from '../../common/logger.js';

/**
 * Checks whether an element is visually rendered and not marked hidden.
 * @param {Element|null} el
 * @returns {boolean}
 */
function isCompatibilityElementActive(el) {
  if (!el || !el.isConnected) return false;
  if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') {
    return false;
  }
  return checkVisualVisibility(el).isVisible;
}

/**
 * Inspects scoped YouTube DOM elements for playback failures, media stream errors,
 * or anti-adblock enforcement notices.
 * @param {Document|Element} [root=document]
 * @returns {{
 *   detected: boolean,
 *   type?: 'enforcement_warning' | 'playability_error' | 'player_error_screen' | 'playback_media_error',
 *   selector?: string,
 *   mediaErrorCode?: number
 * }}
 */
export function detectCompatibilityIssue(root = typeof document !== 'undefined' ? document : null) {
  if (!root || typeof root.querySelector !== 'function') {
    return { detected: false };
  }

  // 1. Enforcement notices (e.g. ytd-enforcement-message-view-model)
  const enforcementEl = root.querySelector(SELECTORS.ENFORCEMENT_BANNER);
  if (isCompatibilityElementActive(enforcementEl)) {
    return {
      detected: true,
      type: 'enforcement_warning',
      selector: SELECTORS.ENFORCEMENT_BANNER,
    };
  }

  // 2. Playability error renderers
  const playabilityEl = root.querySelector(SELECTORS.PLAYABILITY_ERROR);
  if (isCompatibilityElementActive(playabilityEl)) {
    return {
      detected: true,
      type: 'playability_error',
      selector: SELECTORS.PLAYABILITY_ERROR,
    };
  }

  // 3. Generic player error screen
  const errorScreenEl = root.querySelector(SELECTORS.ERROR_SCREEN);
  if (isCompatibilityElementActive(errorScreenEl)) {
    return {
      detected: true,
      type: 'player_error_screen',
      selector: SELECTORS.ERROR_SCREEN,
    };
  }

  // 4. Fatal HTMLVideoElement MediaError inside active player
  const videoEl = root.querySelector('#movie_player video, .html5-video-player video, video');
  if (videoEl && videoEl.isConnected && videoEl.error && typeof videoEl.error.code === 'number') {
    return {
      detected: true,
      type: 'playback_media_error',
      selector: 'video',
      mediaErrorCode: videoEl.error.code,
    };
  }

  return { detected: false };
}

export class CompatibilityManager {
  /**
   * @param {object} [options]
   * @param {number} [options.maxTrips=LIMITS.COMPATIBILITY_MAX_TRIPS]
   * @param {(issue: { type: string, selector?: string, tripCount: number, stickyDisabled: boolean, disabledTiers: { cosmetic: boolean, network: boolean } }) => void} [options.onTrip]
   */
  constructor({ maxTrips = LIMITS.COMPATIBILITY_MAX_TRIPS, onTrip } = {}) {
    this.maxTrips = maxTrips;
    this.onTrip = typeof onTrip === 'function' ? onTrip : null;
    this.circuitTripped = false;
    this.stickyDisabled = false;
    this.tripCount = 0;
    this.lastIssue = null;
    this.disabledTiers = {
      cosmetic: false,
      network: false,
    };
    this.errorObserver = null;
    this.observedErrorNode = null;
  }

  /**
   * Indicates whether full unfiltered Ad Blocking is active (neither tripped nor sticky-disabled).
   * Note: Does NOT gate the independent Auto Resume subsystem.
   * @returns {boolean}
   */
  isFilteringAllowed() {
    return !this.circuitTripped && !this.stickyDisabled;
  }

  /**
   * Selective tier check: returns whether a specific ad-blocking tier ('cosmetic' | 'network')
   * remains permitted under the current compatibility state.
   * @param {'cosmetic'|'network'} tier
   * @returns {boolean}
   */
  isTierAllowed(tier) {
    if (this.stickyDisabled) return false;
    return !this.disabledTiers[tier];
  }

  /**
   * Updates selective tier rollback state based on failure type and escalation depth.
   * Enforcement warnings roll back cosmetic filtering first; persistent failures or
   * playback/navigation faults disable both cosmetic and network tiers.
   * @param {string} issueType
   */
  applySelectiveTierRollback(issueType) {
    if (issueType === 'enforcement_warning' && !this.disabledTiers.cosmetic) {
      this.disabledTiers.cosmetic = true;
      return;
    }
    this.disabledTiers.cosmetic = true;
    this.disabledTiers.network = true;
  }

  /**
   * Attaches an attribute-only observer directly on #error-screen (zero subtree watching).
   * @param {Document|Element} [root=document]
   */
  attachScopedErrorObserver(root = typeof document !== 'undefined' ? document : null) {
    if (!root || typeof root.querySelector !== 'function' || typeof MutationObserver === 'undefined') {
      return;
    }

    const errorNode = root.querySelector(SELECTORS.ERROR_SCREEN);
    if (!errorNode || !errorNode.isConnected) {
      return;
    }
    if (this.observedErrorNode === errorNode && this.errorObserver) {
      return;
    }

    if (this.errorObserver) {
      this.errorObserver.disconnect();
    }

    this.observedErrorNode = errorNode;
    this.errorObserver = new MutationObserver(() => {
      this.evaluate(root);
    });

    this.errorObserver.observe(errorNode, {
      attributes: true,
      attributeFilter: ['hidden', 'style', 'class', 'aria-hidden'],
    });
  }

  /**
   * Records a trip event cleanly, applying selective tier rollback and invoking `onTrip`.
   * @param {{ type: string, selector?: string, [key: string]: any }} issue
   * @returns {Promise<{ tripped: boolean, issue: object }>}
   */
  async recordTrip(issue) {
    this.circuitTripped = true;
    this.tripCount += 1;
    this.applySelectiveTierRollback(issue.type);

    if (this.tripCount >= this.maxTrips) {
      this.stickyDisabled = true;
      this.disabledTiers.cosmetic = true;
      this.disabledTiers.network = true;
    }

    const payload = {
      type: issue.type,
      selector: issue.selector,
      tripCount: this.tripCount,
      stickyDisabled: this.stickyDisabled,
      disabledTiers: { ...this.disabledTiers },
    };
    this.lastIssue = payload;

    await logDiagnosticEvent(DIAGNOSTIC_EVENTS.AD_COMPATIBILITY_WARNING_DETECTED, payload);

    if (this.onTrip) {
      try {
        await this.onTrip(payload);
      } catch (err) {
        console.error('[YouTube Auto Resume] Compatibility rollback error:', err);
      }
    }

    await logDiagnosticEvent(DIAGNOSTIC_EVENTS.AD_CIRCUIT_BREAKER_TRIGGERED, {
      reason: issue.type,
      tripCount: this.tripCount,
      stickyDisabled: this.stickyDisabled,
      disabledTiers: { ...this.disabledTiers },
    });

    return { tripped: true, issue: payload };
  }

  /**
   * Explicitly records a watch-page SPA navigation or player-attachment fault.
   * Prevents duplicate trips if already tripped in the current page state.
   * @param {string} [reason='navigation_player_missing']
   */
  async reportNavigationFault(reason = 'navigation_player_missing') {
    if (this.circuitTripped || this.stickyDisabled) {
      return { tripped: true, issue: this.lastIssue || undefined };
    }
    return this.recordTrip({ type: 'navigation_fault', selector: reason });
  }

  /**
   * Evaluates current compatibility state and trips the fail-closed circuit breaker if needed.
   * Guards against duplicate triggers on the same page state.
   * @param {Document|Element} [root=document]
   * @returns {Promise<{ tripped: boolean, issue?: object }>}
   */
  async evaluate(root = typeof document !== 'undefined' ? document : null) {
    if (this.circuitTripped || this.stickyDisabled) {
      return { tripped: true, issue: this.lastIssue || undefined };
    }

    const issue = detectCompatibilityIssue(root);
    if (!issue.detected) {
      return { tripped: false };
    }

    return this.recordTrip(issue);
  }

  /**
   * Evaluates safe recovery or escalation across SPA navigation.
   * If a warning persists across navigation after cosmetic rollback, escalates to network
   * rollback until `stickyDisabled` locks out recovery loops permanently for the session.
   * @param {Document|Element} [root=document]
   * @returns {Promise<boolean>} True if recovered to normal filtering state
   */
  async handleNavigation(root = typeof document !== 'undefined' ? document : null) {
    if (this.stickyDisabled) {
      this.circuitTripped = true;
      return false;
    }

    const issue = detectCompatibilityIssue(root);
    if (issue.detected) {
      await this.recordTrip(issue);
      return false;
    }

    if (this.circuitTripped) {
      this.circuitTripped = false;
      this.disabledTiers = { cosmetic: false, network: false };
      this.lastIssue = null;
      await logDiagnosticEvent(DIAGNOSTIC_EVENTS.AD_COMPATIBILITY_RECOVERED, {
        tripCount: this.tripCount,
      });
      return true;
    }

    return false;
  }

  /**
   * Resets transient and sticky locks (e.g., on explicit user setting re-enable or destroy).
   */
  reset() {
    this.circuitTripped = false;
    this.stickyDisabled = false;
    this.tripCount = 0;
    this.lastIssue = null;
    this.disabledTiers = { cosmetic: false, network: false };
  }

  /**
   * Disconnects scoped observers and clears state.
   */
  destroy() {
    if (this.errorObserver) {
      this.errorObserver.disconnect();
      this.errorObserver = null;
    }
    this.observedErrorNode = null;
    this.reset();
  }
}
