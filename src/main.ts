import DOMPurify from "dompurify";
import { marked } from "marked";
import { detectEngine, SiglumCompiler, resolveRuntime } from "@siglum/engine";
import type { CompileResult } from "@siglum/engine/compiler";
import workerUrl from "@siglum/engine/worker?url";
import "./styles.css";

const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() ?? "";
const PICKER_API_KEY = import.meta.env.VITE_GOOGLE_API_KEY?.trim() ?? "";
const GOOGLE_PROJECT_NUMBER = import.meta.env.VITE_GOOGLE_PROJECT_NUMBER?.trim() ?? "";
const PICKER_CONFIGURED = Boolean(PICKER_API_KEY && GOOGLE_PROJECT_NUMBER);
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const APP_FOLDER_NAME = "Paper Anywhere";
const APP_FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";
const APP_FOLDER_PROPERTY_VALUE = "workspace-folder-v1";
const APP_PROPERTY_KEY = "paperAnywhereWorkspace";
const APP_FOLDER_ID_PROPERTY = "paperAnywhereFolderId";
const MARKDOWN_PROPERTY_VALUE = "markdown-sync-pilot-v1";
const LATEX_PROPERTY_VALUE = "latex-paper-v1";
const DEFAULT_CONTENT = `# Research notes

This is the first Paper Anywhere sync test. Edit this Markdown file on one device, then open the same workspace on another device to check Drive sync.

## Ideas

- Add an introduction here
- Collect references and questions

## References

Add links or notes here. Use the Research paper file in the sidebar for LaTeX.
`;

const IEEE_TEMPLATE = String.raw`\begin{filecontents*}{references.bib}
% Paste BibTeX entries copied from Google Scholar into this file.
@inproceedings{sample2024,
  author    = {Sample, Alex and Researcher, Riley},
  title     = {A Sample Research Paper},
  booktitle = {Proceedings of the Sample Conference},
  publisher = {Sample Publisher},
  address   = {Sample City},
  year      = {2024},
  pages     = {1--8}
}
\end{filecontents*}

\documentclass[conference]{IEEEtran}
\usepackage{cite}
\usepackage{amsmath,amssymb}

\title{A Sample Research Paper}
\author{\IEEEauthorblockN{Alex Sample}
\IEEEauthorblockA{Example University\\
Email: alex@example.edu}}

\begin{document}
\maketitle

\begin{abstract}
Replace this text with a short summary of your research question, method, and findings.
\end{abstract}

\section{Introduction}
Start writing here. This template uses IEEE conference formatting and BibTeX.
For example, cite a reference with \verb|\cite{sample2024}| \cite{sample2024}.

\section{Method}
Describe your method here. Inline math: $E = mc^2$.

\section{Conclusion}
Summarize the paper's contributions and limitations.

\bibliographystyle{IEEEtran}
\bibliography{references}
\end{document}
`;

const ACM_TEMPLATE = String.raw`\begin{filecontents*}{references.bib}
% Paste BibTeX entries copied from Google Scholar into this file.
@inproceedings{sample2024,
  author    = {Sample, Alex and Researcher, Riley},
  title     = {A Sample Research Paper},
  booktitle = {Proceedings of the Sample Conference},
  publisher = {Sample Publisher},
  address   = {Sample City},
  year      = {2024},
  pages     = {1--8}
}
\end{filecontents*}

\documentclass[sigconf,review,anonymous]{acmart}

\begin{document}
\title{A Sample Research Paper}

\begin{abstract}
Replace this text with a short summary of your research question, method, and findings.
\end{abstract}

\maketitle

\section{Introduction}
Start writing here. This template uses the ACM conference format and BibTeX.
For example, cite a reference with \verb|\cite{sample2024}| \cite{sample2024}.

\section{Method}
Describe your method here. Inline math: $E = mc^2$.

\section{Conclusion}
Summarize the paper's contributions and limitations.

\bibliographystyle{ACM-Reference-Format}
\bibliography{references}
\end{document}
`;

type DocumentDefinition = {
  key: "markdown-sync-test" | "research-paper";
  title: string;
  fileName: string;
  mimeType: string;
  propertyValue: string;
  format: "markdown" | "latex";
  defaultContent: string;
};

const DOCUMENTS: Record<DocumentDefinition["key"], DocumentDefinition> = {
  "markdown-sync-test": {
    key: "markdown-sync-test",
    title: "Markdown sync test",
    fileName: "Paper Anywhere - Markdown Sync Test.md",
    mimeType: "text/markdown",
    propertyValue: MARKDOWN_PROPERTY_VALUE,
    format: "markdown",
    defaultContent: DEFAULT_CONTENT,
  },
  "research-paper": {
    key: "research-paper",
    title: "Research paper",
    fileName: "Research Paper.tex",
    mimeType: "text/plain",
    propertyValue: LATEX_PROPERTY_VALUE,
    format: "latex",
    defaultContent: IEEE_TEMPLATE,
  },
};

type LatexTemplateId = "ieee" | "acm";

const LATEX_TEMPLATES: Record<LatexTemplateId, { label: string; content: string }> = {
  ieee: { label: "IEEE Conference", content: IEEE_TEMPLATE },
  acm: { label: "ACM Conference", content: ACM_TEMPLATE },
};

type StoredDraft = {
  key: DocumentDefinition["key"];
  content: string;
  baselineContent: string;
  fileId: string | null;
  version: string | null;
  title?: string;
  fileName?: string;
  baselineFileName?: string | null;
  folderId?: string | null;
  folderName?: string | null;
  templateId?: LatexTemplateId;
  updatedAt: number;
};

type DriveFile = {
  id: string;
  name: string;
  mimeType?: string;
  modifiedTime?: string;
  version?: string;
  webViewLink?: string;
  parents?: string[];
  appProperties?: Record<string, string>;
};

type PendingConflict = {
  content: string;
  version: string;
};

