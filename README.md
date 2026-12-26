# TC Papers

English | [日本語](README.ja.md) | [中文](README.zh.md)

Choose “Try a sample paper first” on the welcome screen to explore a scored review and the Understanding graph and tree without uploading a PDF or setting up a connection.

Open your own PDF with selectable text to read it in Understanding mode without AI setup. To get a reviewer-style score, open the “Review” tab and choose “Start review”. The app prompts you to set up a review connection if needed.

Live: https://tik-choco.github.io/tc-papers/

## Live site and known issue

With no further development planned, we will keep the live site online as it is and leave the changes on `develop` out of `main`.

**PDF imports from tc-pdf-viewer fail on the live site.** The fix is in commit `7693c96` on `develop`.

As a workaround, try selecting the original PDF file directly in TC Papers. This workaround has not been verified on the live site.

## Features

- **Sample paper**: [Open the sample in Understanding mode](https://tik-choco.github.io/tc-papers/#paper=sample&mode=study), or choose “Try a sample paper first” on the welcome screen, or close the guide and choose “Try a sample paper” in the empty library. You can explore a scored review and an Understanding graph and tree without uploading a PDF or configuring a connection.
- **Review**: the AI rates six criteria (soundness, evidence, novelty, significance, clarity, reproducibility) with quotes from the paper. The final 0–100 score is computed locally, and ratings whose quotes can't be found in the text are pulled back toward neutral.
- **Understanding mode**: turns the paper into a story graph (problem → method → result → …). Every question you ask adds its answer to an understanding tree, next to the PDF. When the tree gets messy, "Tidy" merges duplicates and fixes placement and order (and can be undone). Use “Copy as Markdown” to save the questions, answers, and page references in your notes.
- **OCR**: image-only pages are read by an image-capable model.
- **tc-pdf-viewer** (on `develop`) lets you import PDFs saved in tc-pdf-viewer.
- **Local first**: PDFs and results stay in the browser, and results are backed up to tc-storage automatically.

## AI

Uses the shared mistai settings of the tc apps: any OpenAI-compatible API, or AI Network (P2P). You can skip AI setup when the guide opens on first launch. With review unconfigured, a PDF with selectable text opens directly in Understanding mode. The guide opens again when an import needs OCR or when you request a review or Understanding action that needs an unconfigured connection. The PDF text and page images are sent to the AI you choose.

**System One decision model (optional)**: pick a System One model under “System One decision model” in AI settings, either over HTTP or shared in a room. It suggests what to read next and also rates each review criterion as probabilities, which makes scores steadier from run to run. It also decides whether the score is capped for unsound methods or a fatal flaw. Quotes are still checked against the paper. Without a decision model, or if it can’t answer, scores come from the review model’s ratings as before. Each review shows which way it was scored. Use the test button in the same settings tab to check the connection. The beginning of the PDF text and the review summary are sent to the decision model.

Reading suggestions setup and troubleshooting ([English](docs/reading-suggestions.md) | [日本語](docs/reading-suggestions.ja.md) | [中文](docs/reading-suggestions.zh.md))

## Development

The mistlib web wrapper is installed from npm as `@tik-choco/mistlib-web`. The deployed site uses exactly the `@tik-choco/mistlib` and `@tik-choco/mistlib-web` versions in `package-lock.json`, and the deploy fails if they differ. To update them, commit a new `package-lock.json` and check saving, restoring and the sample in a real browser first.

```sh
npm install
npm run dev
npm test
npm run test:e2e
npm run build   # VITE_BASE_PATH=/tc-papers/ for a subpath
```

## License

[MIT](LICENSE)
