import { describe, it, expect } from 'vitest';
import { SELECTORS, CSS_CLASSES, DNR_RULESETS, DEFAULT_SETTINGS, STORAGE_KEYS, DIAGNOSTIC_EVENTS, LIMITS } from '../src/common/constants.js';

describe('constants.js - Configuration & Observability Event Schema', () => {
  it('defines valid DOM selectors for YouTube elements without Auto Skip selectors', () => {
    expect(SELECTORS.POPUP_CONTAINER).toBe('ytd-popup-container');
    expect(SELECTORS.CONFIRM_DIALOG_RENDERER).toBe('yt-confirm-dialog-renderer');
    expect(SELECTORS.CONFIRM_BUTTON).toBe('#confirm-button');
    expect(SELECTORS.NATIVE_BUTTON).toBe('button');
    expect(SELECTORS.MOVIE_PLAYER).toContain('#movie_player');
    expect(SELECTORS.AD_OVERLAY).toContain('.ytp-ad-player-overlay');
    expect(SELECTORS.ERROR_SCREEN).toContain('#error-screen');
    expect(SELECTORS.PLAYABILITY_ERROR).toBe('yt-playability-error-supported-renderers');
    expect(SELECTORS.ENFORCEMENT_BANNER).toBe('ytd-enforcement-message-view-model');
    expect(CSS_CLASSES.COSMETIC_ACTIVE).toBe('yt-auto-resume-cosmetic-active');
    expect(CSS_CLASSES.COSMETIC_TIER_PROMOTED).toBe('yt-auto-resume-tier-promoted');
    expect(DNR_RULESETS.CORE_EXCLUSIONS).toBe('core_exclusions');
    expect(DNR_RULESETS.NETWORK_ADS).toBe('network_ads');
    expect(SELECTORS.SKIP_BUTTONS).toBeUndefined();
    expect(SELECTORS.SKIP_BUTTON_CONTAINER).toBeUndefined();
    expect(SELECTORS.AD_PREVIEW).toBeUndefined();
  });

  it('defines correct default settings schema without autoClickSkip', () => {
    expect(DEFAULT_SETTINGS).toEqual({
      enabled: false,
      autoResumeEnabled: true,
      adBlockingEnabled: true,
      cosmeticFilteringEnabled: true,
      networkFilteringEnabled: true,
      youtubeEnabled: true,
      youtubeMusicEnabled: false,
      diagnosticsEnabled: false,
    });
    expect(DEFAULT_SETTINGS.autoClickSkip).toBeUndefined();
    expect(DEFAULT_SETTINGS.inStreamAdHandlingEnabled).toBeUndefined();
  });

  it('defines valid storage keys', () => {
    expect(STORAGE_KEYS.SETTINGS).toBe('yt_auto_resume_settings');
    expect(STORAGE_KEYS.DIAGNOSTICS).toBe('yt_auto_resume_diagnostics');
    expect(STORAGE_KEYS.FILTER_LIST_STATE).toBe('yt_auto_resume_filter_lists');
    expect(STORAGE_KEYS.EXCEPTIONS).toBe('yt_auto_resume_exceptions');
  });

  it('contains complete diagnostic event constants without Auto Skip click events', () => {
    const requiredEvents = [
      // Lifecycle
      'content_script_initialized',
      'settings_updated',
      'navigation_reset',
      'window_occluded',
      'window_restored',
      // Container
      'container_bootstrap_watching',
      'container_observed',
      'container_disconnected',
      'container_reconnected',
      // Debounce
      'debounce_max_wait_triggered',
      // Detection & Gating
      'prompt_detected',
      'prompt_candidate_not_visible',
      'prompt_already_handled',
      'ambiguous_prompt_ignored',
      'cooldown_throttled',
      'evaluation_skipped_disabled',
      // Button
      'button_resolved_shadow',
      'button_not_found',
      // Click
      'continue_clicked',
      'click_dispatch_failed',
      // Verification & Retries
      'playback_verified',
      'playback_verify_failed',
      'retry_attempted',
      'retry_exhausted',
      'action_execution_error',
      // Ad Blocking Detection & Lifecycle
      'ad_detected',
      'ad_ended',
      'ad_ambiguous_state_ignored',
      'cosmetic_filtering_toggled',
      'ad_compatibility_warning_detected',
      'ad_circuit_breaker_triggered',
      'ad_compatibility_recovered',
      'network_ruleset_synced',
      'filter_list_updated',
      'ad_exception_updated',
    ];

    const values = Object.values(DIAGNOSTIC_EVENTS);
    for (const evt of requiredEvents) {
      expect(values).toContain(evt);
    }

    // Ensure Auto Skip and playback-rate acceleration events are removed
    expect(values).not.toContain('ad_skip_clicked');
    expect(values).not.toContain('ad_skip_verified');
    expect(values).not.toContain('ad_skip_countdown_active');
    expect(values).not.toContain('ad_deduplication_throttled');
    expect(values).not.toContain('in_stream_ad_handled');
    expect(values).not.toContain('in_stream_ad_restored');
    expect(values).not.toContain('in_stream_ad_error');
  });

  it('defines robust timing limits without skip or playback-rate speedup limits', () => {
    expect(LIMITS.MAX_DIAGNOSTICS_ENTRIES).toBe(50);
    expect(LIMITS.DEBOUNCE_MS).toBe(50);
    expect(LIMITS.MAX_DEBOUNCE_WAIT_MS).toBe(200);
    expect(LIMITS.VERIFICATION_TIMEOUT_MS).toBe(1500);
    expect(LIMITS.MAX_RETRIES).toBe(3);
    expect(LIMITS.RETRY_DELAY_MS).toBe(1000);
    expect(LIMITS.SHADOW_MAX_DEPTH).toBe(4);
    expect(LIMITS.COMPATIBILITY_MAX_TRIPS).toBe(3);
    expect(LIMITS.AD_MAX_SKIP_RETRIES).toBeUndefined();
    expect(LIMITS.IN_STREAM_MIN_PLAYBACK_RATE).toBeUndefined();
    expect(LIMITS.IN_STREAM_MAX_PLAYBACK_RATE).toBeUndefined();
    expect(LIMITS.IN_STREAM_TARGET_PLAYBACK_RATE).toBeUndefined();
  });
});
