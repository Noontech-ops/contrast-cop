// Image scanning, region detection, color clustering

import { contrastRatio, colorDistance, rgbToHex } from './wcag.js';

// Quantize a channel to reduce noise
function quantize(value, step) {
  return Math.round(value / step) * step;
}

function quantizeRgb(r, g, b, step = 8) {
  return [
    Math.min(255, Math.max(0, quantize(r, step))),
    Math.min(255, Math.max(0, quantize(g, step))),
    Math.min(255, Math.max(0, quantize(b, step))),
  ];
}

// Simple k-means clustering for 2 dominant colors in a pixel block
function kMeans2(pixels) {
  if (pixels.length === 0) return null;
  if (pixels.length === 1) return { colors: [pixels[0]], counts: [1] };

  // Initialize centroids: pick the two most distant pixels
  let maxDist = -1;
  let c1 = pixels[0], c2 = pixels[Math.min(1, pixels.length - 1)];
  const sampleSize = Math.min(pixels.length, 50);
  const step = Math.max(1, Math.floor(pixels.length / sampleSize));

  for (let i = 0; i < pixels.length; i += step) {
    for (let j = i + step; j < pixels.length; j += step) {
      const d = colorDistance(pixels[i], pixels[j]);
      if (d > maxDist) {
        maxDist = d;
        c1 = pixels[i];
        c2 = pixels[j];
      }
    }
  }

  if (maxDist < 15) {
    return { colors: [c1], counts: [pixels.length] };
  }

  // Run k-means for a few iterations
  for (let iter = 0; iter < 8; iter++) {
    const sum1 = [0, 0, 0], sum2 = [0, 0, 0];
    let count1 = 0, count2 = 0;

    for (const p of pixels) {
      if (colorDistance(p, c1) <= colorDistance(p, c2)) {
        sum1[0] += p[0]; sum1[1] += p[1]; sum1[2] += p[2];
        count1++;
      } else {
        sum2[0] += p[0]; sum2[1] += p[1]; sum2[2] += p[2];
        count2++;
      }
    }

    if (count1 > 0) c1 = [Math.round(sum1[0] / count1), Math.round(sum1[1] / count1), Math.round(sum1[2] / count1)];
    if (count2 > 0) c2 = [Math.round(sum2[0] / count2), Math.round(sum2[1] / count2), Math.round(sum2[2] / count2)];
  }

  // Count final assignments
  let count1 = 0, count2 = 0;
  for (const p of pixels) {
    if (colorDistance(p, c1) <= colorDistance(p, c2)) count1++;
    else count2++;
  }

  // Background = more frequent, foreground = less frequent
  if (count1 >= count2) {
    return { colors: [c2, c1], counts: [count2, count1] }; // [fg, bg]
  }
  return { colors: [c1, c2], counts: [count1, count2] };
}

// Detect edges using simple gradient magnitude
function hasEdges(imageData, x, y, blockW, blockH, fullWidth) {
  let edgeCount = 0;
  const data = imageData.data;
  const threshold = 30;
  const sampleStep = Math.max(1, Math.floor(Math.min(blockW, blockH) / 8));

  for (let dy = 0; dy < blockH - 1; dy += sampleStep) {
    for (let dx = 0; dx < blockW - 1; dx += sampleStep) {
      const idx = ((y + dy) * fullWidth + (x + dx)) * 4;
      const idxR = ((y + dy) * fullWidth + (x + dx + 1)) * 4;
      const idxD = ((y + dy + 1) * fullWidth + (x + dx)) * 4;

      const gx = Math.abs(data[idx] - data[idxR]) + Math.abs(data[idx + 1] - data[idxR + 1]) + Math.abs(data[idx + 2] - data[idxR + 2]);
      const gy = Math.abs(data[idx] - data[idxD]) + Math.abs(data[idx + 1] - data[idxD + 1]) + Math.abs(data[idx + 2] - data[idxD + 2]);

      if (gx + gy > threshold * 3) edgeCount++;
    }
  }

  const totalSamples = Math.ceil(blockW / sampleStep) * Math.ceil(blockH / sampleStep);
  return edgeCount / totalSamples > 0.05; // At least 5% of samples have edges
}