const app = document.querySelector<HTMLDivElement>("#app")!;
app.innerHTML = `
  <div class="app-frame">
    <header class="topbar">
      <a class="brand" href="#" aria-label="Paper Anywhere home">
        <span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 32 32"><path d="M8 4h10l6 6v18H8z"/><path d="M18 4v7h6M12 16h8M12 20h8M12 24h5"/></svg></span>
        <span class="brand-name">paper anywhere</span>
      </a>
      <div class="topbar-center"><span class="breadcrumb-muted">Workspace</span><span class="crumb-slash">/</span><span id="breadcrumb-document-title">Markdown sync test</span></div>
      <div class="topbar-right">
        <span class="network-indicator"><i class="network-dot"></i><span id="network-label">Online</span></span>
        <button class="avatar-button" id="account-button" type="button" title="Google Drive connection">G</button>
      </div>
    </header>

    <div class="workspace">
      <aside class="sidebar">
        <div class="sidebar-heading">YOUR WORKSPACE <button class="icon-button subtle" aria-label="More workspace options" title="More options" type="button"><svg viewBox="0 0 20 20"><circle cx="4" cy="10" r="1.4"/><circle cx="10" cy="10" r="1.4"/><circle cx="16" cy="10" r="1.4"/></svg></button></div>
        <button class="workspace-switcher" type="button"><span class="workspace-avatar">P</span><span class="workspace-name-wrap"><strong>Personal workspace</strong><small>Private to you</small></span><svg class="chevron" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4"/></svg></button>
        <div class="nav-section-label">FILES</div>
        <button class="file-nav active" id="markdown-nav" type="button"><span class="file-type-icon markdown-icon" aria-hidden="true">MD</span><span>Markdown</span><span class="file-nav-dot"></span></button>
        <button class="file-nav" id="latex-nav" type="button"><span class="file-type-icon latex-icon" aria-hidden="true">TEX</span><span>Research paper</span><span class="file-nav-dot"></span></button>
        <button class="new-file-button" type="button" disabled title="More document types are coming soon"><span>＋</span> New document <span class="soon-label">SOON</span></button>
        <div class="sidebar-spacer"></div>

        <section class="drive-card" aria-labelledby="drive-card-title">
          <div class="drive-card-top"><span class="drive-logo" aria-hidden="true"><svg viewBox="0 0 24 24"><path fill="#4285f4" d="m8.2 3 4.3 0-7.4 12.8H.8z"/><path fill="#34a853" d="m5.1 15.8 2.2 3.8h14.8l-2.2-3.8z"/><path fill="#fbbc04" d="m12.5 3 7.4 12.8-2.2 3.8-7.4-12.8z"/></svg></span><span id="drive-state-pill" class="state-pill disconnected">Not connected</span></div>
          <h2 id="drive-card-title">Google Drive</h2>
          <p id="drive-card-copy">Connect to sync this file between your devices.</p>
          <button class="button button-dark button-full" id="connect-button" type="button"><span class="button-icon"><svg viewBox="0 0 20 20"><path d="M10 3v9m0 0 3-3m-3 3L7 9M4 13v3h12v-3"/></svg></span><span id="connect-button-label">Connect Drive</span></button>
          <button class="text-button hidden" id="choose-folder-button" type="button">Choose another folder</button>
          <p class="folder-picker-note hidden" id="folder-picker-note">Google Picker setup is needed to enable folder selection.</p>
          <button class="text-button hidden" id="open-drive-button" type="button">Open file in Drive <svg viewBox="0 0 16 16"><path d="M6 3h7v7m0-7L6 10"/><path d="M11 9v4H3V5h4"/></svg></button>
        </section>

        <div class="sidebar-footer"><span class="secure-lock"><svg viewBox="0 0 16 16"><rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg></span><span>Saved on this device</span><span class="footer-separator">·</span><span>Private by default</span></div>
      </aside>

      <main class="main-panel">
        <div class="document-heading">
          <div class="document-title-group">
            <div class="eyebrow" id="document-eyebrow">FIRST STEP · DRIVE SYNC</div>
            <h1 id="document-title" tabindex="0" title="Double-click to rename">Markdown sync test</h1>
            <div class="document-meta"><span class="markdown-label" id="document-format"><span class="markdown-glyph">M↓</span> Markdown</span><span class="meta-separator">·</span><span id="save-label">Local draft</span></div>
          </div>
          <div class="document-actions">
            <label class="template-control hidden" id="template-control"><span>Template</span><select id="template-select" aria-label="LaTeX template"><option value="ieee">IEEE Conference</option><option value="acm">ACM Conference</option></select></label>
            <button class="button button-dark hidden" id="compile-button" type="button"><svg viewBox="0 0 20 20"><path d="M5 3.5h6l4 4V17H5z"/><path d="M11 3.5V8h4m-7 4h4m-4 2.5h4"/></svg><span>Compile PDF</span></button>
            <button class="button button-outline" id="sync-button" type="button" disabled><svg viewBox="0 0 20 20"><path d="M16 8a6 6 0 0 0-10.9-2L3 8m0-4v4h4M4 12a6 6 0 0 0 10.9 2L17 12m0 4v-4h-4"/></svg><span id="sync-button-label">Sync now</span></button>
            <button class="button button-outline hidden" id="download-pdf-button" type="button"><svg viewBox="0 0 20 20"><path d="M10 3v9m0 0 3-3m-3 3L7 9M4 14v2h12v-2"/></svg><span>Download PDF</span></button>
            <button class="button button-accent" id="download-button" type="button"><svg viewBox="0 0 20 20"><path d="M10 3v9m0 0 3-3m-3 3L7 9M4 14v2h12v-2"/></svg><span id="download-label">Download .md</span></button>
          </div>
        </div>

        <div class="setup-banner hidden" id="setup-banner" role="status">
          <div class="setup-symbol"><svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="7.5"/><path d="M10 9v4m0-7h.01"/></svg></div>
          <div><strong>One-time Google setup needed</strong><p>Add a Google OAuth web client ID to <code>.env.local</code> to enable Drive. See the setup steps in README.md.</p></div>
        </div>

        <div class="sync-alert hidden" id="sync-alert" role="alert">
          <div class="alert-icon"><svg viewBox="0 0 20 20"><path d="M10 2.5 18 17H2z"/><path d="M10 7v4m0 2.5h.01"/></svg></div>
          <div class="alert-body"><strong id="alert-title">Drive changed on another device</strong><p id="alert-copy">Choose which version to keep. Your local draft is preserved.</p></div>
          <div class="alert-actions"><button class="button button-small button-outline" id="use-drive-button" type="button">Use Drive version</button><button class="button button-small button-dark" id="keep-local-button" type="button">Keep my edits</button></div>
        </div>

        <section class="editor-card" id="editor-card" aria-label="Markdown editor">
          <div class="editor-topline">
            <div class="editor-tabs" role="tablist" aria-label="Document view">
              <button class="editor-tab selected" id="write-tab" type="button" role="tab" aria-selected="true"><svg viewBox="0 0 18 18"><path d="m12.5 3.5 2 2m-9 9 2.5-.5 7-7a1.4 1.4 0 0 0-2-2l-7 7zM4 15h10"/></svg>Write</button>
              <button class="editor-tab" id="preview-tab" type="button" role="tab" aria-selected="false"><svg viewBox="0 0 18 18"><path d="M2 9s2.5-4 7-4 7 4 7 4-2.5 4-7 4-7-4-7-4Z"/><circle cx="9" cy="9" r="1.8"/></svg>Preview</button>
            </div>
            <div class="editor-tools"><span class="compile-status hidden" id="compile-status" role="status"></span><span class="keyboard-hint" id="editor-kind">MARKDOWN</span><button id="copy-markdown-button" class="icon-button" type="button" aria-label="Copy source" title="Copy source"><svg viewBox="0 0 20 20"><rect x="7" y="6" width="9" height="11" rx="1.5"/><path d="M12 4V3H4v10h1"/></svg></button></div>
          </div>
          <div class="latex-filebar hidden" id="latex-filebar" role="tablist" aria-label="LaTeX project files">
            <button class="latex-file-tab selected" id="latex-source-file-tab" type="button" role="tab" aria-selected="true">Research Paper.tex</button>
            <button class="latex-file-tab" id="latex-bib-file-tab" type="button" role="tab" aria-selected="false">references.bib</button>
          </div>
          <div class="editor-body">
            <textarea id="editor" spellcheck="true" aria-label="Markdown source" autocapitalize="sentences"></textarea>
            <article class="markdown-preview hidden" id="preview" aria-label="Markdown preview"></article>
            <iframe class="pdf-preview hidden" id="pdf-preview" title="Compiled LaTeX PDF"></iframe>
          </div>
          <div class="editor-footer"><div class="editor-footer-left"><span class="sync-indicator"><i id="sync-dot" class="sync-dot local"></i><span id="sync-status">Saved on this device</span></span><span class="footer-separator">·</span><span id="network-status-small">Ready to write offline</span></div><div class="editor-footer-right"><span id="word-count">0 words</span><span class="footer-separator">·</span><span id="char-count">0 characters</span></div></div>
        </section>

        <div class="below-editor"><span class="tip-icon"><svg viewBox="0 0 20 20"><path d="M10 2.5a5.3 5.3 0 0 0-3.2 9.5c.7.5 1.2 1.4 1.2 2.3h4c0-.9.5-1.8 1.2-2.3A5.3 5.3 0 0 0 10 2.5Z"/><path d="M8.2 17h3.6M8.5 14.3h3"/></svg></span><p id="workspace-tip"><strong>Write anywhere.</strong> Documents save locally and sync with Google Drive when connected.</p><button class="learn-link" id="offline-help-button" type="button">How offline sync works <span>↗</span></button></div>
      </main>
    </div>
    <div class="toast hidden" id="toast" role="status" aria-live="polite"></div>
  </div>
`;

