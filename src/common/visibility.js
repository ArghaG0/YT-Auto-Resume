/**
 * Shared DOM Visual Visibility Utility
 * Separates physical CSS/layout rendering from ARIA accessibility-tree attributes.
 */

/**
 * Validates actual DOM visual rendering separated from accessibility-tree attributes.
 * Evaluates connection state, inline styles, computed styles, opacity, bounding box,
 * and relevant ancestor visibility. Does NOT disqualify elements solely due to aria-hidden.
 * @param {Element} element
 * @returns {{ isVisible: boolean, reason?: string, details?: Record<string, any> }}
 */
export function checkVisualVisibility(element) {
  if (!element || !element.isConnected) {
    return { isVisible: false, reason: 'not_connected' };
  }

  // 1. Ancestor & self inline style validation
  let current = element;
  while (current && current.nodeType === 1) { // Node.ELEMENT_NODE
    if (current.style) {
      if (current.style.display === 'none') {
        return {
          isVisible: false,
          reason: current === element ? 'inline_display_none' : 'ancestor_inline_display_none',
          details: { target: current.tagName?.toLowerCase() },
        };
      }
      if (current.style.visibility === 'hidden' || current.style.visibility === 'collapse') {
        return {
          isVisible: false,
          reason: current === element ? 'inline_visibility_hidden' : 'ancestor_inline_visibility_hidden',
          details: { target: current.tagName?.toLowerCase() },
        };
      }
    }
    current = current.parentElement;
  }

  // 2. Computed style validation (display, visibility, opacity)
  if (typeof window !== 'undefined' && window.getComputedStyle) {
    const computed = window.getComputedStyle(element);
    if (computed.display === 'none') {
      return { isVisible: false, reason: 'computed_display_none' };
    }
    if (computed.visibility === 'hidden' || computed.visibility === 'collapse') {
      return { isVisible: false, reason: 'computed_visibility_hidden' };
    }
    const opacity = parseFloat(computed.opacity);
    if (!Number.isNaN(opacity) && opacity === 0) {
      return { isVisible: false, reason: 'opacity_zero' };
    }

    // Inspect relevant ancestors up to document root
    let ancestor = element.parentElement;
    while (ancestor && ancestor !== document.body && ancestor !== document.documentElement) {
      const ancestorComputed = window.getComputedStyle(ancestor);
      if (ancestorComputed.display === 'none') {
        return {
          isVisible: false,
          reason: 'ancestor_computed_display_none',
          details: { ancestor: ancestor.tagName?.toLowerCase() },
        };
      }
      if (ancestorComputed.visibility === 'hidden' || ancestorComputed.visibility === 'collapse') {
        return {
          isVisible: false,
          reason: 'ancestor_computed_visibility_hidden',
          details: { ancestor: ancestor.tagName?.toLowerCase() },
        };
      }
      const ancestorOpacity = parseFloat(ancestorComputed.opacity);
      if (!Number.isNaN(ancestorOpacity) && ancestorOpacity === 0) {
        return {
          isVisible: false,
          reason: 'ancestor_opacity_zero',
          details: { ancestor: ancestor.tagName?.toLowerCase() },
        };
      }
      ancestor = ancestor.parentElement;
    }
  }

  // 3. Bounding rectangle validation (when layout engine is active or simulated)
  if (typeof element.getBoundingClientRect === 'function') {
    const rect = element.getBoundingClientRect();
    const hasLayoutEngine = typeof document !== 'undefined' && (
      (document.body && (document.body.getBoundingClientRect?.().width > 0 || document.body.clientWidth > 0)) ||
      (document.documentElement && (document.documentElement.getBoundingClientRect?.().width > 0 || document.documentElement.clientWidth > 0))
    );

    if (hasLayoutEngine && rect.width === 0 && rect.height === 0) {
      return {
        isVisible: false,
        reason: 'zero_bounding_rect',
        details: { width: rect.width, height: rect.height },
      };
    }
  }

  return { isVisible: true };
}

/**
 * Checks if a DOM element is visually rendered on screen.
 * @param {Element} element
 * @returns {boolean}
 */
export function isElementVisible(element) {
  return checkVisualVisibility(element).isVisible;
}
