import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { clampPlaybackRate, setPlaybackRateSafe, InStreamAdHandler } from '../src/content/ad-blocker/in-stream-handler.js';
import { YouTubeAutoResumeCoordinator } from '../src/content/content.js';
import { getDiagnosticLogs, clearDiagnosticLogs } from '../src/common/logger.js';

describe('in-stream-handler.js - State-Safe In-Stream Ad Mitigation (No Auto Skip)', () => {
  describe('clampPlaybackRate & setPlaybackRateSafe', () => {
    it('clamps playback rates within Chromium Blink [0.0625, 16] bounds', () => {
      expect(clampPlaybackRate(25)).toBe(16);
      expect(clampPlaybackRate(16)).toBe(16);
      expect(clampPlaybackRate(1.5)).toBe(1.5);
      expect(clampPlaybackRate(0.01)).toBe(0.0625);
      expect(clampPlaybackRate(Number.NaN)).toBe(1);
    });

    it('falls back safely when high playbackRate throws NotSupportedError', () => {
      let currentRate = 1;
      const mockVideo = {
        get playbackRate() {
          return currentRate;
        },
        set playbackRate(val) {
          if (val > 8) {
            throw new DOMException('NotSupportedError');
          }
          currentRate = val;
        },
      };

      const outcome = setPlaybackRateSafe(mockVideo, 16, [8, 4]);
      expect(outcome.applied).toBe(true);
      expect(outcome.rate).toBe(8);
      expect(mockVideo.playbackRate).toBe(8);
    });
  });

  describe('InStreamAdHandler unit lifecycle', () => {
    let player;
    let video;
    let handler;

    beforeEach(() => {
      document.body.innerHTML = '';
      player = document.createElement('div');
      player.id = 'movie_player';
      video = document.createElement('video');
      video.muted = false;
      video.playbackRate = 1.5;
      player.appendChild(video);
      document.body.appendChild(player);
      handler = new InStreamAdHandler();
    });

    it('snapshots pre-ad mute/speed once, preserves across multi-ad pods, and restores cleanly', () => {
      // Ad 1 of 2 starts
      const res1 = handler.apply(player, { state: 'ad_playing', adUnitId: 'ad-pod-1-of-2' });
      expect(res1.applied).toBe(true);
      expect(res1.changed).toBe(true);
      expect(video.muted).toBe(true);
      expect(video.playbackRate).toBe(16);
      expect(handler.isActive()).toBe(true);

      // Ad 2 of 2 starts and YouTube resets playbackRate to 1 mid-pod
      video.playbackRate = 1;
      const res2 = handler.apply(player, { state: 'ad_playing', adUnitId: 'ad-pod-2-of-2' });
      expect(res2.applied).toBe(true);
      expect(res2.changed).toBe(true);
      expect(video.muted).toBe(true);
      expect(video.playbackRate).toBe(16);

      // Ads finish -> original 1.5x & unmuted restored (never overwritten by 16x/muted!)
      const restoreRes = handler.restore();
      expect(restoreRes.restored).toBe(true);
      expect(restoreRes.previousMuted).toBe(false);
      expect(restoreRes.previousPlaybackRate).toBe(1.5);
      expect(video.muted).toBe(false);
      expect(video.playbackRate).toBe(1.5);
      expect(handler.isActive()).toBe(false);
    });

    it('preserves prior muted=true state if user had already muted the video', () => {
      video.muted = true;
      video.playbackRate = 1;

      handler.apply(player, { state: 'ad_playing', adUnitId: 'ad-unit-default' });
      expect(video.muted).toBe(true);
      expect(video.playbackRate).toBe(16);

      handler.restore();
      expect(video.muted).toBe(true);
      expect(video.playbackRate).toBe(1);
    });

    it('restores old <video> element if YouTube swaps media nodes mid-session', () => {
      handler.apply(player, { state: 'ad_playing', adUnitId: 'ad-1' });
      expect(video.muted).toBe(true);
      expect(video.playbackRate).toBe(16);

      const newVideo = document.createElement('video');
      newVideo.muted = false;
      newVideo.playbackRate = 1.25;
      player.replaceChild(newVideo, video);

      handler.apply(player, { state: 'ad_playing', adUnitId: 'ad-2' });
      expect(video.muted).toBe(false);
      expect(video.playbackRate).toBe(1.5);
      expect(newVideo.muted).toBe(true);
      expect(newVideo.playbackRate).toBe(16);

      handler.restore();
      expect(newVideo.muted).toBe(false);
      expect(newVideo.playbackRate).toBe(1.25);
    });

    it('ignores non-ad or ambiguous detections without modifying playback', () => {
      const res = handler.apply(player, { state: 'ambiguous' });
      expect(res.applied).toBe(false);
      expect(video.muted).toBe(false);
      expect(video.playbackRate).toBe(1.5);
      expect(handler.isActive()).toBe(false);
    });
  });

  describe('Coordinator integration (gating, fail-closed rollback, SPA recovery, no Skip Ad)', () => {
    let coordinator;
    let mockStorage;
    let storageListeners;

    beforeEach(() => {
      storageListeners = [];
      mockStorage = {
        yt_auto_resume_settings: {
          enabled: true,
          autoResumeEnabled: true,
          adBlockingEnabled: true,
          cosmeticFilteringEnabled: true,
          networkFilteringEnabled: true,
          inStreamAdHandlingEnabled: true,
          youtubeEnabled: true,
          youtubeMusicEnabled: false,
          diagnosticsEnabled: true,
        },
        yt_auto_resume_diagnostics: [],
      };

      globalThis.chrome = {
        runtime: {
          id: 'mock-instream-coordinator-id',
          sendMessage: vi.fn(),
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

    it('leaves video untouched when opt-in inStreamAdHandlingEnabled is false (default)', async () => {
      mockStorage.yt_auto_resume_settings.inStreamAdHandlingEnabled = false;

      const player = document.createElement('div');
      player.id = 'movie_player';
      player.classList.add('ad-showing');
      const video = document.createElement('video');
      video.muted = false;
      video.playbackRate = 1.25;
      player.appendChild(video);
      document.body.appendChild(player);

      await coordinator.init();
      expect(video.muted).toBe(false);
      expect(video.playbackRate).toBe(1.25);
      expect(coordinator.inStreamHandler.isActive()).toBe(false);
    });

    it('applies in-stream handling during .ad-showing and restores on ad end without clicking Skip Ad', async () => {
      const player = document.createElement('div');
      player.id = 'movie_player';
      player.classList.add('ad-showing');

      const video = document.createElement('video');
      video.muted = false;
      video.playbackRate = 1.5;
      player.appendChild(video);

      let skipClicks = 0;
      const skipBtn = document.createElement('button');
      skipBtn.className = 'ytp-ad-skip-button-modern';
      skipBtn.addEventListener('click', () => {
        skipClicks++;
      });
      player.appendChild(skipBtn);
      document.body.appendChild(player);

      await coordinator.init();
      expect(skipClicks).toBe(0);
      expect(video.muted).toBe(true);
      expect(video.playbackRate).toBe(16);

      player.classList.remove('ad-showing');
      await coordinator.evaluateAdState();
      expect(video.muted).toBe(false);
      expect(video.playbackRate).toBe(1.5);

      const events = (await getDiagnosticLogs()).map((l) => l.event);
      expect(events).toContain('in_stream_ad_handled');
      expect(events).toContain('in_stream_ad_restored');
    });

    it('rolls back mute and playbackRate immediately when CompatibilityManager trips', async () => {
      const player = document.createElement('div');
      player.id = 'movie_player';
      player.classList.add('ad-showing');
      const video = document.createElement('video');
      video.muted = false;
      video.playbackRate = 1.25;
      player.appendChild(video);
      document.body.appendChild(player);

      await coordinator.init();
      expect(video.muted).toBe(true);
      expect(video.playbackRate).toBe(16);

      // Inject visible enforcement warning -> triggers CompatibilityManager trip
      const banner = document.createElement('ytd-enforcement-message-view-model');
      banner.style.display = 'block';
      document.body.appendChild(banner);

      await coordinator.evaluateAdState();
      expect(coordinator.compatibilityManager.circuitTripped).toBe(true);
      expect(video.muted).toBe(false);
      expect(video.playbackRate).toBe(1.25);
      expect(coordinator.inStreamHandler.isActive()).toBe(false);
    });

    it('restores playback state on SPA navigation and live settings disable', async () => {
      const player = document.createElement('div');
      player.id = 'movie_player';
      player.classList.add('ad-showing');
      const video = document.createElement('video');
      video.muted = false;
      video.playbackRate = 1.75;
      player.appendChild(video);
      document.body.appendChild(player);

      await coordinator.init();
      expect(video.muted).toBe(true);
      expect(video.playbackRate).toBe(16);

      // Toggle inStreamAdHandlingEnabled off via storage change listener
      const disabledSettings = {
        ...mockStorage.yt_auto_resume_settings,
        inStreamAdHandlingEnabled: false,
      };
      for (const listener of storageListeners) {
        await listener({ yt_auto_resume_settings: { newValue: disabledSettings } }, 'local');
      }
      await new Promise((resolve) => setTimeout(resolve, 15));
      expect(video.muted).toBe(false);
      expect(video.playbackRate).toBe(1.75);

      // Re-enable and apply again, then test SPA navigation restoration
      const reenabledSettings = {
        ...mockStorage.yt_auto_resume_settings,
        inStreamAdHandlingEnabled: true,
      };
      for (const listener of storageListeners) {
        await listener({ yt_auto_resume_settings: { newValue: reenabledSettings } }, 'local');
      }
      await new Promise((resolve) => setTimeout(resolve, 15));
      expect(video.muted).toBe(true);
      expect(video.playbackRate).toBe(16);

      await coordinator.handleSpaNavigation('yt-navigate-finish');
      expect(video.muted).toBe(false);
      expect(video.playbackRate).toBe(1.75);
    });
  });
});