const editor = document.querySelector<HTMLTextAreaElement>("#editor")!;
const documentTitle = document.querySelector<HTMLHeadingElement>("#document-title")!;
const preview = document.querySelector<HTMLElement>("#preview")!;
const pdfPreview = document.querySelector<HTMLIFrameElement>("#pdf-preview")!;
const writeTab = document.querySelector<HTMLButtonElement>("#write-tab")!;
const previewTab = document.querySelector<HTMLButtonElement>("#preview-tab")!;
const latexFilebar = document.querySelector<HTMLElement>("#latex-filebar")!;
const latexSourceFileTab = document.querySelector<HTMLButtonElement>("#latex-source-file-tab")!;
const latexBibFileTab = document.querySelector<HTMLButtonElement>("#latex-bib-file-tab")!;
const connectButton = document.querySelector<HTMLButtonElement>("#connect-button")!;
const syncButton = document.querySelector<HTMLButtonElement>("#sync-button")!;
const compileButton = document.querySelector<HTMLButtonElement>("#compile-button")!;
const templateControl = document.querySelector<HTMLElement>("#template-control")!;
const templateSelect = document.querySelector<HTMLSelectElement>("#template-select")!;
const downloadPdfButton = document.querySelector<HTMLButtonElement>("#download-pdf-button")!;
const saveLabel = document.querySelector<HTMLElement>("#save-label")!;
const syncStatus = document.querySelector<HTMLElement>("#sync-status")!;
const syncDot = document.querySelector<HTMLElement>("#sync-dot")!;
const setupBanner = document.querySelector<HTMLElement>("#setup-banner")!;
const syncAlert = document.querySelector<HTMLElement>("#sync-alert")!;
const toast = document.querySelector<HTMLElement>("#toast")!;

let accessToken: string | null = null;
let activeDocument = DOCUMENTS["markdown-sync-test"];
let currentDraft: StoredDraft = createDraft(activeDocument);
let activeLatexFile: "source" | "bibliography" = "source";
let pendingConflict: PendingConflict | null = null;
let saveTimer: number | undefined;
let remoteCheckTimer: number | undefined;
let isBusy = false;
let isPreview = false;
let isRenamingTitle = false;
let toastTimer: number | undefined;
let databasePromise: Promise<IDBDatabase> | null = null;
let pickerLibraryPromise: Promise<void> | null = null;
let workspaceFolder: DriveFile | null = null;
let compiler: SiglumCompiler | null = null;
let compilerPromise: Promise<SiglumCompiler> | null = null;
let compilerMessages: string[] = [];
let currentPdfUrl: string | null = null;
let latestCompileId = 0;
let isLatexCompiling = false;

const chooseFolderButton = document.querySelector<HTMLButtonElement>("#choose-folder-button")!;
const folderPickerNote = document.querySelector<HTMLElement>("#folder-picker-note")!;

function createDraft(document: DocumentDefinition): StoredDraft {
  return {
    key: document.key,
    content: document.defaultContent,
    baselineContent: document.defaultContent,
    fileId: null,
    version: null,
    title: document.title,
    fileName: document.fileName,
    baselineFileName: document.fileName,
    folderId: null,
    folderName: null,
    templateId: document.format === "latex" ? "ieee" : undefined,
    updatedAt: Date.now(),
  };
}

function currentDocumentTitle() {
  return currentDraft.title ?? activeDocument.title;
}

function currentDocumentFileName() {
  return currentDraft.fileName ?? activeDocument.fileName;
}

const EMBEDDED_BIBLIOGRAPHY = /(\\begin\{filecontents\*?\}\{([^}]+\.bib)\})([\s\S]*?)(\\end\{filecontents\*?\})/i;

function extractEmbeddedBibliography(source: string) {
  const match = EMBEDDED_BIBLIOGRAPHY.exec(source);
  return match ? match[3].replace(/^\r?\n/, "").replace(/\r?\n$/, "") : "";
}

function replaceEmbeddedBibliography(source: string, content: string) {
  const match = EMBEDDED_BIBLIOGRAPHY.exec(source);
  const normalizedContent = content.replace(/^\r?\n/, "").replace(/\r?\n+$/, "");
  if (!match) {
    return `\\begin{filecontents*}{references.bib}\n${normalizedContent}\n\\end{filecontents*}\n\n${source}`;
  }
  const replacement = `${match[1]}\n${normalizedContent}\n${match[4]}`;
  return `${source.slice(0, match.index)}${replacement}${source.slice(match.index + match[0].length)}`;
}

function selectLatexFile(file: "source" | "bibliography") {
  if (activeDocument.format !== "latex") return;
  activeLatexFile = file;
  editor.value = file === "source" ? currentDraft.content : extractEmbeddedBibliography(currentDraft.content);
  updateCounts();
  updateActiveDocumentUI();
  editor.focus();
}

function updateActiveDocumentUI() {
  const isLatex = activeDocument.format === "latex";
  const isBibliography = isLatex && activeLatexFile === "bibliography";
  document.querySelector("#breadcrumb-document-title")!.textContent = currentDocumentTitle();
  documentTitle.textContent = currentDocumentTitle();
  documentTitle.setAttribute("aria-label", `${currentDocumentTitle()}. Double-click to rename.`);
  document.querySelector("#document-eyebrow")!.textContent = isLatex ? "OFFLINE LATEX WORKSPACE" : "FIRST STEP · DRIVE SYNC";
  document.querySelector("#document-format")!.textContent = isBibliography ? "BibTeX bibliography" : isLatex ? "LaTeX source" : "Markdown";
  document.querySelector("#editor-kind")!.textContent = isBibliography ? "BIBTEX" : isLatex ? "LATEX" : "MARKDOWN";
  editor.setAttribute("aria-label", isBibliography ? "BibTeX source" : `${isLatex ? "LaTeX" : "Markdown"} source`);
  document.querySelector("#editor-card")!.setAttribute("aria-label", isBibliography ? "BibTeX editor" : `${isLatex ? "LaTeX" : "Markdown"} editor`);
  document.querySelector("#download-label")!.textContent = `Download ${isBibliography ? ".bib" : isLatex ? ".tex" : ".md"}`;
  document.querySelector("#copy-markdown-button")!.setAttribute("aria-label", `Copy ${isBibliography ? "BibTeX" : isLatex ? "LaTeX" : "Markdown"} ${isBibliography ? "file" : "source"}`);
  document.querySelector("#copy-markdown-button")!.setAttribute("title", `Copy ${isBibliography ? "BibTeX" : isLatex ? "LaTeX" : "Markdown"} ${isBibliography ? "file" : "source"}`);
  document.querySelector("#workspace-tip")!.innerHTML = isLatex
    ? "<strong>Write and compile locally.</strong> Edit citations in the <code>references.bib</code> tab; they sync with the paper file. Cached projects can compile offline."
    : "<strong>Write anywhere.</strong> Documents save locally and sync with Google Drive when connected.";
  document.querySelector("#markdown-nav")!.classList.toggle("active", !isLatex);
  document.querySelector("#latex-nav")!.classList.toggle("active", isLatex);
  templateControl.classList.toggle("hidden", !isLatex);
  compileButton.classList.toggle("hidden", !isLatex);
  latexFilebar.classList.toggle("hidden", !isLatex || isPreview);
  latexSourceFileTab.textContent = currentDocumentFileName();
  latexSourceFileTab.classList.toggle("selected", activeLatexFile === "source");
  latexSourceFileTab.setAttribute("aria-selected", String(activeLatexFile === "source"));
  latexBibFileTab.classList.toggle("selected", activeLatexFile === "bibliography");
  latexBibFileTab.setAttribute("aria-selected", String(activeLatexFile === "bibliography"));
  downloadPdfButton.classList.toggle("hidden", !isLatex || !currentPdfUrl);
  templateSelect.value = currentDraft.templateId ?? "ieee";
  preview.classList.toggle("hidden", !isPreview || isLatex);
  pdfPreview.classList.toggle("hidden", !isPreview || !isLatex || !currentPdfUrl);
  if (isPreview && !isLatex) void renderPreview();
  if (isLatex && isPreview && !currentPdfUrl) {
    preview.textContent = "Compile this document to see the PDF preview.";
    preview.classList.remove("hidden");
  }
  updateSyncButton();
  updateDriveCard();
}

