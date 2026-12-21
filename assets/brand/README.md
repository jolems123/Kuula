# Kuula B / Growth brand

Approved identity: three separated angular K strokes and Kuula wordmark. Navy
#103B70, royal blue #1768B5, sky blue #47B8DC, gold #D5AC45.
Canonical vector sources: public/kuula-logo.svg and public/kuula-icon.svg.
Raster asset hashes are pinned in inventory.json. Regenerate with
node scripts/generate-brand-assets.mjs (Inkscape required), then npm run check:brand.
Green remains reserved for actual success/verified states; red for errors/overdue.
Legacy filenames are retained for native compatibility only.

## Downloadable brand kit

brand-kit/Kuula-Brand-Kit.zip holds logos (SVG/PNG), app icons, favicon, social
media graphics, colour palette and the brand guidelines PDF. Rebuild it with:

    pip install fonttools
    python3 scripts/brand-kit/build_vectors.py <dir>/Kuula-Brand-Kit
    node scripts/brand-kit/render.mjs <dir>/Kuula-Brand-Kit   # needs Playwright + Inter font
