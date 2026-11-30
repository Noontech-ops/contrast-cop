# Contrast Cop

Drop a screenshot of any UI. Instantly find every color pair that fails WCAG 2.1 contrast requirements, with fix suggestions that preserve your palette's hue.

## How It Works

1. Drop, paste, or browse for a screenshot
2. The analyzer scans for color boundaries using edge detection and k-means clustering
3. Each detected foreground/background pair is checked against WCAG contrast ratios
4. Failing pairs get fix suggestions — lightness adjustments that keep the original hue

## Features

- **Canvas API image analysis** — edge detection, color clustering, region scanning
- **Mathematically correct WCAG 2.1** — proper sRGB linearization, AA and AAA standards
- **Fix suggestions** — darken or lighten to pass, preserving hue in HSL space
- **Visual overlay** — red highlights on the image where contrast fails
- **Export** — download a plain-text report of all findings
- **Pre-loaded examples** — try it without uploading anything
- **Dark/light mode** — respects system preference
- **No dependencies, no build step, no backend** — pure client-side JavaScript

## Accuracy

The WCAG luminance calculation uses the correct sRGB transfer function:
- Channel ≤ 0.04045: `linear = channel / 12.92`
- Channel > 0.04045: `linear = ((channel + 0.055) / 1.055) ^ 2.4`

Verified against known values: `#767676` on white = 4.54:1 (AA pass).

## Running Tests

```bash
node test.js
```

## Live

[Try it here](https://noontech-ops.github.io/contrast-cop/)

## License

MIT
