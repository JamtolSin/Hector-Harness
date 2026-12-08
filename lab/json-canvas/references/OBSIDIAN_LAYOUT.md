# Content-sized nodes and Obsidian verification

Use this reference when sizing or rearranging an Obsidian canvas. Keep content, meaningful edges, and labels intact unless the requested edit changes them.

## Connect and identify the view

Follow the available `obsidian-cli` skill for connection and shell quoting. Run `obsidian help` first, select the vault explicitly, and open the exact canvas with `open path=...`. On Windows, the installed `Obsidian.com` console wrapper can be used if `obsidian` is absent from PATH. A disabled CLI requires enabling Settings → General → Advanced → Command line interface; do not install a similarly named npm package.

Confirm the active file path before measuring or taking a screenshot. Inspect output even when the CLI exits successfully. Canvas internals and DOM selectors below are implementation details, not a stable public API: inspect the current view and stop or adapt if they differ. Do not use `eval` to write canvas content; serialize edits directly to the requested `.canvas` files.

## Fit text after choosing width

1. Choose widths that allow readable wrapping. Short event cards can be narrower than detailed role cards; avoid a universal width or height.
2. Let Obsidian render those widths. Measure each text node at 100% zoom, bringing it into view first. Wait for Markdown and any embedded content to settle; repeat if dimensions are still changing.
3. Measure the bottom of the actual Markdown blocks relative to the node's top. Add a modest bottom margin (for example, 16–24 canvas pixels) and optionally round up to a small grid increment. Do not use the preview sizer's height, `min-height`, or a full-height container as the content height.
4. Apply the resulting heights, then compact row spacing and group bounds. Preserve enough space for labels, which may stay relatively large when zooming out.

The following expression can be passed as literal JavaScript to `obsidian vault=... eval code=...`. It measures the active canvas without changing file content and restores the viewport. It covers plain Markdown text cards; images, embeds, code blocks, or custom styling may need additional measurement. Inspect the returned file path before using the measurements.

```javascript
(async () => {
  const view = app.workspace.activeLeaf?.view;
  const canvas = view?.canvas;
  if (!canvas || !view.file?.path.endsWith('.canvas')) {
    throw new Error('Open the intended canvas before measuring');
  }
  const original = canvas.getState();
  const measurements = [];
  try {
    for (const node of canvas.nodes.values()) {
      if (node.getData().type !== 'text') continue;
      canvas.setViewport(node.x + node.width / 2, node.y + node.height / 2, 0);
      let blocks = [];
      for (let attempt = 0; attempt < 20; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 100));
        const sizer = node.nodeEl.querySelector('.markdown-preview-sizer');
        blocks = sizer && node.nodeEl.isConnected ? [...sizer.children].filter(el =>
          [...el.classList].some(name => name.startsWith('el-'))
        ) : [];
        if (blocks.length && blocks.some(el => el.getBoundingClientRect().height > 0)) break;
      }
      if (!blocks.length || !blocks.some(el => el.getBoundingClientRect().height > 0)) {
        throw new Error(`No rendered content for ${node.id}; make the canvas visible and retry`);
      }
      const bottom = Math.max(...blocks.map(el => el.getBoundingClientRect().bottom));
      measurements.push({
        id: node.id,
        width: node.width,
        suggestedHeight: Math.ceil((bottom - node.nodeEl.getBoundingClientRect().top + 24) / 10) * 10
      });
    }
  } finally {
    canvas.setViewport(original.x, original.y, original.zoom);
  }
  return JSON.stringify({ file: view.file.path, measurements });
})()
```

## Verify after applying the layout

- Parse JSON, check IDs and edge references, and compare mirrored views if the task includes them.
- At the intended reading zoom and a useful zoomed-out level, visit every affected region. Offscreen nodes and labels may not be mounted; checking only the current viewport can miss collisions. Example levels such as 100% and 55% are test choices, not universal requirements. Obsidian's internal `setViewport` uses a logarithmic zoom: `Math.log2(scale)`.
- Compare actual `getBoundingClientRect()` bounds for node bodies and edge label text. In the inspected Obsidian version, edge text was available through `edge.labelElement.wrapperEl.firstElementChild`; inspect it before relying on that path. Check label–label, label–node, and node–node collisions. For clipping, compare the rendered content bottom against the node bottom and inspect horizontal overflow where relevant.
- Take `dev:screenshot`, inspect the returned image, and confirm the file/view and settled layout match the measurements. Check arrows, crossing lines, padding, and legibility too; bounding boxes cannot establish all of these. A screenshot command succeeding is not visual inspection.
- If something overlaps, adjust placement, attachment sides, or spacing, or shorten the label without losing its meaning. Do not remove all labels or discard relationships to eliminate overlap. Recheck the changed regions.
- Report the actual checks and zoom levels. If screenshots or DOM access are blocked, keep that limitation explicit and do not bypass the access restriction with another screen-capture mechanism.