async function renameActiveDocument(input: string) {
  const extension = activeDocument.format === "latex" ? ".tex" : ".md";
  const title = input.trim()
    .replace(/\.(?:tex|md)$/i, "")
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, " ")
    .replace(/\s+/g, " ")
    .slice(0, 100)
    .trim();
  if (!title || title === currentDocumentTitle()) {
    updateActiveDocumentUI();
    return;
  }

  const previousTitle = currentDocumentTitle();
  const previousFileName = currentDocumentFileName();
  const fileName = `${title}${extension}`;
  currentDraft.title = title;
  currentDraft.fileName = fileName;
  updateActiveDocumentUI();
  await persistDraft();

  if (!accessToken || !currentDraft.fileId || !navigator.onLine) {
    setSyncStatus("Name saved on this device", "local");
    return;
  }

  setBusy(true);
  setSyncStatus("Renaming in Google Drive…", "syncing");
  try {
    const renamed = await renameDriveFile(currentDraft.fileId, fileName);
    currentDraft.version = renamed.version ?? currentDraft.version;
    currentDraft.fileName = renamed.name ?? fileName;
    currentDraft.baselineFileName = currentDraft.fileName;
    await persistDraft();
    setSyncStatus("Renamed in Google Drive", "synced");
  } catch (error) {
    currentDraft.title = previousTitle;
    currentDraft.fileName = previousFileName;
    await persistDraft();
    updateActiveDocumentUI();
    setSyncStatus(errorMessage(error), "error");
    showToast(errorMessage(error));
  } finally {
    setBusy(false);
    updateDriveCard();
    updateSyncButton();
    if (isLocallyDirty() && accessToken && navigator.onLine) queueSync();
  }
}

function startDocumentRename() {
  if (documentTitle.querySelector("input")) return;
  if (isBusy) {
    showToast("Wait for the current Drive operation to finish before renaming this file.");
    return;
  }
  const input = document.createElement("input");
  input.className = "document-title-input";
  input.type = "text";
  input.maxLength = 120;
  input.value = currentDocumentTitle();
  input.setAttribute("aria-label", "Document name");
  isRenamingTitle = true;
  documentTitle.replaceChildren(input);
  input.focus();
  input.select();

  let finished = false;
  const finish = async (save: boolean) => {
    if (finished) return;
    finished = true;
    try {
      if (save) await renameActiveDocument(input.value);
      else updateActiveDocumentUI();
    } finally {
      isRenamingTitle = false;
    }
  };
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void finish(true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      void finish(false);
    }
  });
  input.addEventListener("blur", () => void finish(true));
}

function updateSyncButton() {
  syncButton.disabled = isBusy || !navigator.onLine;
  document.querySelector("#sync-button-label")!.textContent = !accessToken
    ? "Sync now"
    : currentDraft.fileId ? "Sync now" : "Save to Drive";
}

function setSyncStatus(message: string, mode: "local" | "syncing" | "synced" | "error" = "local") {
  syncStatus.textContent = message;
  saveLabel.textContent = mode === "synced" ? "Synced with Drive" : mode === "syncing" ? "Syncing…" : mode === "error" ? "Sync needs attention" : "Local draft";
  syncDot.className = `sync-dot ${mode}`;
}

function showToast(message: string) {
  toast.textContent = message;
  toast.classList.remove("hidden");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.add("hidden"), 3200);
}

function setBusy(busy: boolean) {
  isBusy = busy;
  connectButton.disabled = busy || !CLIENT_ID;
  syncButton.disabled = busy || !navigator.onLine;
  chooseFolderButton.disabled = busy || !PICKER_CONFIGURED;
  const buttonLabel = document.querySelector<HTMLSpanElement>("#connect-button-label");
  if (buttonLabel) buttonLabel.textContent = busy ? "Connecting…" : accessToken ? "Drive connected" : "Connect Drive";
  document.querySelector("#sync-button-label")!.textContent = busy ? "Syncing…" : accessToken && !currentDraft.fileId ? "Save to Drive" : "Sync now";
}

function updateDriveCard() {
  const connected = Boolean(accessToken);
  document.querySelector("#drive-state-pill")!.textContent = connected ? "Connected" : "Not connected";
  document.querySelector("#drive-state-pill")!.className = `state-pill ${connected ? "connected" : "disconnected"}`;
  document.querySelector("#drive-card-copy")!.textContent = connected
    ? `This file syncs with your Google Drive. Folder: ${currentDraft.folderName ?? workspaceFolder?.name ?? APP_FOLDER_NAME}.`
    : "Connect to sync this file between your devices.";
  chooseFolderButton.classList.toggle("hidden", !connected);
  chooseFolderButton.disabled = !PICKER_CONFIGURED || isBusy;
  folderPickerNote.classList.toggle("hidden", !connected || PICKER_CONFIGURED);
}

function updateCounts() {
  const text = editor.value;
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  document.querySelector("#word-count")!.textContent = `${words} ${words === 1 ? "word" : "words"}`;
  document.querySelector("#char-count")!.textContent = `${text.length} characters`;
}

function activateTab(mode: "write" | "preview") {
  isPreview = mode === "preview";
  writeTab.classList.toggle("selected", !isPreview);
  previewTab.classList.toggle("selected", isPreview);
  writeTab.setAttribute("aria-selected", String(!isPreview));
  previewTab.setAttribute("aria-selected", String(isPreview));
  editor.classList.toggle("hidden", isPreview);
  latexFilebar.classList.toggle("hidden", activeDocument.format !== "latex" || isPreview);
  if (activeDocument.format === "latex") {
    const hasPdf = Boolean(currentPdfUrl);
    preview.classList.toggle("hidden", !isPreview || hasPdf);
    pdfPreview.classList.toggle("hidden", !isPreview || !hasPdf);
    if (isPreview && !hasPdf) {
      if (!(preview.textContent ?? "").trim()) preview.textContent = "Compile this document to see the PDF preview.";
      preview.classList.remove("hidden");
    }
  } else {
    preview.classList.toggle("hidden", !isPreview);
    pdfPreview.classList.add("hidden");
    if (isPreview) void renderPreview();
  }
}

async function renderPreview() {
  if (activeDocument.format !== "markdown") return;
  const html = await marked.parse(editor.value, { gfm: true, breaks: false });
  preview.innerHTML = DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
}

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open("paper-anywhere", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("drafts", { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open local storage."));
  });
  return databasePromise;
}

async function readDraft(key: DocumentDefinition["key"] = activeDocument.key): Promise<StoredDraft | null> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction("drafts", "readonly").objectStore("drafts").get(key);
    request.onsuccess = () => resolve((request.result as StoredDraft | undefined) ?? null);
    request.onerror = () => reject(request.error ?? new Error("Could not read the local draft."));
  });
}

async function persistDraft() {
  currentDraft.updatedAt = Date.now();
  const db = await openDatabase();
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction("drafts", "readwrite");
    transaction.objectStore("drafts").put(currentDraft);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Could not save the local draft."));
  });
}

function isLocallyDirty() {
  return currentDraft.content !== currentDraft.baselineContent;
}

function updateDocument(content: string) {
  currentDraft.content = content;
  editor.value = activeDocument.format === "latex" && activeLatexFile === "bibliography"
    ? extractEmbeddedBibliography(content)
    : content;
  updateCounts();
}

function titleFromFileName(fileName: string) {
  if (fileName === activeDocument.fileName) return activeDocument.title;
  return fileName.replace(/\.(?:tex|md)$/i, "");
}

async function adoptRemote(file: DriveFile, content: string) {
  currentDraft.fileId = file.id;
  currentDraft.version = file.version ?? null;
  currentDraft.fileName = file.name ?? currentDocumentFileName();
  currentDraft.title = titleFromFileName(currentDraft.fileName);
  currentDraft.baselineFileName = currentDraft.fileName;
  currentDraft.content = content;
  currentDraft.baselineContent = content;
  updateDocument(content);
  await persistDraft();
  syncAlert.classList.add("hidden");
  pendingConflict = null;
}

function showConflict(remoteContent: string, remoteVersion: string, message = "This file was edited on another device while you had local changes.") {
  pendingConflict = { content: remoteContent, version: remoteVersion };
  document.querySelector("#alert-copy")!.textContent = `${message} Your local edits are saved on this device.`;
  syncAlert.classList.remove("hidden");
  setSyncStatus("Drive changed elsewhere · choose a version", "error");
}

async function requestAccessToken(): Promise<string> {
  if (!CLIENT_ID) throw new Error("Set VITE_GOOGLE_CLIENT_ID in .env.local first. See README.md.");
  const oauth = window.google?.accounts?.oauth2;
  if (!oauth) throw new Error("Google sign-in is still loading. Try again in a moment.");
  return new Promise((resolve, reject) => {
    const client = oauth.initTokenClient({
      client_id: CLIENT_ID,
      scope: DRIVE_SCOPE,
      callback: (response) => {
        if (response.error || !response.access_token) {
          reject(new Error(response.error_description ?? response.error ?? "Google authorization did not complete."));
          return;
        }
        resolve(response.access_token);
      },
      error_callback: (error) => reject(new Error(error.message ?? "Google sign-in popup could not open.")),
    });
    client.requestAccessToken();
  });
}

