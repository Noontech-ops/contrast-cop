// WCAG 2.1 contrast calculations — pure math, no DOM dependencies

export function srgbToLinear(channel) {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(r, g, b) {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

export function contrastRatio(rgb1, rgb2) {
  const l1 = relativeLuminance(...rgb1);
  const l2 = relativeLuminance(...rgb2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export const THRESHOLDS = {
  AA_NORMAL: 4.5,
  AA_LARGE: 3,
  AAA_NORMAL: 7,
  AAA_LARGE: 4.5,
};

export function checkContrast(rgb1, rgb2) {
  const ratio = contrastRatio(rgb1, rgb2);
  return {
    ratio: Math.round(ratio * 100) / 100,
    AA_normal: ratio >= THRESHOLDS.AA_NORMAL,
    AA_large: ratio >= THRESHOLDS.AA_LARGE,
    AAA_normal: ratio >= THRESHOLDS.AAA_NORMAL,
    AAA_large: ratio >= THRESHOLDS.AAA_LARGE,
  };
}

// --- Color conversion utilities ---

export function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return [h, s, l];
}

function hueToRgb(p, q, t) {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1/6) return p + (q - p) * 6 * t;
  if (t < 1/2) return q;
  if (t < 2/3) return p + (q - p) * (2/3 - t) * 6;
  return p;
}

export function hslToRgb(h, s, l) {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hueToRgb(p, q, h + 1/3) * 255),
    Math.round(hueToRgb(p, q, h) * 255),
    Math.round(hueToRgb(p, q, h - 1/3) * 255),
  ];
}

export function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map(c => c.toString(16).padStart(2, '0')).join('');
}

export function hexToRgb(hex) {
  hex = hex.replace('#', '');
  if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}

// --- Fix suggestions: adjust lightness to meet a target ratio ---

export function suggestFix(fgRgb, bgRgb, targetRatio) {
  const fgLum = relativeLuminance(...fgRgb);
  const bgLum = relativeLuminance(...bgRgb);
  const fgIsLighter = fgLum >= bgLum;

  const suggestions = [];

  // Strategy 1: adjust the darker color to be darker
  const darkerRgb = fgIsLighter ? bgRgb : fgRgb;
  const lighterRgb = fgIsLighter ? fgRgb : bgRgb;
  const darkerLabel = fgIsLighter ? 'background' : 'foreground';
  const lighterLabel = fgIsLighter ? 'foreground' : 'background';

  const fixedDarker = adjustLightness(darkerRgb, lighterRgb, targetRatio, 'darken');
  if (fixedDarker) {
    suggestions.push({
      which: darkerLabel,
      original: darkerRgb,
      suggested: fixedDarker,
      action: 'darken',
    });
  }

  const fixedLighter = adjustLightness(lighterRgb, darkerRgb, targetRatio, 'lighten');
  if (fixedLighter) {
    suggestions.push({
      which: lighterLabel,
      original: lighterRgb,
      suggested: fixedLighter,
      action: 'lighten',
    });
  }

  return suggestions;
}

function adjustLightness(toAdjust, anchor, targetRatio, direction) {
  const [h, s] = rgbToHsl(...toAdjust);
  const anchorLum = relativeLuminance(...anchor);

  let lo = direction === 'darken' ? 0 : rgbToHsl(...toAdjust)[2];
  let hi = direction === 'darken' ? rgbToHsl(...toAdjust)[2] : 1;

  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    const candidateRgb = hslToRgb(h, s, mid);
    const candidateLum = relativeLuminance(...candidateRgb);
    const lighter = Math.max(candidateLum, anchorLum);
    const darker = Math.min(candidateLum, anchorLum);
    const ratio = (lighter + 0.05) / (darker + 0.05);

    if (direction === 'darken') {
      if (ratio >= targetRatio) lo = mid; else hi = mid;
    } else {
      if (ratio >= targetRatio) hi = mid; else lo = mid;
    }
  }

  const finalL = direction === 'darken' ? lo : hi;
  const result = hslToRgb(h, s, finalL);

  const checkLum = relativeLuminance(...result);
  const lighter = Math.max(checkLum, anchorLum);
  const darker = Math.min(checkLum, anchorLum);
  const finalRatio = (lighter + 0.05) / (darker + 0.05);
  if (finalRatio < targetRatio) return null;

  return result;
}

// --- Color distance (CIE76 deltaE approximation via sRGB) ---

export function colorDistance(rgb1, rgb2) {
  return Math.sqrt(
    Math.pow(rgb1[0] - rgb2[0], 2) +
    Math.pow(rgb1[1] - rgb2[1], 2) +
    Math.pow(rgb1[2] - rgb2[2], 2)
  );
}