export function analyzeImage(canvas) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const width = canvas.width;
  const height = canvas.height;
  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;

  // Adaptive grid: aim for ~400 blocks, min 16px per block
  const targetBlocks = 400;
  const blockSize = Math.max(16, Math.round(Math.sqrt((width * height) / targetBlocks)));
  const cols = Math.ceil(width / blockSize);
  const rows = Math.ceil(height / blockSize);

  const rawPairs = [];
  const blockMap = []; // For overlay rendering

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const bx = col * blockSize;
      const by = row * blockSize;
      const bw = Math.min(blockSize, width - bx);
      const bh = Math.min(blockSize, height - by);

      // Check if this block has edges (likely text/UI boundaries)
      if (!hasEdges(imageData, bx, by, bw, bh, width)) continue;

      // Collect quantized pixels
      const pixels = [];
      const sampleStep = Math.max(1, Math.floor(Math.min(bw, bh) / 16));
      for (let dy = 0; dy < bh; dy += sampleStep) {
        for (let dx = 0; dx < bw; dx += sampleStep) {
          const idx = ((by + dy) * width + (bx + dx)) * 4;
          pixels.push(quantizeRgb(data[idx], data[idx + 1], data[idx + 2]));
        }
      }

      const result = kMeans2(pixels);
      if (!result || result.colors.length < 2) continue;

      const [fg, bg] = result.colors;
      const ratio = contrastRatio(fg, bg);

      // Skip nearly identical colors (not meaningful pairs)
      if (colorDistance(fg, bg) < 20) continue;

      rawPairs.push({
        fg, bg, ratio,
        block: { x: bx, y: by, w: bw, h: bh },
      });

      blockMap.push({ x: bx, y: by, w: bw, h: bh, fg, bg, ratio });
    }
  }

  // Deduplicate: merge pairs where both fg and bg are within deltaE threshold
  const DEDUP_THRESHOLD = 25;
  const uniquePairs = [];

  for (const pair of rawPairs) {
    let isDuplicate = false;
    for (const existing of uniquePairs) {
      if (
        colorDistance(pair.fg, existing.fg) < DEDUP_THRESHOLD &&
        colorDistance(pair.bg, existing.bg) < DEDUP_THRESHOLD
      ) {
        existing.blocks.push(pair.block);
        isDuplicate = true;
        break;
      }
      // Also check swapped
      if (
        colorDistance(pair.fg, existing.bg) < DEDUP_THRESHOLD &&
        colorDistance(pair.bg, existing.fg) < DEDUP_THRESHOLD
      ) {
        existing.blocks.push(pair.block);
        isDuplicate = true;
        break;
      }
    }

    if (!isDuplicate) {
      uniquePairs.push({
        fg: pair.fg,
        bg: pair.bg,
        ratio: pair.ratio,
        fgHex: rgbToHex(...pair.fg),
        bgHex: rgbToHex(...pair.bg),
        blocks: [pair.block],
      });
    }
  }

  // Sort by ratio ascending (worst failures first)
  uniquePairs.sort((a, b) => a.ratio - b.ratio);

  return { pairs: uniquePairs, blockMap, width, height };
}

// Draw overlay on a canvas showing failing blocks
export function drawOverlay(canvas, blockMap, threshold) {
  const ctx = canvas.getContext('2d');

  for (const block of blockMap) {
    if (block.ratio < threshold) {
      ctx.strokeStyle = 'rgba(255, 60, 60, 0.8)';
      ctx.lineWidth = 2;
      ctx.strokeRect(block.x + 1, block.y + 1, block.w - 2, block.h - 2);

      ctx.fillStyle = 'rgba(255, 60, 60, 0.15)';
      ctx.fillRect(block.x, block.y, block.w, block.h);
    }
  }
}

// Generate a sample UI mockup on a canvas (for examples)
export function generateExampleGood(canvas) {
  canvas.width = 400;
  canvas.height = 300;
  const ctx = canvas.getContext('2d');

  // Background
  ctx.fillStyle = '#1a1a2e';
  ctx.fillRect(0, 0, 400, 300);

  // Header
  ctx.fillStyle = '#16213e';
  ctx.fillRect(0, 0, 400, 50);
  ctx.fillStyle = '#e8e8e8';
  ctx.font = 'bold 18px sans-serif';
  ctx.fillText('Dashboard', 16, 32);

  // Cards
  ctx.fillStyle = '#0f3460';
  ctx.fillRect(16, 66, 176, 100);
  ctx.fillRect(208, 66, 176, 100);
  ctx.fillStyle = '#e8e8e8';
  ctx.font = '14px sans-serif';
  ctx.fillText('Active Users', 32, 96);
  ctx.fillText('Revenue', 224, 96);
  ctx.font = 'bold 28px sans-serif';
  ctx.fillText('12,847', 32, 140);
  ctx.fillText('$84.2k', 224, 140);

  // Button — good contrast
  ctx.fillStyle = '#e94560';
  ctx.fillRect(16, 186, 120, 40);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 14px sans-serif';
  ctx.fillText('View Report', 30, 212);

  // Footer text — good contrast
  ctx.fillStyle = '#a0a0b0';
  ctx.font = '12px sans-serif';
  ctx.fillText('Last updated: 2 minutes ago', 16, 270);
}

export function generateExampleBad(canvas) {
  canvas.width = 400;
  canvas.height = 300;
  const ctx = canvas.getContext('2d');

  // Light gray background
  ctx.fillStyle = '#f0f0f0';
  ctx.fillRect(0, 0, 400, 300);

  // Header with low contrast text
  ctx.fillStyle = '#e0e0e0';
  ctx.fillRect(0, 0, 400, 50);
  ctx.fillStyle = '#c0c0c0'; // BAD: light gray on light gray
  ctx.font = 'bold 18px sans-serif';
  ctx.fillText('Settings', 16, 32);

  // Card with terrible contrast
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(16, 66, 368, 80);
  ctx.fillStyle = '#cccccc'; // BAD: light gray on white
  ctx.font = '14px sans-serif';
  ctx.fillText('Notification Preferences', 32, 96);
  ctx.fillStyle = '#d0d0d0'; // BAD
  ctx.fillText('Choose how you want to be notified', 32, 120);

  // Yellow button with white text
  ctx.fillStyle = '#ffdd44';
  ctx.fillRect(16, 166, 120, 40);
  ctx.fillStyle = '#ffffff'; // BAD: white on yellow
  ctx.font = 'bold 14px sans-serif';
  ctx.fillText('Save', 52, 192);

  // Another bad pair: light blue on white
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(16, 226, 368, 50);
  ctx.fillStyle = '#88bbdd'; // BAD: low contrast
  ctx.font = '12px sans-serif';
  ctx.fillText('Your changes will be saved automatically', 32, 256);
}