async function driveRequestAt<T>(url: string, init: RequestInit = {}): Promise<T> {
  if (!accessToken) throw new Error("Connect Google Drive to sync this file.");
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${accessToken}`);
  const response = await fetch(url, { ...init, headers });
  if (response.status === 401) {
    accessToken = null;
    setBusy(false);
    throw new Error("Drive access expired. Connect Drive again to continue syncing.");
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { message?: string } } | null;
    throw new Error(body?.error?.message ?? `Google Drive returned ${response.status}.`);
  }
  return response.json() as Promise<T>;
}

async function driveRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  return driveRequestAt<T>(`https://www.googleapis.com/drive/v3${path}`, init);
}

async function driveUploadRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  return driveRequestAt<T>(`https://www.googleapis.com/upload/drive/v3${path}`, init);
}

async function findWorkspaceFolder(): Promise<DriveFile | null> {
  const query = `name='${APP_FOLDER_NAME}' and mimeType='${APP_FOLDER_MIME_TYPE}' and appProperties has { key='${APP_PROPERTY_KEY}' and value='${APP_FOLDER_PROPERTY_VALUE}' } and trashed=false`;
  const params = new URLSearchParams({
    q: query,
    pageSize: "5",
    orderBy: "modifiedTime desc",
    fields: "files(id,name,mimeType,modifiedTime,version,webViewLink,parents,appProperties)",
  });
  const result = await driveRequest<{ files?: DriveFile[] }>(`/files?${params}`);
  return result.files?.[0] ?? null;
}

async function createWorkspaceFolder(): Promise<DriveFile> {
  const metadata = {
    name: APP_FOLDER_NAME,
    mimeType: APP_FOLDER_MIME_TYPE,
    appProperties: { [APP_PROPERTY_KEY]: APP_FOLDER_PROPERTY_VALUE },
  };
  const params = new URLSearchParams({ fields: "id,name,mimeType,modifiedTime,version,webViewLink,parents,appProperties" });
  return driveRequest<DriveFile>(`/files?${params}`, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify(metadata),
  });
}

async function ensureWorkspaceFolder(): Promise<DriveFile> {
  const found = await findWorkspaceFolder();
  return found ?? createWorkspaceFolder();
}

async function findActiveDriveFile(): Promise<DriveFile | null> {
  const query = `mimeType='${activeDocument.mimeType}' and appProperties has { key='${APP_PROPERTY_KEY}' and value='${activeDocument.propertyValue}' } and trashed=false`;
  const params = new URLSearchParams({
    q: query,
    pageSize: "10",
    orderBy: "modifiedTime desc",
    fields: "files(id,name,mimeType,modifiedTime,version,webViewLink,parents,appProperties)",
  });
  const result = await driveRequest<{ files?: DriveFile[] }>(`/files?${params}`);
  return result.files?.[0] ?? null;
}

async function assignFileToFolder(file: DriveFile, folder: DriveFile): Promise<DriveFile> {
  const params = new URLSearchParams({ fields: "id,name,mimeType,modifiedTime,version,webViewLink,parents,appProperties" });
  if (!file.parents?.includes(folder.id)) {
    params.set("addParents", folder.id);
    if (file.parents?.length) params.set("removeParents", file.parents.join(","));
  }
  const appProperties = { ...file.appProperties, [APP_FOLDER_ID_PROPERTY]: folder.id };
  return driveRequest<DriveFile>(`/files/${encodeURIComponent(file.id)}?${params}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify({ appProperties }),
  });
}

async function getFile(fileId: string): Promise<DriveFile> {
  const params = new URLSearchParams({ fields: "id,name,mimeType,modifiedTime,version,webViewLink,parents,appProperties" });
  return driveRequest<DriveFile>(`/files/${encodeURIComponent(fileId)}?${params}`);
}

async function renameDriveFile(fileId: string, name: string): Promise<DriveFile> {
  const params = new URLSearchParams({ fields: "id,name,mimeType,modifiedTime,version,webViewLink,parents,appProperties" });
  return driveRequest<DriveFile>(`/files/${encodeURIComponent(fileId)}?${params}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify({ name }),
  });
}

async function getFolder(folderId: string): Promise<DriveFile> {
  const folder = await getFile(folderId);
  if (folder.mimeType !== APP_FOLDER_MIME_TYPE) throw new Error("The selected Google Drive folder is no longer available.");
  return folder;
}

async function readFileContent(fileId: string): Promise<string> {
  if (!accessToken) throw new Error("Connect Google Drive to read this file.");
  const response = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (response.status === 401) {
    accessToken = null;
    setBusy(false);
    throw new Error("Drive access expired. Connect Drive again to continue syncing.");
  }
  if (!response.ok) throw new Error(`Could not download the Drive file (${response.status}).`);
  return response.text();
}

function multipartBody(metadata: Record<string, unknown>, content: string, contentMimeType: string) {
  const boundary = `paper_anywhere_${crypto.randomUUID().replaceAll("-", "")}`;
  const body = [
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    `--${boundary}\r\nContent-Type: ${contentMimeType}; charset=UTF-8\r\n\r\n${content}\r\n`,
    `--${boundary}--`,
  ].join("");
  return { boundary, body };
}

async function createDriveDocument(content: string, folder: DriveFile): Promise<DriveFile> {
  const { boundary, body } = multipartBody({
    name: currentDocumentFileName(),
    mimeType: activeDocument.mimeType,
    parents: [folder.id],
    description: `${activeDocument.title} created by Paper Anywhere.`,
    appProperties: {
      [APP_PROPERTY_KEY]: activeDocument.propertyValue,
      [APP_FOLDER_ID_PROPERTY]: folder.id,
    },
  }, content, activeDocument.mimeType);
  return driveUploadRequest<DriveFile>("/files?uploadType=multipart&fields=id,name,mimeType,modifiedTime,version,webViewLink", {
    method: "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body,
  });
}

function loadGooglePicker(): Promise<void> {
  if (window.google?.picker && window.gapi) return Promise.resolve();
  if (pickerLibraryPromise) return pickerLibraryPromise;
  const loading = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://apis.google.com/js/api.js";
    script.async = true;
    script.onload = () => {
      if (!window.gapi) {
        reject(new Error("Google Picker did not load. Please try again."));
        return;
      }
      window.gapi.load("picker", {
        callback: () => window.google?.picker ? resolve() : reject(new Error("Google Picker did not load. Please try again.")),
      });
    };
    script.onerror = () => reject(new Error("Could not load Google Picker. Check your connection and try again."));
    document.head.append(script);
  }).catch((error: unknown) => {
    pickerLibraryPromise = null;
    throw error;
  });
  pickerLibraryPromise = loading;
  return loading;
}

async function chooseDriveFolder(): Promise<void> {
  if (!accessToken || !currentDraft.fileId) return;
  if (!PICKER_CONFIGURED) {
    showToast("Add the Google Picker API key and project number to enable folder selection.");
    return;
  }

  chooseFolderButton.disabled = true;
  try {
    await loadGooglePicker();
    const pickerApi = window.google?.picker;
    if (!pickerApi || !accessToken) throw new Error("Google Drive disconnected before the folder picker opened.");
    const folderView = new pickerApi.DocsView(pickerApi.ViewId.FOLDERS)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(true);
    const picker = new pickerApi.PickerBuilder()
      .addView(folderView)
      .setOAuthToken(accessToken)
      .setDeveloperKey(PICKER_API_KEY)
      .setAppId(GOOGLE_PROJECT_NUMBER)
      .setCallback((response) => {
        if (response.action !== pickerApi.Action.PICKED || !response.docs?.[0]) {
          chooseFolderButton.disabled = !PICKER_CONFIGURED;
          return;
        }
        const selected = response.docs[0];
        void (async () => {
          setBusy(true);
          setSyncStatus("Moving file to the selected folder…", "syncing");
          try {
            if (selected.mimeType && selected.mimeType !== APP_FOLDER_MIME_TYPE) {
              throw new Error("Choose a Google Drive folder.");
            }
            const folder = { id: selected.id, name: selected.name, mimeType: APP_FOLDER_MIME_TYPE };
            const file = await getFile(currentDraft.fileId!);
            const movedFile = await assignFileToFolder(file, folder);
            workspaceFolder = folder;
            currentDraft.folderId = folder.id;
            currentDraft.folderName = folder.name;
            currentDraft.version = movedFile.version ?? currentDraft.version;
            await persistDraft();
            setSyncStatus("Synced with Drive", "synced");
            showToast(`Folder changed to ${folder.name}.`);
          } catch (error) {
            setSyncStatus(errorMessage(error), "error");
            showToast(errorMessage(error));
          } finally {
            setBusy(false);
            updateDriveCard();
            updateSyncButton();
          }
        })();
      })
      .build();
    picker.setVisible(true);
  } catch (error) {
    chooseFolderButton.disabled = !PICKER_CONFIGURED;
    showToast(errorMessage(error));
  }
}

