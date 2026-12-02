/**
 * Cosmetic Filtering Controller for YouTube Auto Resume
 * Toggles root CSS activation class declaratively without whole-document DOM polling.
 */

import { CSS_CLASSES, DIAGNOSTIC_EVENTS } from '../../common/constants.js';
import { isFeatureEffective } from '../../common/storage.js';
import { logDiagnosticEvent } from '../../common/logger.js';

/**
 * Evaluates current settings/domain and toggles `CSS_CLASSES.COSMETIC_ACTIVE` on <html>.
 * Logs diagnostic transitions only when the effective state changes.
 * @param {Record<string, any> | null} settings
 * @param {string} [domain]
 * @returns {Promise<boolean>} Whether cosmetic filtering is currently active
 */
export async function syncCosmeticFiltering(settings, domain) {
  if (typeof document === 'undefined' || !document.documentElement) {
    return false;
  }

  const shouldEnable = isFeatureEffective(settings, 'cosmeticFiltering', domain);
  const root = document.documentElement;
  const wasEnabled = root.classList.contains(CSS_CLASSES.COSMETIC_ACTIVE);

  if (shouldEnable && !wasEnabled) {
    root.classList.add(CSS_CLASSES.COSMETIC_ACTIVE);
    await logDiagnosticEvent(DIAGNOSTIC_EVENTS.COSMETIC_FILTERING_TOGGLED, { active: true });
  } else if (!shouldEnable && wasEnabled) {
    root.classList.remove(CSS_CLASSES.COSMETIC_ACTIVE);
    await logDiagnosticEvent(DIAGNOSTIC_EVENTS.COSMETIC_FILTERING_TOGGLED, { active: false });
  }

  return shouldEnable;
}

/**
 * Removes cosmetic filtering activation class during extension teardown or invalidation.
 */
export function cleanupCosmeticFiltering() {
  if (typeof document === 'undefined' || !document.documentElement) {
    return;
  }
  document.documentElement.classList.remove(CSS_CLASSES.COSMETIC_ACTIVE);
}
