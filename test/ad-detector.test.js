import { describe, it, expect, beforeEach } from 'vitest';
import * as adDetector from '../src/content/ad-blocker/ad-detector.js';

const { detectAdState, deriveAdUnitId } = adDetector;

describe('ad-detector.js - Multi-Signal Ad State Detection (No Auto Skip)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('does not expose findSkipButton (Auto Skip completely removed)', () => {
    expect(adDetector.findSkipButton).toBeUndefined();
  });

  describe('detectAdState()', () => {
    it('returns not_found when #movie_player is not present in the DOM', () => {
      const result = detectAdState();
      expect(result.isAdPlaying).toBe(false);
      expect(result.state).toBe('not_found');
      expect(result.reason).toBe('player_not_found');
    });

    it('returns not_found when player does not have .ad-showing or .ad-interrupting', () => {
      const player = document.createElement('div');
      player.id = 'movie_player';
      document.body.appendChild(player);

      const result = detectAdState();
      expect(result.isAdPlaying).toBe(false);
      expect(result.state).toBe('not_found');
    });

    it('detects active ad when player has .ad-showing class', () => {
      const player = document.createElement('div');
      player.id = 'movie_player';
      player.classList.add('ad-showing');
      document.body.appendChild(player);

      const result = detectAdState();
      expect(result.isAdPlaying).toBe(true);
      expect(result.state).toBe('ad_playing');
      expect(result.playerElement).toBe(player);
    });

    it('detects active ad when player has .ad-interrupting class', () => {
      const player = document.createElement('div');
      player.id = 'movie_player';
      player.classList.add('ad-interrupting');
      document.body.appendChild(player);

      const result = detectAdState();
      expect(result.isAdPlaying).toBe(true);
      expect(result.state).toBe('ad_playing');
    });

    it('flags ambiguous state when overlay exists but player lacks ad classes', () => {
      const player = document.createElement('div');
      player.id = 'movie_player';
      const overlay = document.createElement('div');
      overlay.className = 'ytp-ad-player-overlay';
      overlay.style.display = 'block';
      player.appendChild(overlay);
      document.body.appendChild(player);

      const result = detectAdState();
      expect(result.isAdPlaying).toBe(false);
      expect(result.state).toBe('ambiguous');
      expect(result.reason).toBe('overlay_present_without_player_ad_class');
    });

    it('extracts ad pod information in deriveAdUnitId', () => {
      const player = document.createElement('div');
      player.id = 'movie_player';
      player.classList.add('ad-showing');

      const text = document.createElement('div');
      text.className = 'ytp-ad-text';
      text.textContent = 'Ad 1 of 2 · 0:15';
      player.appendChild(text);
      document.body.appendChild(player);

      const adUnitId = deriveAdUnitId(player);
      expect(adUnitId).toBe('ad-pod-1-of-2');
    });
  });
});
