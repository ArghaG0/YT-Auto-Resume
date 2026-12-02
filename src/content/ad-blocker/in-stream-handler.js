/**
 * In-Stream Ad Mitigation Engine for YouTube Auto Resume (Phase 5)
 *
 * Implements state-preserving audio mute and Chromium-safe bounded playback-rate
 * acceleration strictly during verified in-stream ad states (.ad-showing / .ad-interrupting).
 *
 * Hard Boundaries:
 * - Zero Skip Ad button clicking, detection, or timer interaction.
 * - Zero arbitrary seeking (currentTime = duration) or main-world JSON/fetch patching.
 * - Fails closed on ambiguous player states, compatibility warnings, SPA transitions,
 *   settings toggles, and extension teardown.
 */

import { LIMITS } from '../../common/constants.js';

/**
 * Clamps a numeric playback rate within Chromium Blink's supported HTMLMediaElement range [0.0625, 16].
 * @param {number} rate
 * @returns {number}
 */
export function clampPlaybackRate(rate) {
  if (typeof rate !== 'number' || !Number.isFinite(rate)) {
    return 1;
  }
  return Math.min(Math.max(rate, LIMITS.IN_STREAM_MIN_PLAYBACK_RATE), LIMITS.IN_STREAM_MAX_PLAYBACK_RATE);
}

/**
 * Safely updates HTMLVideoElement.playbackRate, falling back cleanly if a browser/codec
 * throws NotSupportedError or rejects a higher multiplier.
 * @param {HTMLMediaElement|object} video
 * @param {number} desiredRate
 * @param {number[]} [fallbackRates=[]]
 * @returns {{ applied: boolean, rate: number|null, error?: string }}
 */
export function setPlaybackRateSafe(video, desiredRate, fallbackRates = []) {
  if (!video || typeof video.playbackRate !== 'number') {
    return { applied: false, rate: null, error: 'invalid_video_element' };
  }

  const target = clampPlaybackRate(desiredRate);
  const candidates = [target, ...fallbackRates.map((r) => clampPlaybackRate(r))]
    .filter((rate, idx, arr) => arr.indexOf(rate) === idx);

  let lastError = null;
  for (const candidate of candidates) {
    try {
      video.playbackRate = candidate;
      return { applied: true, rate: video.playbackRate };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return { applied: false, rate: null, error: lastError || 'playback_rate_rejected' };
}

export class InStreamAdHandler {
  /**
   * @param {object} [options]
   * @param {number} [options.targetPlaybackRate=LIMITS.IN_STREAM_TARGET_PLAYBACK_RATE]
   */
  constructor({ targetPlaybackRate = LIMITS.IN_STREAM_TARGET_PLAYBACK_RATE } = {}) {
    this.targetPlaybackRate = clampPlaybackRate(targetPlaybackRate);
    this.snapshot = null;
  }

  /**
   * Whether an in-stream ad state snapshot is currently active.
   * @returns {boolean}
   */
  isActive() {
    return Boolean(this.snapshot);
  }

  /**
   * Applies muted + accelerated playback during an active verified ad segment while preserving
   * the user's pre-ad mute and playbackRate settings across multi-ad pods.
   * @param {Element|null} playerElement
   * @param {{ state?: string, adUnitId?: string }} [detection]
   * @returns {{ applied: boolean, changed: boolean, muted?: boolean, playbackRate?: number, reason?: string, error?: string }}
   */
  apply(playerElement, detection) {
    if (detection?.state !== 'ad_playing' || !playerElement || typeof playerElement.querySelector !== 'function') {
      return { applied: false, changed: false, reason: 'inactive_or_invalid_state' };
    }

    const video = playerElement.querySelector('video');
    if (!video) {
      return { applied: false, changed: false, reason: 'video_not_found' };
    }

    // If YouTube replaced the <video> node while an earlier snapshot was active, restore old reference first
    if (this.snapshot && this.snapshot.video !== video) {
      this.restore();
    }

    if (!this.snapshot) {
      this.snapshot = {
        video,
        previousMuted: Boolean(video.muted),
        previousPlaybackRate: clampPlaybackRate(video.playbackRate),
        lastAppliedRate: null,
        adUnitId: detection.adUnitId || null,
      };
    } else if (detection.adUnitId) {
      this.snapshot.adUnitId = detection.adUnitId;
    }

    let muteChanged = false;
    try {
      if (!video.muted) {
        video.muted = true;
        muteChanged = true;
      }
    } catch {
      // Ignore readonly/mock property assignment failures
    }

    const expectedRate = this.snapshot.lastAppliedRate ?? this.targetPlaybackRate;
    let rateChanged = false;
    let rateError = null;

    if (video.playbackRate !== expectedRate) {
      const fallbacks = [8, 4].filter((r) => r < this.targetPlaybackRate);
      const rateOutcome = setPlaybackRateSafe(video, this.targetPlaybackRate, fallbacks);
      if (rateOutcome.applied) {
        this.snapshot.lastAppliedRate = rateOutcome.rate;
        rateChanged = true;
      } else {
        rateError = rateOutcome.error || 'playback_rate_failed';
      }
    }

    return {
      applied: true,
      changed: muteChanged || rateChanged,
      muted: Boolean(video.muted),
      playbackRate: video.playbackRate,
      ...(rateError ? { error: rateError } : {}),
    };
  }

  /**
   * Restores the user's pre-ad mute and playbackRate state cleanly.
   * @returns {{ restored: boolean, previousMuted?: boolean, previousPlaybackRate?: number, rateRestored?: boolean, error?: string }}
   */
  restore() {
    if (!this.snapshot) {
      return { restored: false };
    }

    const { video, previousMuted, previousPlaybackRate } = this.snapshot;
    this.snapshot = null;

    let muteError = null;
    try {
      if (video && video.muted !== previousMuted) {
        video.muted = previousMuted;
      }
    } catch (err) {
      muteError = err instanceof Error ? err.message : String(err);
    }

    const rateOutcome = setPlaybackRateSafe(video, previousPlaybackRate, [1]);

    return {
      restored: true,
      previousMuted,
      previousPlaybackRate,
      rateRestored: rateOutcome.applied,
      ...(muteError || rateOutcome.error ? { error: muteError || rateOutcome.error } : {}),
    };
  }
}
