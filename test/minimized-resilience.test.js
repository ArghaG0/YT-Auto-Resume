import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { YouTubeAutoResumeCoordinator } from '../src/content/content.js';
import { getDiagnosticLogs } from '../src/common/logger.js';
import { LIMITS } from '../src/common/constants.js';

describe('minimized-resilience.test.js - Minimized Window & Verification Suite', () => {
  let coordinator;
  let mockStorage = {};
  let storageListeners = [];

  beforeEach(() => {
    storageListeners = [];
    mockStorage = {
      yt_auto_resume_settings: {
        enabled: true,
        youtubeEnabled: true,
        youtubeMusicEnabled: false,
        diagnosticsEnabled: true,
      },
      yt_auto_resume_diagnostics: [],
    };

    globalThis.chrome = {
      storage: {
        local: {
          get: vi.fn(async (keys) => {
            if (typeof keys === 'string') return { [keys]: mockStorage[keys] };
            return { ...mockStorage };
          }),
          set: vi.fn(async (items) => {
            Object.assign(mockStorage, items);
          }),
        },
        onChanged: {
          addListener: vi.fn((fn) => storageListeners.push(fn)),
          removeListener: vi.fn(),
        },
      },
    };

    document.body.innerHTML = '';
    coordinator = new YouTubeAutoResumeCoordinator();
  });

  afterEach(() => {
    coordinator.destroy();
    vi.restoreAllMocks();
  });

  function createMockPromptDialog(onBtnClick) {
    const dialog = document.createElement('tp-yt-paper-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.style.display = 'block';

    const renderer = document.createElement('yt-confirm-dialog-renderer');
    const header = document.createElement('div');
    header.innerHTML = '<h2>Video paused. Continue watching?</h2>';

    const btnContainer = document.createElement('div');
    btnContainer.id = 'confirm-button';

    const btn = document.createElement('button');
    btn.textContent = 'Yes';
    if (onBtnClick) {
      btn.addEventListener('click', onBtnClick);
    }

    btnContainer.appendChild(btn);
    renderer.appendChild(header);
    renderer.appendChild(btnContainer);
    dialog.appendChild(renderer);

    return dialog;
  }

  it('verifies playback resumption when video element resumes playing', async () => {
    const popupContainer = document.createElement('ytd-popup-container');
    document.body.appendChild(popupContainer);

    // Create mock video element in paused state
    const video = document.createElement('video');
    Object.defineProperty(video, 'paused', { value: true, writable: true });
    Object.defineProperty(video, 'readyState', { value: 4, writable: true });
    document.body.appendChild(video);

    await coordinator.init();

    // When button is clicked, simulate YouTube resuming the video
    const dialog = createMockPromptDialog(() => {
      video.paused = false;
      video.dispatchEvent(new Event('playing'));
    });

    popupContainer.appendChild(dialog);

    // Wait for bounded debounce + verification
    await new Promise((resolve) => setTimeout(resolve, 80));

    const logs = await getDiagnosticLogs();
    const eventNames = logs.map((l) => l.event);

    expect(eventNames).toContain('prompt_detected');
    expect(eventNames).toContain('continue_clicked');
    expect(eventNames).toContain('playback_verified');
    expect(coordinator.deduplicator.canAct(dialog.querySelector('yt-confirm-dialog-renderer'))).toBe(false);
  });

  it('unmarks prompt and attempts retries when video fails to resume', async () => {
    // Shorten verification and retry timeouts for fast test execution
    const origVerify = LIMITS.VERIFICATION_TIMEOUT_MS;
    const origDelay = LIMITS.RETRY_DELAY_MS;
    LIMITS.VERIFICATION_TIMEOUT_MS = 60;
    LIMITS.RETRY_DELAY_MS = 40;

    try {
      const popupContainer = document.createElement('ytd-popup-container');
      document.body.appendChild(popupContainer);

      // Video remains paused
      const video = document.createElement('video');
      Object.defineProperty(video, 'paused', { value: true, writable: true });
      document.body.appendChild(video);

      await coordinator.init();

      let clickAttempts = 0;
      const dialog = createMockPromptDialog(() => {
        clickAttempts++;
      });

      popupContainer.appendChild(dialog);

      // Wait for all 3 retry attempts and exhaustion event deterministically under CI/CPU load
      await vi.waitFor(async () => {
        const logs = await getDiagnosticLogs();
        const eventNames = logs.map((l) => l.event);
        expect(clickAttempts).toBe(3);
        expect(eventNames).toContain('retry_attempted');
        expect(eventNames).toContain('playback_verify_failed');
        expect(eventNames).toContain('retry_exhausted');
      }, { timeout: 2000, interval: 25 });

      // Crucial: deduplicator unmarks prompt on exhaustion so subsequent DOM changes can retry
      const renderer = dialog.querySelector('yt-confirm-dialog-renderer');
      expect(renderer.hasAttribute('data-auto-resume-handled')).toBe(false);
    } finally {
      LIMITS.VERIFICATION_TIMEOUT_MS = origVerify;
      LIMITS.RETRY_DELAY_MS = origDelay;
    }
  });

  it('recovers from transient failure when video resumes on second retry attempt', async () => {
    const origVerify = LIMITS.VERIFICATION_TIMEOUT_MS;
    const origDelay = LIMITS.RETRY_DELAY_MS;
    LIMITS.VERIFICATION_TIMEOUT_MS = 50;
    LIMITS.RETRY_DELAY_MS = 30;

    try {
      const popupContainer = document.createElement('ytd-popup-container');
      document.body.appendChild(popupContainer);

      const video = document.createElement('video');
      Object.defineProperty(video, 'paused', { value: true, writable: true });
      document.body.appendChild(video);

      await coordinator.init();

      let clickCount = 0;
      const dialog = createMockPromptDialog(() => {
        clickCount++;
        if (clickCount === 2) {
          // On second attempt, YouTube resumes playback
          video.paused = false;
          video.dispatchEvent(new Event('playing'));
        }
      });

      popupContainer.appendChild(dialog);

      // Wait for 1st attempt failure + 2nd attempt success deterministically
      await vi.waitFor(async () => {
        const logs = await getDiagnosticLogs();
        const eventNames = logs.map((l) => l.event);
        expect(clickCount).toBe(2);
        expect(eventNames).toContain('retry_attempted');
        expect(eventNames).toContain('playback_verified');
        expect(eventNames).not.toContain('retry_exhausted');
      }, { timeout: 2000, interval: 25 });
    } finally {
      LIMITS.VERIFICATION_TIMEOUT_MS = origVerify;
      LIMITS.RETRY_DELAY_MS = origDelay;
    }
  });

  it('flushes immediately on dialog injection to bypass background timer clamping', async () => {
    const popupContainer = document.createElement('ytd-popup-container');
    document.body.appendChild(popupContainer);

    await coordinator.init();

    let clicked = false;
    const dialog = createMockPromptDialog(() => {
      clicked = true;
    });

    popupContainer.appendChild(dialog);

    // Directly call handleMutations simulating a MutationRecord with addedNodes containing the dialog
    coordinator.handleMutations(popupContainer, [
      {
        type: 'childList',
        addedNodes: [dialog],
      },
    ]);

    // Wait a brief tick for async evaluatePrompt to finish
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(clicked).toBe(true);
  });

  it('tracks container disconnection and re-bootstraps observer when container is detached', async () => {
    const popupContainer = document.createElement('ytd-popup-container');
    document.body.appendChild(popupContainer);

    await coordinator.init();
    expect(coordinator.scopedObserver).not.toBeNull();

    // Detach container from DOM (simulating YouTube SPA route transition)
    popupContainer.remove();

    // Trigger health check
    const isHealthy = coordinator.checkContainerHealth(popupContainer);
    expect(isHealthy).toBe(false);

    // Wait for async logDiagnosticEvent to resolve
    await new Promise((resolve) => setTimeout(resolve, 20));

    const logs = await getDiagnosticLogs();
    const eventNames = logs.map((l) => l.event);
    expect(eventNames).toContain('container_disconnected');
    expect(coordinator.bootstrapObserver).not.toBeNull();

    // Inject replacement container
    const replacementContainer = document.createElement('ytd-popup-container');
    document.body.appendChild(replacementContainer);

    // Wait for bootstrap observer to detect replacement
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(coordinator.scopedObserver).not.toBeNull();
    const updatedLogs = await getDiagnosticLogs();
    const updatedEventNames = updatedLogs.map((l) => l.event);
    expect(updatedEventNames).toContain('container_reconnected');
  });

  it('records window occlusion state changes when visibilitychange fires', async () => {
    await coordinator.init();

    // Simulate window minimized
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));

    // Wait for async storage write
    await new Promise((resolve) => setTimeout(resolve, 20));

    let logs = await getDiagnosticLogs();
    let eventNames = logs.map((l) => l.event);
    expect(eventNames).toContain('window_occluded');

    // Simulate window restored
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));

    await new Promise((resolve) => setTimeout(resolve, 20));

    logs = await getDiagnosticLogs();
    eventNames = logs.map((l) => l.event);
    expect(eventNames).toContain('window_restored');
  });

  it('records structured video diagnostics before and after click including prompt track boundary position', async () => {
    const popupContainer = document.createElement('ytd-popup-container');
    document.body.appendChild(popupContainer);

    // Set mock window.location
    delete window.location;
    window.location = new URL('https://www.youtube.com/watch?v=dQw4w9WgXcQ');

    const video = document.createElement('video');
    Object.defineProperty(video, 'paused', { value: true, writable: true });
    Object.defineProperty(video, 'currentTime', { value: 238.5, writable: true });
    Object.defineProperty(video, 'duration', { value: 240.0, writable: true });
    Object.defineProperty(video, 'readyState', { value: 4, writable: true });
    document.body.appendChild(video);

    await coordinator.init();

    const dialog = createMockPromptDialog(() => {
      video.paused = false;
      video.currentTime = 239.0;
      video.dispatchEvent(new Event('playing'));
    });

    popupContainer.appendChild(dialog);

    await new Promise((resolve) => setTimeout(resolve, 80));

    const logs = await getDiagnosticLogs();
    const clickEvent = logs.find((l) => l.event === 'continue_clicked');
    const verifiedEvent = logs.find((l) => l.event === 'playback_verified');

    expect(clickEvent).toBeDefined();
    const clickDetails = JSON.parse(clickEvent.details);
    expect(clickDetails.buttonId).toBe('confirm-button');
    expect(clickDetails.selector).toBe('#confirm-button button');
    expect(clickDetails.videoBefore.videoId).toBe('dQw4w9WgXcQ');
    expect(clickDetails.videoBefore.currentTime).toBe(238.5);
    expect(clickDetails.videoBefore.duration).toBe(240);

    expect(verifiedEvent).toBeDefined();
    const verifiedDetails = JSON.parse(verifiedEvent.details);
    expect(verifiedDetails.videoAfter.paused).toBe(false);
    expect(verifiedDetails.dialogDismissed).toBeDefined();
  });

  it('strictly ignores skip or next-video dialogs in playlists and records ambiguous event with text snippet', async () => {
    const popupContainer = document.createElement('ytd-popup-container');
    document.body.appendChild(popupContainer);

    await coordinator.init();

    let clickCount = 0;
    const dialog = document.createElement('tp-yt-paper-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.style.display = 'block';

    const renderer = document.createElement('yt-confirm-dialog-renderer');
    const header = document.createElement('div');
    header.innerHTML = '<h2>Skip to next video in playlist?</h2>';

    const btnContainer = document.createElement('div');
    btnContainer.id = 'confirm-button';
    const btn = document.createElement('button');
    btn.textContent = 'Skip';
    btn.addEventListener('click', () => { clickCount++; });
    btnContainer.appendChild(btn);

    renderer.appendChild(header);
    renderer.appendChild(btnContainer);
    dialog.appendChild(renderer);
    popupContainer.appendChild(dialog);

    await new Promise((resolve) => setTimeout(resolve, 80));

    expect(clickCount).toBe(0);

    const logs = await getDiagnosticLogs();
    const ambiguousLog = logs.find((l) => l.event === 'ambiguous_prompt_ignored');
    expect(ambiguousLog).toBeDefined();
    const details = JSON.parse(ambiguousLog.details);
    expect(details.reason).toContain('rejected_keyword');
    expect(details.textSnippet).toContain('skip to next video in playlist?');
  });

  it('handles and resumes playback when inactivity prompt has aria-hidden="true" (no false negative)', async () => {
    const popupContainer = document.createElement('ytd-popup-container');
    document.body.appendChild(popupContainer);

    const video = document.createElement('video');
    Object.defineProperty(video, 'paused', { value: true, writable: true });
    Object.defineProperty(video, 'readyState', { value: 4, writable: true });
    document.body.appendChild(video);

    await coordinator.init();

    let confirmClicked = false;
    const dialog = createMockPromptDialog(() => {
      confirmClicked = true;
      video.paused = false;
      video.dispatchEvent(new Event('playing'));
    });

    // YouTube sets aria-hidden="true" on tp-yt-paper-dialog even while displayed
    dialog.setAttribute('aria-hidden', 'true');
    dialog.style.display = 'flex';

    popupContainer.appendChild(dialog);

    // Wait for debounce and async verification
    await new Promise((resolve) => setTimeout(resolve, 80));

    expect(confirmClicked).toBe(true);

    const logs = await getDiagnosticLogs();
    const clickEvent = logs.find((l) => l.event === 'continue_clicked');
    const verifiedEvent = logs.find((l) => l.event === 'playback_verified');

    expect(clickEvent).toBeDefined();
    expect(verifiedEvent).toBeDefined();
  });

  it('logs prompt_candidate_not_visible with reason and DOM properties when dialog has display: none', async () => {
    const popupContainer = document.createElement('ytd-popup-container');
    document.body.appendChild(popupContainer);

    await coordinator.init();

    let clickCount = 0;
    const dialog = createMockPromptDialog(() => { clickCount++; });
    dialog.style.display = 'none';
    dialog.setAttribute('aria-hidden', 'true');

    popupContainer.appendChild(dialog);

    await new Promise((resolve) => setTimeout(resolve, 80));

    expect(clickCount).toBe(0);

    const logs = await getDiagnosticLogs();
    const candidateLog = logs.find((l) => l.event === 'prompt_candidate_not_visible');
    expect(candidateLog).toBeDefined();
    const details = JSON.parse(candidateLog.details);
    expect(details.reason).toBe('inline_display_none');
    expect(details.ariaHidden).toBe('true');
    expect(details.styleDisplay).toBe('none');
    expect(details.rejectionTarget).toBe('parent_dialog');
  });

  it('clicks and verifies playback in hidden/minimized tabs when tp-yt-paper-dialog retains display: none without aria-hidden', async () => {
    const popupContainer = document.createElement('ytd-popup-container');
    document.body.appendChild(popupContainer);

    const video = document.createElement('video');
    Object.defineProperty(video, 'paused', { value: true, writable: true });
    Object.defineProperty(video, 'readyState', { value: 4, writable: true });
    document.body.appendChild(video);

    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });

    try {
      await coordinator.init();

      let clickCount = 0;
      const dialog = createMockPromptDialog(() => {
        clickCount++;
        video.paused = false;
        video.dispatchEvent(new Event('playing'));
      });
      // Polymer leaves style="display: none" while document.hidden === true, but clears aria-hidden
      dialog.style.display = 'none';
      dialog.removeAttribute('aria-hidden');

      popupContainer.appendChild(dialog);

      await vi.waitFor(async () => {
        const logs = await getDiagnosticLogs();
        const eventNames = logs.map((l) => l.event);
        expect(clickCount).toBe(1);
        expect(eventNames).toContain('prompt_detected');
        expect(eventNames).toContain('continue_clicked');
        expect(eventNames).toContain('playback_verified');
      }, { timeout: 2000, interval: 25 });

      const logs = await getDiagnosticLogs();
      const detectedLog = logs.find((l) => l.event === 'prompt_detected');
      expect(JSON.parse(detectedLog.details).deferredInBackground).toBe(true);
    } finally {
      Object.defineProperty(document, 'hidden', { value: false, configurable: true });
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    }
  });
});
