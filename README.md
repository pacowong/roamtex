# RoamTeX (Paper Anywhere)

RoamTeX is an offline-first, browser-based LaTeX and Markdown editor for writing research papers anywhere. Create multiple papers, start from IEEE or ACM conference templates, edit BibTeX references, and compile PDFs in the browser with WebAssembly. Documents save locally and can sync across devices with Google Drive.

**Creator:** [Paco Wong](https://github.com/pacowong) · **Live app:** [pacowong.github.io/roamtex](https://pacowong.github.io/roamtex/)

**AI-assisted development:** GPT-6 was used to help build RoamTeX; the app itself does not require an AI model to run.

## Screenshots

Write and compile an IEEE or ACM LaTeX paper in the browser. A clickable outline follows the paper's section headings and jumps to the selected source location. The editor and cached LaTeX projects are available offline; connect Google Drive when you want to sync papers between devices.

![RoamTeX LaTeX editor with an IEEE conference paper and clickable section outline](docs/screenshots/latex-workspace.png)

Each paper has its own editable BibTeX bibliography, ready for citations copied from Google Scholar.

![RoamTeX references.bib editor](docs/screenshots/bibtex-editor.png)

## Features

- Offline-first Progressive Web App with local draft storage.
- Google Drive sync for keeping documents in step across devices.
- Multiple independent LaTeX papers and Markdown notes.
- Multi-file LaTeX projects with editable included `.tex`/`.bib` files and uploaded figures or other assets.
- Import LaTeX source archives directly from an arXiv abstract, HTML, or source link.
- IEEE conference (`IEEEtran`) and ACM conference (`acmart`) templates.
- Clickable LaTeX section outline for jumping between headings while editing.
- Focus mode and side-by-side PDF preview while editing a paper.
- Per-paper BibTeX bibliography editor and PDF compilation in the browser using WebAssembly.
- Conflict review for comparing changes made on different devices.

RoamTeX is an open-source project for people looking for an offline LaTeX editor, a browser-based research paper editor, IEEE or ACM paper templates, BibTeX bibliography editing, or Google Drive document sync.

## Run locally

1. Install Node.js 20 or newer.
2. Create a Google Cloud project, enable the Google Drive API, and configure the OAuth consent screen.
3. Create a **Web application** OAuth client. Add `http://localhost:5173` and the HTTPS origin you will use on your devices to **Authorized JavaScript origins**. Reuse this same client ID on both origins so the app can access its own Drive file from each device. For an app in Testing status, add your Google account as a test user.
4. Copy `.env.example` to `.env.local` and set `VITE_GOOGLE_CLIENT_ID`. To let users choose a Drive folder, also enable the Google Picker API, create an API key restricted to that API and your app's website origins, and set `VITE_GOOGLE_API_KEY` and `VITE_GOOGLE_PROJECT_NUMBER` from the same Google Cloud project.
5. Run:

   ```sh
   npm install
   npm run dev
   ```

The app can be built without a real Google client ID; Drive sync stays disabled until it is configured. The Playwright tests use a mock Google OAuth response and mock Drive API so the sync flow can be checked without writing test files to a real Drive account. Run them with `npm run test:e2e`.

The browser app uses Google Identity Services, Google Picker, and the Drive API directly. It requests the `drive.file` scope and creates a `Paper Anywhere` folder containing `Paper Anywhere - Markdown Sync Test.md` as its default. After connecting, users can choose another folder; the selected folder ID is saved with the app-created Drive file so other devices use the same folder automatically. No OAuth client secret belongs in this static app. See Google's [Picker web setup](https://developers.google.com/workspace/drive/picker/guides/web-picker) and [Drive API authorization scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth).

## LaTeX workspace

Use **New document** to create a Markdown note or a LaTeX paper. Documents are stored separately in this browser and appear in the sidebar; connecting Drive discovers and syncs the same documents across devices. Each LaTeX paper has its own source, template choice, and bibliography. The template picker includes IEEE conference (`IEEEtran`) and ACM conference (`acmart`) starters. **Compile PDF** runs pdfLaTeX and BibTeX in the browser using the [Siglum WebAssembly engine](https://github.com/SiglumProject/siglum); the PDF can be previewed and downloaded.

The LaTeX editor has tabs for the paper's `.tex` source and bibliography, plus a clickable outline generated from section commands in the source. IEEE and ACM starters keep `references.bib` inside the `.tex` file; imported projects can edit their separate `.bib` files and other included text files in their own tabs. Upload files or a folder to include figures, custom styles, and other project assets. Assets save locally with the paper; Google Drive keeps them in a linked `<paper>.roamtex.zip` file while the main `.tex` remains readable. Double-click the document title to rename the paper; the sidebar and Drive file name follow the new title.

Choose **Import arXiv** and paste an arXiv abstract, HTML, or source URL. RoamTeX downloads the arXiv source archive, finds the main `.tex` file, and imports its supporting files into a new paper. **Import project** accepts a local ZIP, TAR, or TAR.GZ source archive.

The first compile on each device needs an internet connection to download the engine and any required TeX packages. The engine and packages are cached in that browser for later offline compiles. A package used for the first time must be downloaded while online, and each device builds its own cache.

## Code boundaries

- `src/main.ts` owns the browser UI and coordinates document, sync, and conflict state.
- `src/document-model.ts` defines document templates and pure title and BibTeX helpers.
- `src/draft-store.ts` owns IndexedDB reads and writes; each document has its own stored draft.
- `src/latex-outline.ts` extracts section headings from LaTeX source for the clickable editor outline.
- `src/latex-project.ts` imports ZIP and TAR.GZ projects, normalizes file paths, and packs supporting files for Drive sync.
- `src/conflict-review.ts` renders line diffs for offline and Drive versions without interpreting document syntax.
- `src/google-drive.ts` contains the authenticated Drive API client and file operations.
- `src/latex-workspace.ts` prepares project files and owns the WebAssembly compiler lifecycle.

Keep Drive HTTP requests and local persistence inside their clients. The UI owns Google authorization and Picker state, and persists draft changes before asking Drive to reconcile them so a network failure leaves a recoverable local draft.

## Drive sync check

1. Open the local app online and connect the first browser/device to Drive.
2. Edit the Markdown text. Local autosave happens immediately; Drive autosave follows after a short pause.
3. Open the same app on a second browser/device, connect the same Google account, and confirm it loads the same file.
4. Edit from either device and wait for the other one to receive the change. The app checks Drive when it regains focus and periodically while open.
5. To check offline behavior, take one connected device offline, edit the document, then reconnect it. The edit should sync after reconnection.
6. To check conflict handling, make different edits on two devices before either one syncs. Review changes to compare each version with the last synced text, edit a combined version, or keep either complete version. If Drive changes again while you review, the comparison refreshes and your merge text is preserved.

Each device must connect and load the workspace once while online before it can edit that workspace offline. The app shell and local drafts are cached by the PWA; Google authorization and Drive sync require a network connection. For LaTeX, compile the document and use its packages online once on each device before relying on offline compilation.

### Developer sync diagnostics

Add `?debug=1` to the app URL and reload, then open the browser developer console. `[RoamTeX]` messages report document keys, shortened Drive file IDs, version checks, and conflict decisions. They do not include document text, titles, or OAuth tokens. If two sidebar entries are aliases, `boot.local-documents` and `document.switch` show whether they use the same Drive file ID.

## Test from another computer on your LAN

The dev server binds to all network interfaces. Open the `Network` URL printed by Vite on the other computer (currently `http://192.168.18.16:5173`). Both computers must be on a network that allows device-to-device connections. `localhost` on the second computer points back to that computer, not this server.

Google OAuth checks the requesting page's exact origin. Try adding the LAN origin, including its port, to the Web OAuth client's **Authorized JavaScript origins** before testing Drive from that computer; if Google rejects the plain-HTTP IP origin, use HTTPS. A LAN IP over plain HTTP is not a secure browser context, so service workers and installable offline-PWA behavior require an HTTPS URL (or `localhost` on the same device). Use a shared HTTPS preview for the full PWA and cross-device test.

## Deploy

Run `npm run build` and publish the `dist/` directory to any HTTPS static host. Add that deployment's origin to the OAuth client's Authorized JavaScript origins. GitHub Pages and Cloudflare Pages both work; the OAuth client ID is build-time public configuration.

### GitHub Pages

This repository includes a Pages workflow at `.github/workflows/pages.yml`.

1. Create a GitHub repository and push this project to its `main` branch.
2. In **Settings → Pages**, choose **GitHub Actions** as the build and deployment source.
3. In **Settings → Secrets and variables → Actions → Variables**, add `VITE_GOOGLE_CLIENT_ID`. For folder selection, also add `VITE_GOOGLE_API_KEY` and `VITE_GOOGLE_PROJECT_NUMBER`. These are public browser configuration; keep `.env.local` out of Git.
4. Push to `main` or run the workflow manually. GitHub Pages will provide a URL like `https://<owner>.github.io/<repository>/`.
5. Add the site's origin, `https://<owner>.github.io` (without the repository path), to the OAuth client's **Authorized JavaScript origins**.

GitHub Pages is available for public repositories on GitHub Free; private-repository Pages requires a plan that supports it. See [GitHub's Pages availability docs](https://docs.github.com/en/pages/getting-started-with-github-pages/about-github-pages).

## Next steps

- Add Biber and BibLaTeX support.
- Improve offline package preparation and show which required packages are available locally.
