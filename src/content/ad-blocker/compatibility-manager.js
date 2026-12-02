/**
 * YouTube Compatibility Manager & Fail-Closed Circuit Breaker
 *
 * Detects playback failures, player error screens, and anti-adblock enforcement warnings,
 * rolling back ad-blocking interventions cleanly to protect normal video playback and
 * prevent repeated recovery loops. Does NOT circumvent DRM, paywalls, or access controls.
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
 * Inspects scoped YouTube DOM elements for active compatibility/playback errors
 * or anti-adblock enforcement notices.
 * @param {Document|Element} [root=document]
 * @returns {{
 *   detected: boolean,
 *   type?: 'enforcement_warning' | 'playability_error' | 'player_error_screen',
 *   selector?: string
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

  return { detected: false };
}

export class CompatibilityManager {
  /**
   * @param {object} [options]
   * @param {number} [options.maxTrips=LIMITS.COMPATIBILITY_MAX_TRIPS]
   * @param {(issue: { type: string, selector: string, tripCount: number, stickyDisabled: boolean }) => void} [options.onTrip]
   */
  constructor({ maxTrips = LIMITS.COMPATIBILITY_MAX_TRIPS, onTrip } = {}) {
    this.maxTrips = maxTrips;
    this.onTrip = typeof onTrip === 'function' ? onTrip : null;
    this.circuitTripped = false;
    this.stickyDisabled = false;
    this.tripCount = 0;
    this.lastIssue = null;
    this.errorObserver = null;
    this.observedErrorNode = null;
  }

  /**
   * Indicates whether Ad Blocking interventions are currently allowed.
   * Note: Does NOT gate the independent Auto Resume subsystem.
   * @returns {boolean}
   */
  isFilteringAllowed() {
    return !this.circuitTripped && !this.stickyDisabled;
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
   * Evaluates current compatibility state and trips the fail-closed circuit breaker if needed.
   * Guards against duplicate triggers and infinite recovery loops.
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

    this.circuitTripped = true;
    this.tripCount += 1;
    if (this.tripCount >= this.maxTrips) {
      this.stickyDisabled = true;
    }

    const payload = {
      type: issue.type,
      selector: issue.selector,
      tripCount: this.tripCount,
      stickyDisabled: this.stickyDisabled,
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
    });

    return { tripped: true, issue: payload };
  }

  /**
   * Evaluates safe recovery across SPA navigation.
   * Refuses automatic re-enabling once `stickyDisabled` is reached to prevent loops.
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
      await this.evaluate(root);
      return false;
    }

    if (this.circuitTripped) {
      this.circuitTripped = false;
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