async function updateTestFile(fileId: string, content: string): Promise<DriveFile> {
  await driveUploadRequest<DriveFile>(`/files/${encodeURIComponent(fileId)}?uploadType=media`, {
    method: "PATCH",
    headers: { "Content-Type": `${activeDocument.mimeType}; charset=UTF-8` },
    body: content,
  });
  return getFile(fileId);
}

async function connectAndLoad() {
  if (isBusy || isRenamingTitle) return;
  setBusy(true);
  setSyncStatus("Connecting to Google Drive…", "syncing");
  try {
    if (!accessToken) accessToken = await requestAccessToken();
    await initializeDriveFile();
    updateActiveDocumentUI();
    updateDriveCard();
    connectButton.classList.add("connected-button");
    connectButton.innerHTML = `<span class="button-icon"><svg viewBox="0 0 20 20"><path d="m4 10 4 4 8-8"/></svg></span><span id="connect-button-label">Drive connected</span>`;
    updateSyncButton();
    startRemoteChecks();
    showToast("Drive connected. This file will sync across your devices.");
  } catch (error) {
    accessToken = null;
    setSyncStatus(errorMessage(error), "error");
    showToast(errorMessage(error));
  } finally {
    setBusy(false);
    updateDriveCard();
    updateSyncButton();
    if (accessToken && currentDraft.fileId && isLocallyDirty() && !pendingConflict && navigator.onLine) {
      void syncDocument();
    }
  }
}

async function initializeDriveFile() {
  const stored = await readDraft();
  let file = stored?.fileId ? await getFile(stored.fileId) : await findActiveDriveFile();
  let folder: DriveFile;
  if (file) {
    const savedFolderId = file.appProperties?.[APP_FOLDER_ID_PROPERTY];
    if (savedFolderId) {
      folder = await getFolder(savedFolderId);
      if (!file.parents?.includes(folder.id)) file = await assignFileToFolder(file, folder);
    } else {
      folder = await ensureWorkspaceFolder();
      file = await assignFileToFolder(file, folder);
    }
  } else {
    folder = stored?.folderId ? await getFolder(stored.folderId) : workspaceFolder ?? await ensureWorkspaceFolder();
  }
  workspaceFolder = folder;
  currentDraft.folderId = folder.id;
  currentDraft.folderName = folder.name;
  if (stored) {
    stored.folderId = folder.id;
    stored.folderName = folder.name;
  }

  if (!file) {
    const created = await createDriveDocument(currentDraft.content, folder);
    currentDraft.fileId = created.id;
    currentDraft.version = created.version ?? null;
    currentDraft.fileName = created.name ?? currentDocumentFileName();
    currentDraft.baselineFileName = currentDraft.fileName;
    currentDraft.baselineContent = currentDraft.content;
    await persistDraft();
    await updateDriveLink(created);
    setSyncStatus("Saved to Drive", "synced");
    return;
  }

  const localFileName = stored?.fileName ?? currentDocumentFileName();
  const localNameWasChanged = localFileName !== activeDocument.fileName;
  if (localNameWasChanged && file.name !== localFileName) {
    const previousVersion = file.version;
    file = await renameDriveFile(file.id, localFileName);
    currentDraft.version = file.version ?? currentDraft.version;
    currentDraft.fileName = localFileName;
    currentDraft.title = stored?.title ?? titleFromFileName(localFileName);
    if (stored && stored.version === previousVersion) stored.version = file.version ?? stored.version;
  } else if (!localNameWasChanged && file.name && file.name !== activeDocument.fileName) {
    currentDraft.fileName = file.name;
    currentDraft.title = titleFromFileName(file.name);
    if (stored) {
      stored.fileName = file.name;
      stored.title = currentDraft.title;
    }
  }
  currentDraft.fileName = file.name ?? currentDocumentFileName();
  currentDraft.baselineFileName = currentDraft.fileName;
  if (stored) {
    stored.fileName = currentDraft.fileName;
    stored.title = currentDraft.title;
    stored.baselineFileName = currentDraft.fileName;
  }

  const remoteContent = await readFileContent(file.id);
  const hasSavedLocalEdits = Boolean(stored && stored.content !== stored.baselineContent);
  const belongsToThisFile = stored?.fileId === file.id;
  const remoteContentChanged = Boolean(stored && remoteContent !== stored.baselineContent);
  const remoteVersionChanged = stored?.version !== file.version;

  if (hasSavedLocalEdits && (!belongsToThisFile || (remoteVersionChanged && remoteContentChanged))) {
    currentDraft = stored!;
    currentDraft.fileId = file.id;
    currentDraft.version = file.version ?? null;
    updateDocument(currentDraft.content);
    await persistDraft();
    showConflict(remoteContent, file.version ?? "", belongsToThisFile
      ? "Drive has a newer version than the one you edited offline."
      : "This browser has local edits and Drive has a copy of this file.");
  } else if (hasSavedLocalEdits && belongsToThisFile) {
    currentDraft = stored!;
    currentDraft.fileId = file.id;
    currentDraft.version = file.version ?? null;
    updateDocument(currentDraft.content);
    await persistDraft();
    await syncDocument();
  } else {
    await adoptRemote(file, remoteContent);
    await updateDriveLink(file);
    setSyncStatus("Synced with Drive", "synced");
  }
  await updateDriveLink(file);
  updateDriveCard();
}

async function switchDocument(key: DocumentDefinition["key"]) {
  if (activeDocument.key === key) return;
  if (isBusy || isLatexCompiling || isRenamingTitle) {
    showToast(isLatexCompiling
      ? "Wait for the LaTeX compile to finish, then switch documents."
      : isRenamingTitle
        ? "Finish renaming this document before switching files."
        : "Wait for the current Drive operation to finish, then switch documents.");
    return;
  }
  await persistDraft();
  activeDocument = DOCUMENTS[key];
  currentDraft = await readDraft(key) ?? createDraft(activeDocument);
  activeLatexFile = "source";
  pendingConflict = null;
  syncAlert.classList.add("hidden");
  latestCompileId += 1;
  isPreview = false;
  editor.value = currentDraft.content;
  editor.classList.remove("hidden");
  previewTab.classList.remove("selected");
  writeTab.classList.add("selected");
  previewTab.setAttribute("aria-selected", "false");
  writeTab.setAttribute("aria-selected", "true");
  preview.classList.add("hidden");
  preview.textContent = "";
  pdfPreview.classList.add("hidden");
  document.querySelector<HTMLButtonElement>("#open-drive-button")!.classList.add("hidden");
  document.querySelector<HTMLElement>("#compile-status")!.classList.toggle("hidden", activeDocument.format !== "latex");
  document.querySelector<HTMLElement>("#compile-status")!.textContent = activeDocument.format === "latex" ? "Ready to compile" : "";
  updateCounts();
  updateActiveDocumentUI();
  setSyncStatus("Saved on this device", "local");

  if (accessToken && navigator.onLine) {
    setBusy(true);
    setSyncStatus("Loading from Google Drive…", "syncing");
    try {
      await initializeDriveFile();
      updateActiveDocumentUI();
    } catch (error) {
      setSyncStatus(errorMessage(error), "error");
      showToast(errorMessage(error));
    } finally {
      setBusy(false);
      updateSyncButton();
      updateDriveCard();
      if (accessToken && currentDraft.fileId && isLocallyDirty() && !pendingConflict && navigator.onLine) {
        void syncDocument();
      }
    }
  }
}

