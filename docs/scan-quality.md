# Measuring scan quality

The [browser benchmark](../tests/e2e/scan-quality.spec.ts) uses the normal photo
picker, automatic edges and straightened preview. CI runs it against the built
app. Search the browser job log for `scan-quality` or open the Playwright
attachment `scan-quality.json`. No benchmark images ship in the app.

The tilted book photograph and five generated scenes have accuracy limits.
The scenes cover a front-facing sheet, a narrow receipt, a dark letterhead, paper and
desk with matching brightness, and A4 tilted by 30 degrees. The simulated camera
is 450 mm from the tilted sheet centre and has a focal length of 750 pixels.

- `iou` is the overlap divided by the union of the proposed and labelled areas.
  A perfect match scores 1.
- `clipped` is the fraction of labelled paper lost. A whole-photo fallback loses
  nothing but can score poorly on overlap.
- `worstCornerPx` is the largest corner error in upright source pixels.
- `aspectError` is the absolute relative error in the preview width-to-height
  ratio. It is null when the physical page proportions are unknown.
- `edgesMs` runs from file selection to visible handles. `previewMs` runs from
  Next to a painted preview. These include UI and browser overhead. Compare
  repeated runs on equivalent machines and keep the first, cold case separate.

For a larger local comparison on a development machine, set `PW_SCAN_LABELS`
to a JSON file outside the checkout and run
`npx playwright test tests/e2e/scan-quality.spec.ts` against a built app. Keep
photos outside the repository too. CI ignores the variable. The local run
disables traces and numbers the photos in input order. Each JPEG or PNG path
is relative to the labels file. Enter upright dimensions and four corners in
pixels, clockwise from top left. Supply the physical aspect when known.

```json
[
  {"file":"sheet.jpg","width":800,"height":1000,
   "corners":[[123,150],[660,154],[678,877],[112,866]],"aspect":0.70707}
]
```

Keep a separate set of photos for final evaluation. Check individual clipping
errors before accepting better averages. The small CI set cannot establish
accuracy across phones.

The [book photograph](https://commons.wikimedia.org/wiki/File:Blank_book_on_a_table.jpg)
by Trey Jones uses [CC0](https://creativecommons.org/publicdomain/zero/1.0/).
The fixture is the 500-pixel Wikimedia thumbnail. The labels follow the front
cover and exclude the shadow and page block.
