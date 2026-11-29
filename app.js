import { checkContrast, suggestFix, rgbToHex, THRESHOLDS } from './wcag.js';
import { analyzeImage, drawOverlay, generateExampleGood, generateExampleBad } from './analyzer.js';

// --- State ---
let currentResults = null;
let currentStandard = 'AA';
let currentImage = null;

// --- DOM refs ---
const dropZone = document.getElementById('drop-zone');
const fileInput = document.getElementById('file-input');
const browseBtn = document.getElementById('browse-btn');
const resultsSection = document.getElementById('results');
const imageContainer = document.getElementById('image-container');
const originalCanvas = document.getElementById('original-canvas');
const overlayCanvas = document.getElementById('overlay-canvas');
const pairsTable = document.getElementById('pairs-tbody');
const summaryEl = document.getElementById('summary');
const standardToggle = document.getElementById('standard-toggle');
const exportBtn = document.getElementById('export-btn');
const newScanBtn = document.getElementById('new-scan-btn');
const spinner = document.getElementById('spinner');
const exampleBtns = document.querySelectorAll('.example-btn');

// --- Event listeners ---

browseBtn.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', (e) => {
  if (e.target.files[0]) handleFile(e.target.files[0]);
});

dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.classList.add('dragover');
});
dropZone.addEventListener('dragleave', () => {
  dropZone.classList.remove('dragover');
});
dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropZone.classList.remove('dragover');
  const file = e.dataTransfer.files[0];
  if (file && file.type.startsWith('image/')) handleFile(file);
});

// Paste from clipboard
document.addEventListener('paste', (e) => {
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.type.startsWith('image/')) {
      handleFile(item.getAsFile());
      return;
    }
  }
});

standardToggle.addEventListener('click', () => {
  currentStandard = currentStandard === 'AA' ? 'AAA' : 'AA';
  standardToggle.textContent = `WCAG ${currentStandard}`;
  standardToggle.setAttribute('aria-label', `Current standard: WCAG ${currentStandard}. Click to toggle.`);
  if (currentResults) renderResults();
});

exportBtn.addEventListener('click', exportResults);
newScanBtn.addEventListener('click', resetToDropZone);

exampleBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    const type = btn.dataset.example;
    loadExample(type);
  });
});

// --- Core logic ---

function handleFile(file) {
  const img = new Image();
  img.onload = () => {
    currentImage = img;
    runAnalysis(img);
  };
  img.src = URL.createObjectURL(file);
}

function loadExample(type) {
  const tempCanvas = document.createElement('canvas');
  if (type === 'good') {
    generateExampleGood(tempCanvas);
  } else {
    generateExampleBad(tempCanvas);
  }

  const img = new Image();
  img.onload = () => {
    currentImage = img;
    runAnalysis(img);
  };
  img.src = tempCanvas.toDataURL();
}

function runAnalysis(img) {
  dropZone.style.display = 'none';
  resultsSection.style.display = 'block';
  spinner.style.display = 'flex';
  summaryEl.textContent = '';
  pairsTable.innerHTML = '';

  // Scale large images to max 1200px wide for performance
  const maxW = 1200;
  const scale = img.width > maxW ? maxW / img.width : 1;
  const w = Math.round(img.width * scale);
  const h = Math.round(img.height * scale);

  originalCanvas.width = w;
  originalCanvas.height = h;
  overlayCanvas.width = w;
  overlayCanvas.height = h;

  const ctx = originalCanvas.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);

  // Defer analysis to allow spinner to render
  requestAnimationFrame(() => {
    setTimeout(() => {
      currentResults = analyzeImage(originalCanvas);
      spinner.style.display = 'none';
      renderResults();
    }, 50);
  });
}

function getThreshold() {
  return currentStandard === 'AAA' ? THRESHOLDS.AAA_NORMAL : THRESHOLDS.AA_NORMAL;
}

function renderResults() {
  const { pairs, blockMap } = currentResults;
  const threshold = getThreshold();

  // Draw overlay
  const ctx = overlayCanvas.getContext('2d');
  ctx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
  drawOverlay(overlayCanvas, blockMap, threshold);

  // Summary
  const failing = pairs.filter(p => p.ratio < threshold);
  const passing = pairs.length - failing.length;
  const passRate = pairs.length > 0 ? Math.round((passing / pairs.length) * 100) : 100;

  summaryEl.innerHTML = `
    <span class="stat">${pairs.length} pairs checked</span>
    <span class="stat stat-fail">${failing.length} failing</span>
    <span class="stat stat-pass">${passing} passing</span>
    <span class="stat">${passRate}% pass rate</span>
    <span class="stat stat-standard">WCAG ${currentStandard} (${threshold}:1)</span>
  `;

  // Table
  pairsTable.innerHTML = '';
  for (const pair of pairs) {
    const result = checkContrast(pair.fg, pair.bg);
    const isFailing = pair.ratio < threshold;
    const tr = document.createElement('tr');
    tr.className = isFailing ? 'row-fail' : 'row-pass';

    const fixes = isFailing ? suggestFix(pair.fg, pair.bg, threshold) : [];

    tr.innerHTML = `
      <td>
        <span class="swatch" style="background:${pair.fgHex}"></span>
        <code>${pair.fgHex}</code>
      </td>
      <td>
        <span class="swatch" style="background:${pair.bgHex}"></span>
        <code>${pair.bgHex}</code>
      </td>
      <td>
        <span class="preview" style="background:${pair.bgHex};color:${pair.fgHex}">Aa</span>
      </td>
      <td class="ratio-cell">${pair.ratio.toFixed(2)}:1</td>
      <td>${isFailing ? '<span class="badge badge-fail">FAIL</span>' : '<span class="badge badge-pass">PASS</span>'}</td>
      <td class="fix-cell">${isFailing ? renderFixes(fixes) : '—'}</td>
    `;

    pairsTable.appendChild(tr);
  }
}

function renderFixes(fixes) {
  if (fixes.length === 0) return '<span class="fix-none">No fix found</span>';
  return fixes.map(f => {
    const hex = rgbToHex(...f.suggested);
    return `<div class="fix-suggestion">
      ${f.action} ${f.which}:
      <span class="swatch" style="background:${hex}"></span>
      <code>${hex}</code>
    </div>`;
  }).join('');
}

function exportResults() {
  if (!currentResults) return;
  const threshold = getThreshold();
  const { pairs } = currentResults;

  let text = `Contrast Cop Report — WCAG ${currentStandard}\n`;
  text += `${'='.repeat(50)}\n\n`;

  const failing = pairs.filter(p => p.ratio < threshold);
  text += `${pairs.length} color pairs checked\n`;
  text += `${failing.length} failing (threshold: ${threshold}:1)\n\n`;

  for (const pair of pairs) {
    const status = pair.ratio < threshold ? 'FAIL' : 'PASS';
    text += `[${status}] ${pair.fgHex} on ${pair.bgHex} — ${pair.ratio.toFixed(2)}:1\n`;

    if (pair.ratio < threshold) {
      const fixes = suggestFix(pair.fg, pair.bg, threshold);
      for (const f of fixes) {
        text += `  → ${f.action} ${f.which}: ${rgbToHex(...f.suggested)}\n`;
      }
    }
  }

  const blob = new Blob([text], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'contrast-cop-report.txt';
  a.click();
  URL.revokeObjectURL(url);
}

function resetToDropZone() {
  currentResults = null;
  currentImage = null;
  resultsSection.style.display = 'none';
  dropZone.style.display = 'flex';
  fileInput.value = '';
}
