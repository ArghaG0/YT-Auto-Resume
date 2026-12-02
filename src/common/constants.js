/**
 * Constants, Selectors, and Configuration for YouTube Auto Resume
 */

export const SELECTORS = {
  POPUP_CONTAINER: 'ytd-popup-container',
  PAPER_DIALOG: 'tp-yt-paper-dialog',
  CONFIRM_DIALOG_RENDERER: 'yt-confirm-dialog-renderer',
  CONFIRM_BUTTON: '#confirm-button',
  BUTTON_RENDERER: 'yt-button-renderer',
  NATIVE_BUTTON: 'button',
  TITLE: '#dialog-header h2, .title, #title',
  CONTAINER_FALLBACK: 'body',

  // Ad Blocking Player & Compatibility Selectors
  MOVIE_PLAYER: '#movie_player, .html5-video-player',
  AD_OVERLAY: '.ytp-ad-player-overlay, .ytp-ad-module',
  AD_TEXT: '.ytp-ad-text',
  ERROR_SCREEN: '#error-screen, ytd-player-error-message-renderer',
  PLAYABILITY_ERROR: 'yt-playability-error-supported-renderers',
  ENFORCEMENT_BANNER: 'ytd-enforcement-message-view-model',
};

export const CSS_CLASSES = {
  COSMETIC_ACTIVE: 'yt-auto-resume-cosmetic-active',
};

export const DNR_RULESETS = {
  AD_BLOCKING: 'ad_blocking_rules',
};

export const DEFAULT_SETTINGS = {
  enabled: false,
  autoResumeEnabled: true,
  adBlockingEnabled: true,
  cosmeticFilteringEnabled: true,
  networkFilteringEnabled: true,
  inStreamAdHandlingEnabled: false,
  youtubeEnabled: true,
  youtubeMusicEnabled: false,
  diagnosticsEnabled: false,
};

export const STORAGE_KEYS = {
  SETTINGS: 'yt_auto_resume_settings',
  DIAGNOSTICS: 'yt_auto_resume_diagnostics',
};

export const DIAGNOSTIC_EVENTS = {
  // Lifecycle & Configuration
  CONTENT_SCRIPT_INITIALIZED: 'content_script_initialized',
  SETTINGS_UPDATED: 'settings_updated',
  NAVIGATION_RESET: 'navigation_reset',
  WINDOW_OCCLUDED: 'window_occluded',
  WINDOW_RESTORED: 'window_restored',

  // DOM Observation & Container Health
  CONTAINER_BOOTSTRAP_WATCHING: 'container_bootstrap_watching',
  CONTAINER_OBSERVED: 'container_observed',
  CONTAINER_DISCONNECTED: 'container_disconnected',
  CONTAINER_RECONNECTED: 'container_reconnected',

  // Debouncing & Throttling
  DEBOUNCE_MAX_WAIT_TRIGGERED: 'debounce_max_wait_triggered',

  // Detection & Gating (Inactivity)
  PROMPT_DETECTED: 'prompt_detected',
  PROMPT_CANDIDATE_NOT_VISIBLE: 'prompt_candidate_not_visible',
  PROMPT_ALREADY_HANDLED: 'prompt_already_handled',
  AMBIGUOUS_PROMPT_IGNORED: 'ambiguous_prompt_ignored',
  COOLDOWN_THROTTLED: 'cooldown_throttled',
  EVALUATION_SKIPPED_DISABLED: 'evaluation_skipped_disabled',

  // Button Resolution & Action (Inactivity)
  BUTTON_RESOLVED_SHADOW: 'button_resolved_shadow',
  BUTTON_NOT_FOUND: 'button_not_found',
  CONTINUE_CLICKED: 'continue_clicked',
  CLICK_DISPATCH_FAILED: 'click_dispatch_failed',

  // Playback Verification & Retries (Inactivity)
  PLAYBACK_VERIFIED: 'playback_verified',
  PLAYBACK_VERIFY_FAILED: 'playback_verify_failed',
  RETRY_ATTEMPTED: 'retry_attempted',
  RETRY_EXHAUSTED: 'retry_exhausted',
  ACTION_EXECUTION_ERROR: 'action_execution_error',

  // Ad Blocking Lifecycle & Compatibility
  AD_DETECTED: 'ad_detected',
  AD_ENDED: 'ad_ended',
  AD_AMBIGUOUS_STATE_IGNORED: 'ad_ambiguous_state_ignored',
  COSMETIC_FILTERING_TOGGLED: 'cosmetic_filtering_toggled',
  AD_COMPATIBILITY_WARNING_DETECTED: 'ad_compatibility_warning_detected',
  AD_CIRCUIT_BREAKER_TRIGGERED: 'ad_circuit_breaker_triggered',
  AD_COMPATIBILITY_RECOVERED: 'ad_compatibility_recovered',
  NETWORK_RULESET_SYNCED: 'network_ruleset_synced',
  IN_STREAM_AD_HANDLED: 'in_stream_ad_handled',
  IN_STREAM_AD_RESTORED: 'in_stream_ad_restored',
  IN_STREAM_AD_ERROR: 'in_stream_ad_error',
};

export const LIMITS = {
  MAX_DIAGNOSTICS_ENTRIES: 50,
  COOLDOWN_MS: 3000,
  DEBOUNCE_MS: 50,
  MAX_DEBOUNCE_WAIT_MS: 200,
  VERIFICATION_TIMEOUT_MS: 1500,
  MAX_RETRIES: 3,
  RETRY_DELAY_MS: 1000,
  SHADOW_MAX_DEPTH: 4,
  COMPATIBILITY_MAX_TRIPS: 3,
  IN_STREAM_MIN_PLAYBACK_RATE: 0.0625,
  IN_STREAM_MAX_PLAYBACK_RATE: 16,
  IN_STREAM_TARGET_PLAYBACK_RATE: 16,
};
