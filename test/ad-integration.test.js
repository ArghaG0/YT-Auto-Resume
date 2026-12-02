import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { YouTubeAutoResumeCoordinator } from '../src/content/content.js';
import { getDiagnosticLogs, clearDiagnosticLogs } from '../src/common/logger.js';

describe('ad-integration.test.js - Dual-Engine Coordinator (No Auto Skip)', () => {
  let coordinator;
  let mockStorage = {};
  let storageListeners = [];

  beforeEach(() => {
    storageListeners = [];
    mockStorage = {
      yt_auto_resume_settings: {
        enabled: true,
        autoResumeEnabled: true,
        adBlockingEnabled: true,
        youtubeEnabled: true,
        youtubeMusicEnabled: false,
        diagnosticsEnabled: true,
      },
      yt_auto_resume_diagnostics: [],
    };

    globalThis.chrome = {
      runtime: {
        id: 'mock-coordinator-id',
      },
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

  afterEach(async () => {
    coordinator.destroy();
    await clearDiagnosticLogs();
  });

  it('detects ad state cleanly via playerObserver and NEVER clicks Skip Ad buttons', async () => {
    const player = document.createElement('div');
    player.id = 'movie_player';
    player.classList.add('ad-showing');
    document.body.appendChild(player);

    const overlay = document.createElement('div');
    overlay.className = 'ytp-ad-player-overlay';
    player.appendChild(overlay);

    let clickCount = 0;
    const skipBtn = document.createElement('button');
    skipBtn.className = 'ytp-ad-skip-button-modern';
    skipBtn.style.display = 'block';
    skipBtn.textContent = 'Skip Ad';
    skipBtn.addEventListener('click', () => {
      clickCount++;
    });
    overlay.appendChild(skipBtn);

    await coordinator.init();
    await new Promise((resolve) => setTimeout(resolve, 60));

    // Strict guarantee: Auto Skip is completely removed; skip button is never clicked
    expect(clickCount).toBe(0);

    const logs = await getDiagnosticLogs();
    const eventNames = logs.map((l) => l.event);
    expect(eventNames).toContain('ad_detected');
    expect(eventNames).not.toContain('ad_skip_clicked');
    expect(eventNames).not.toContain('ad_skip_verified');
  });

  it('logs ad_ended when .ad-showing is cleared from #movie_player', async () => {
    const player = document.createElement('div');
    player.id = 'movie_player';
    player.classList.add('ad-showing');
    document.body.appendChild(player);

    await coordinator.init();
    expect(coordinator.lastLoggedAdUnitId).toBe('ad-unit-default');

    player.classList.remove('ad-showing');
    await coordinator.evaluateAdState();

    const logs = await getDiagnosticLogs();
    const eventNames = logs.map((l) => l.event);
    expect(eventNames).toContain('ad_ended');
    expect(coordinator.lastLoggedAdUnitId).toBeNull();
  });

  it('rejects ambiguous ad overlays when player lacks ad classes and logs ignored state', async () => {
    const player = document.createElement('div');
    player.id = 'movie_player';
    document.body.appendChild(player);

    const overlay = document.createElement('div');
    overlay.className = 'ytp-ad-player-overlay';
    overlay.style.display = 'block';
    player.appendChild(overlay);

    await coordinator.init();

    const logs = await getDiagnosticLogs();
    const eventNames = logs.map((l) => l.event);
    expect(eventNames).toContain('ad_ambiguous_state_ignored');
    expect(eventNames).not.toContain('ad_detected');
  });

  it('does NOT log ad events when adBlockingEnabled is false while Auto Resume remains active', async () => {
    mockStorage.yt_auto_resume_settings.adBlockingEnabled = false;

    const popupContainer = document.createElement('ytd-popup-container');
    document.body.appendChild(popupContainer);

    const player = document.createElement('div');
    player.id = 'movie_player';
    player.classList.add('ad-showing');
    document.body.appendChild(player);

    await coordinator.init();

    const logs = await getDiagnosticLogs();
    const eventNames = logs.map((l) => l.event);
    expect(eventNames).not.toContain('ad_detected');
    expect(coordinator.scopedObserver).not.toBeNull();
  });

  it('resets lastLoggedAdUnitId and re-checks player health on SPA navigation', async () => {
    const oldPlayer = document.createElement('div');
    oldPlayer.id = 'movie_player';
    oldPlayer.classList.add('ad-showing');
    document.body.appendChild(oldPlayer);

    await coordinator.init();
    expect(coordinator.observedPlayer).toBe(oldPlayer);
    expect(coordinator.lastLoggedAdUnitId).toBe('ad-unit-default');

    // Replace player node and fire SPA navigation
    oldPlayer.remove();
    const newPlayer = document.createElement('div');
    newPlayer.id = 'movie_player';
    document.body.appendChild(newPlayer);

    window.dispatchEvent(new CustomEvent('yt-navigate-finish'));

    expect(coordinator.observedPlayer).toBe(newPlayer);
    expect(coordinator.playerObserver).not.toBeNull();
    expect(coordinator.lastLoggedAdUnitId).toBeNull();
  });
});