async function getLatexCompiler(): Promise<SiglumCompiler> {
  if (compiler) return compiler;
  if (compilerPromise) return compilerPromise;
  compilerPromise = (async () => {
    const runtime = await resolveRuntime();
    const instance = new SiglumCompiler({
      ...runtime,
      workerUrl,
      verbose: false,
      onLog: (message) => {
        compilerMessages.push(message);
        if (compilerMessages.length > 200) compilerMessages.shift();
      },
      onProgress: (stage, detail) => {
        document.querySelector<HTMLElement>("#compile-status")!.textContent = `${stage}: ${detail}`;
      },
    });
    try {
      await instance.init();
      compiler = instance;
      return instance;
    } catch (error) {
      instance.terminate();
      throw error;
    }
  })().catch((error: unknown) => {
    compilerPromise = null;
    throw error;
  });
  return compilerPromise;
}

function prepareLatexProject(source: string) {
  const additionalFiles: Record<string, string> = {};
  const mainSource = source.replace(
    /\\begin\{filecontents\*?\}\{([^}]+\.bib)\}([\s\S]*?)\\end\{filecontents\*?\}/gi,
    (_environment, fileName: string, content: string) => {
      additionalFiles[fileName] = content.replace(/^\r?\n/, "");
      return "";
    },
  );
  return { mainSource, additionalFiles };
}

function addCachedPackageAliases(engine: SiglumCompiler, projectFiles: Record<string, string | Uint8Array>) {
  const aliases = { ...projectFiles };
  const cachedFiles = engine.ctanFetcher.getCachedFiles();
  const packageFilePattern = /\.(?:sty|cls|bst|cfg|def|fd|tex|bib)$/i;
  for (const [path, content] of Object.entries(cachedFiles)) {
    const fileName = path.split(/[\\/]/).at(-1);
    if (fileName && packageFilePattern.test(fileName) && !(fileName in aliases)) aliases[fileName] = content;
  }
  return aliases;
}

async function compileLatex() {
  if (activeDocument.format !== "latex" || isLatexCompiling) return;
  const compileId = ++latestCompileId;
  const documentKey = activeDocument.key;
  const source = currentDraft.content;
  isLatexCompiling = true;
  compilerMessages = [];
  const compileStatus = document.querySelector<HTMLElement>("#compile-status")!;
  compileButton.disabled = true;
  compileButton.querySelector("span")!.textContent = "Compiling…";
  compileStatus.classList.remove("hidden");
  compileStatus.textContent = navigator.onLine ? "Starting the LaTeX engine…" : "Compiling with cached TeX packages…";
  try {
    const engine = await getLatexCompiler();
    const project = prepareLatexProject(source);
    const compileOptions = {
      engine: detectEngine(source),
      mainFile: currentDocumentFileName(),
      additionalFiles: project.additionalFiles,
    };
    let result: CompileResult = await engine.compile(project.mainSource, compileOptions);
    for (let attempt = 0; !result.success && attempt < 2; attempt += 1) {
      const missingPackage = /(?:LaTeX Error: File .* not found|File .* not found|I can't find file)/i.test(`${result.error}\n${result.log ?? ""}`);
      if (!missingPackage) break;
      const additionalFiles = addCachedPackageAliases(engine, project.additionalFiles);
      if (Object.keys(additionalFiles).length === Object.keys(project.additionalFiles).length) break;
      compilerMessages.push(`Retrying with ${Object.keys(additionalFiles).length - Object.keys(project.additionalFiles).length} cached package files available to the document.`);
      result = await engine.compile(project.mainSource, { ...compileOptions, additionalFiles });
    }
    if (compileId !== latestCompileId || activeDocument.key !== documentKey) return;
    if (currentDraft.content !== source) {
      compileStatus.textContent = "Source changed during compile; compile again.";
      return;
    }
    if (!result.success) {
      if (currentPdfUrl) URL.revokeObjectURL(currentPdfUrl);
      currentPdfUrl = null;
      pdfPreview.removeAttribute("src");
      downloadPdfButton.classList.add("hidden");
      const details = compilerMessages.filter((message) => /CTAN|TEXLIVE|bundle fetch|package/i.test(message)).slice(-24).join("\n");
      preview.textContent = `${result.error}\n\n${result.log ?? ""}${details ? `\n\nPackage loading details:\n${details}` : ""}`;
      preview.classList.remove("hidden");
      pdfPreview.classList.add("hidden");
      activateTab("preview");
      compileStatus.textContent = "Compilation failed · see the log";
      return;
    }
    if (currentPdfUrl) URL.revokeObjectURL(currentPdfUrl);
    currentPdfUrl = URL.createObjectURL(new Blob([result.pdf], { type: "application/pdf" }));
    pdfPreview.src = currentPdfUrl;
    downloadPdfButton.classList.remove("hidden");
    compileStatus.textContent = result.cached ? "PDF ready · cached result" : "PDF ready";
    activateTab("preview");
  } catch (error) {
    if (compileId !== latestCompileId || activeDocument.key !== documentKey) return;
    const message = errorMessage(error);
    preview.textContent = `${message}\n\nThe first compile needs an internet connection to fetch the TeX engine and required packages. Try again online, then cached packages can be used offline.`;
    preview.classList.remove("hidden");
    pdfPreview.classList.add("hidden");
    activateTab("preview");
    compileStatus.textContent = "Could not start the LaTeX engine";
  } finally {
    if (compileId === latestCompileId) {
      isLatexCompiling = false;
      compileButton.disabled = false;
      compileButton.querySelector("span")!.textContent = "Compile PDF";
    }
  }
}

async function syncDocument() {
  if (!accessToken || !currentDraft.fileId || !navigator.onLine || isBusy || isRenamingTitle) return;
  if (pendingConflict) return;
  let editsArrivedDuringUpload = false;
  setBusy(true);
  setSyncStatus("Checking Google Drive…", "syncing");
  try {
    let latest = await getFile(currentDraft.fileId);
    const baselineFileName = currentDraft.baselineFileName ?? activeDocument.fileName;
    const localFileName = currentDocumentFileName();
    const localNameChanged = localFileName !== baselineFileName;
    let documentNameChanged = false;

    if (currentDraft.version && latest.version && currentDraft.version !== latest.version) {
      const remoteContent = await readFileContent(currentDraft.fileId);
      const remoteContentChanged = remoteContent !== currentDraft.baselineContent;
      if (isLocallyDirty() && remoteContentChanged) {
        showConflict(remoteContent, latest.version, "Drive changed on another device while this browser also has edits.");
        return;
      }
      if (isLocallyDirty()) {
        currentDraft.version = latest.version;
        currentDraft.baselineFileName = latest.name ?? baselineFileName;
        if (!localNameChanged && latest.name) {
          currentDraft.fileName = latest.name;
          currentDraft.title = titleFromFileName(latest.name);
          documentNameChanged = true;
        }
        updateDocument(currentDraft.content);
        await persistDraft();
      } else {
        const previousTitle = currentDocumentTitle();
        const previousFileName = currentDocumentFileName();
        await adoptRemote(latest, remoteContent);
        documentNameChanged = currentDocumentTitle() !== previousTitle || currentDocumentFileName() !== previousFileName;
        if (localNameChanged) {
          currentDraft.title = titleFromFileName(localFileName);
          currentDraft.fileName = localFileName;
          documentNameChanged = true;
        }
      }
    }

    if (latest.name !== currentDocumentFileName()) {
      latest = await renameDriveFile(currentDraft.fileId, currentDocumentFileName());
      currentDraft.version = latest.version ?? currentDraft.version;
      currentDraft.fileName = latest.name ?? currentDocumentFileName();
      currentDraft.baselineFileName = currentDraft.fileName;
      documentNameChanged = true;
      await persistDraft();
    } else {
      currentDraft.version = latest.version ?? currentDraft.version;
      currentDraft.baselineFileName = latest.name ?? currentDocumentFileName();
    }

    if (isLocallyDirty()) {
      const contentBeingSynced = currentDraft.content;
      const updated = await updateTestFile(currentDraft.fileId, contentBeingSynced);
      currentDraft.version = updated.version ?? latest.version ?? null;
      currentDraft.baselineContent = contentBeingSynced;
      currentDraft.baselineFileName = currentDocumentFileName();
      editsArrivedDuringUpload = currentDraft.content !== contentBeingSynced;
      await persistDraft();
      setSyncStatus("Synced with Drive", "synced");
    } else {
      currentDraft.version = latest.version ?? currentDraft.version;
      await persistDraft();
      setSyncStatus("Synced with Drive", "synced");
    }
    if (documentNameChanged) updateActiveDocumentUI();
  } catch (error) {
    setSyncStatus(errorMessage(error), "error");
  } finally {
    setBusy(false);
    updateSyncButton();
    if (editsArrivedDuringUpload && accessToken && currentDraft.fileId && !pendingConflict && navigator.onLine) {
      queueSync();
    }
  }
}

function queueSync() {
  if (!accessToken || !currentDraft.fileId || !navigator.onLine) return;
  setSyncStatus("Changes saved on this device · waiting to sync", "local");
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void syncDocument(), 1000);
}

function startRemoteChecks() {
  window.clearInterval(remoteCheckTimer);
  remoteCheckTimer = window.setInterval(() => {
    if (!document.hidden && navigator.onLine && accessToken && !isBusy) {
      if (currentDraft.fileId) void syncDocument();
      else void connectAndLoad();
    }
  }, 15000);
}

async function updateDriveLink(file: DriveFile) {
  const link = document.querySelector<HTMLButtonElement>("#open-drive-button")!;
  if (!file.webViewLink) return;
  link.classList.remove("hidden");
  link.onclick = () => window.open(file.webViewLink, "_blank", "noopener,noreferrer");
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong while syncing.";
}

async function useDriveVersion() {
  if (!pendingConflict || !currentDraft.fileId) return;
  const file = await getFile(currentDraft.fileId);
  const content = file.version === pendingConflict.version ? pendingConflict.content : await readFileContent(file.id);
  await adoptRemote(file, content);
  updateActiveDocumentUI();
  await updateDriveLink(file);
  setSyncStatus("Using the Drive version", "synced");
  showToast("Updated this device with the Drive version.");
}

async function keepLocalVersion() {
  if (!pendingConflict || !currentDraft.fileId) return;
  currentDraft.version = pendingConflict.version;
  pendingConflict = null;
  syncAlert.classList.add("hidden");
  await persistDraft();
  await syncDocument();
}

function setOnlineState() {
  const online = navigator.onLine;
  document.querySelector("#network-label")!.textContent = online ? "Online" : "Offline";
  document.querySelector(".network-indicator")!.classList.toggle("offline", !online);
  document.querySelector("#network-status-small")!.textContent = online ? "Ready to sync" : "Offline · edits stay on this device";
  updateSyncButton();
  updateDriveCard();
  if (online && accessToken && !isBusy) {
    if (currentDraft.fileId) void syncDocument();
    else void connectAndLoad();
  }
  else if (!online) setSyncStatus("Offline · local changes are safe", "local");
}

editor.addEventListener("input", () => {
  const content = activeDocument.format === "latex" && activeLatexFile === "bibliography"
    ? replaceEmbeddedBibliography(currentDraft.content, editor.value)
    : editor.value;
  updateDocument(content);
  if (activeDocument.format === "latex") {
    if (currentPdfUrl) URL.revokeObjectURL(currentPdfUrl);
    currentPdfUrl = null;
    pdfPreview.removeAttribute("src");
    pdfPreview.classList.add("hidden");
    downloadPdfButton.classList.add("hidden");
    document.querySelector<HTMLElement>("#compile-status")!.textContent = "Source changed · compile to refresh PDF";
    if (isPreview) {
      preview.textContent = "Source changed. Compile this document to refresh the PDF preview.";
      preview.classList.remove("hidden");
    }
  }
  void persistDraft().then(queueSync).catch((error) => setSyncStatus(errorMessage(error), "error"));
  if (isPreview && activeDocument.format === "markdown") void renderPreview();
});
writeTab.addEventListener("click", () => activateTab("write"));
previewTab.addEventListener("click", () => activateTab("preview"));
latexSourceFileTab.addEventListener("click", () => selectLatexFile("source"));
latexBibFileTab.addEventListener("click", () => selectLatexFile("bibliography"));
documentTitle.addEventListener("dblclick", startDocumentRename);
documentTitle.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && event.target === documentTitle) {
    event.preventDefault();
    startDocumentRename();
  }
});
document.querySelector("#markdown-nav")!.addEventListener("click", () => void switchDocument("markdown-sync-test"));
document.querySelector("#latex-nav")!.addEventListener("click", () => void switchDocument("research-paper"));
connectButton.addEventListener("click", () => void connectAndLoad());
chooseFolderButton.addEventListener("click", () => void chooseDriveFolder());
syncButton.addEventListener("click", () => void (accessToken && currentDraft.fileId ? syncDocument() : connectAndLoad()));
compileButton.addEventListener("click", () => void compileLatex());
templateSelect.addEventListener("change", () => {
  const templateId = templateSelect.value as LatexTemplateId;
  if (!window.confirm(`Replace this document with the ${LATEX_TEMPLATES[templateId].label} template?`)) {
    templateSelect.value = currentDraft.templateId ?? "ieee";
    return;
  }
  currentDraft.templateId = templateId;
  activeLatexFile = "source";
  updateDocument(LATEX_TEMPLATES[templateId].content);
  void persistDraft().then(queueSync).catch((error) => setSyncStatus(errorMessage(error), "error"));
  if (currentPdfUrl) URL.revokeObjectURL(currentPdfUrl);
  currentPdfUrl = null;
  pdfPreview.removeAttribute("src");
  downloadPdfButton.classList.add("hidden");
  document.querySelector<HTMLElement>("#compile-status")!.textContent = "Template changed · compile to preview";
  updateActiveDocumentUI();
});
document.querySelector("#use-drive-button")!.addEventListener("click", () => void useDriveVersion());
document.querySelector("#keep-local-button")!.addEventListener("click", () => void keepLocalVersion());
document.querySelector("#download-button")!.addEventListener("click", () => {
  const isBibFile = activeDocument.format === "latex" && activeLatexFile === "bibliography";
  const content = isBibFile ? editor.value : currentDraft.content;
  const fileName = isBibFile ? "references.bib" : currentDocumentFileName();
  const url = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
});
downloadPdfButton.addEventListener("click", () => {
  if (!currentPdfUrl) return;
  const anchor = document.createElement("a");
  anchor.href = currentPdfUrl;
  anchor.download = currentDocumentFileName().replace(/\.tex$/i, ".pdf");
  anchor.click();
});
document.querySelector("#copy-markdown-button")!.addEventListener("click", async () => {
  await navigator.clipboard.writeText(editor.value);
  const label = activeDocument.format === "latex"
    ? activeLatexFile === "bibliography" ? "BibTeX bibliography" : "LaTeX source"
    : "Markdown source";
  showToast(`${label} copied to clipboard.`);
});
document.querySelector("#account-button")!.addEventListener("click", () => {
  if (accessToken && currentDraft.fileId) void syncDocument();
  else void connectAndLoad();
});
document.querySelector("#offline-help-button")!.addEventListener("click", () => {
  showToast("Each device needs one online sync first. Offline edits sync when that device reconnects.");
});
window.addEventListener("online", setOnlineState);
window.addEventListener("offline", setOnlineState);
window.addEventListener("focus", () => {
  if (accessToken && navigator.onLine) {
    if (currentDraft.fileId) void syncDocument();
    else void connectAndLoad();
  }
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && accessToken && navigator.onLine) {
    if (currentDraft.fileId) void syncDocument();
    else void connectAndLoad();
  }
});

async function boot() {
  if (!CLIENT_ID) {
    setupBanner.classList.remove("hidden");
    connectButton.disabled = true;
    connectButton.title = "Add VITE_GOOGLE_CLIENT_ID to .env.local to connect Drive";
  }
  try {
    const saved = await readDraft();
    if (saved) currentDraft = saved;
    editor.value = currentDraft.content;
    updateCounts();
    setSyncStatus("Saved on this device", "local");
    updateActiveDocumentUI();
  } catch (error) {
    setSyncStatus(errorMessage(error), "error");
  }
  setOnlineState();
  if ("serviceWorker" in navigator && import.meta.env.PROD) {
    void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL });
  }
}

void boot();
