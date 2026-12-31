import DOMPurify from "dompurify";
import { marked } from "marked";
import workerUrl from "@siglum/engine/worker?url";
import "./styles.css";
import {
  createDraft,
  createDocumentDefinition,
  DOCUMENTS,
  documentDefinitionFromDraft,
  extractEmbeddedBibliography,
  isBuiltinDocumentKey,
  LATEX_PROPERTY_VALUE,
  LATEX_TEMPLATES,
  MARKDOWN_PROPERTY_VALUE,
  replaceEmbeddedBibliography,
  normalizeDocumentTitle,
  sidebarTitleFor,
  titleFromFileName,
  type DocumentDefinition,
  type DocumentFormat,
  type DocumentKey,
  type DriveFile,
  type LatexTemplateId,
  type PendingConflict,
  type StoredDraft,
} from "./document-model";
import { draftStore } from "./draft-store";
import { debugLog, shortId } from "./dev-logger";
import { GoogleDriveClient } from "./google-drive";
import { renderLineDiff } from "./conflict-review";
import { LatexWorkspace } from "./latex-workspace";
import { parseLatexOutline, type LatexOutlineHeading } from "./latex-outline";
import {
  cloneProjectFiles,
  createProjectArchive,
  createProjectFile,
  fetchArxivProject,
  importLatexArchive,
  isEditableProjectFile,
  mimeTypeForPath,
  openProjectArchive,
  projectFileText,
  projectFilesEqual,
  safeProjectPath,
  titleFromLatexSource,
} from "./latex-project";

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
const DOCUMENT_KEY_PROPERTY = "paperAnywhereDocumentKey";
const PROJECT_ARCHIVE_PROPERTY_KEY = "paperAnywhereProjectArchive";
const PROJECT_ARCHIVE_PROPERTY_VALUE = "latex-project-v1";
const MAIN_FILE_PATH_PROPERTY_KEY = "paperAnywhereMainFilePath";

const app = document.querySelector<HTMLDivElement>("#app")!;
app.innerHTML = `
  <div class="app-frame" id="app-frame">
    <header class="topbar">
      <a class="brand" href="#" aria-label="Paper Anywhere home">
        <span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 32 32"><path d="M8 4h10l6 6v18H8z"/><path d="M18 4v7h6M12 16h8M12 20h8M12 24h5"/></svg></span>
        <span class="brand-name">paper anywhere</span>
      </a>
      <div class="topbar-center"><span class="breadcrumb-muted">Workspace</span><span class="crumb-slash">/</span><span id="breadcrumb-document-title">Markdown sync test</span></div>
      <div class="topbar-right">
        <span class="network-indicator"><i class="network-dot"></i><span id="network-label">Online</span></span>
        <button class="icon-button topbar-focus-button" id="focus-mode-button" type="button" title="Enter focus mode" aria-label="Enter focus mode" aria-pressed="false"><svg viewBox="0 0 20 20"><path d="M7 3H3v4m10-4h4v4M17 13v4h-4M7 17H3v-4"/></svg><span>Focus</span></button>
        <button class="avatar-button" id="account-button" type="button" title="Google Drive connection">G</button>
      </div>
    </header>

    <div class="workspace">
      <aside class="sidebar">
        <div class="sidebar-heading">YOUR WORKSPACE <button class="icon-button subtle" aria-label="More workspace options" title="More options" type="button"><svg viewBox="0 0 20 20"><circle cx="4" cy="10" r="1.4"/><circle cx="10" cy="10" r="1.4"/><circle cx="16" cy="10" r="1.4"/></svg></button></div>
        <button class="workspace-switcher" type="button"><span class="workspace-avatar">P</span><span class="workspace-name-wrap"><strong>Personal workspace</strong><small>Private to you</small></span><svg class="chevron" viewBox="0 0 16 16"><path d="m4 6 4 4 4-4"/></svg></button>
        <div class="nav-section-label">FILES</div>
        <div id="file-list" class="file-list" aria-label="Documents"></div>
        <button class="new-file-button" id="new-document-button" type="button"><span>＋</span> New document</button>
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

      <dialog class="new-document-dialog" id="new-document-dialog" aria-labelledby="new-document-heading">
        <form id="new-document-form">
          <h2 id="new-document-heading">Create a document</h2>
          <label for="new-document-name">Name</label>
          <input id="new-document-name" name="title" type="text" maxlength="100" value="Untitled document" required>
          <label for="new-document-format">Document type</label>
          <select id="new-document-format" name="format">
            <option value="latex">Research paper (LaTeX)</option>
            <option value="markdown">Markdown</option>
          </select>
          <div class="new-document-actions">
            <button class="button button-outline" id="cancel-new-document" type="button">Cancel</button>
            <button class="button button-dark" type="submit">Create document</button>
          </div>
        </form>
      </dialog>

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
            <button class="button button-outline hidden" id="import-arxiv-button" type="button">Import arXiv</button>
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
          <div class="alert-actions"><button class="button button-small button-outline" id="review-conflict-button" type="button">Review differences</button><button class="button button-small button-outline" id="use-drive-button" type="button">Use Drive version</button><button class="button button-small button-dark" id="keep-local-button" type="button">Keep my edits</button></div>
        </div>

        <dialog class="conflict-dialog" id="conflict-dialog" aria-labelledby="conflict-dialog-heading">
          <div class="conflict-dialog-content">
            <div class="conflict-dialog-heading">
              <div><span class="eyebrow">DRIVE SYNC CONFLICT</span><h2 id="conflict-dialog-heading">Review changes</h2></div>
              <button class="icon-button" id="close-conflict-dialog" type="button" aria-label="Close conflict review">×</button>
            </div>
            <p class="conflict-dialog-intro">Both versions are compared with the last version synced on this device. Edit the resolved text below, then save it back to Drive.</p>
            <p class="conflict-project-note hidden" id="conflict-project-note"></p>
            <div class="conflict-diff-grid">
              <section class="conflict-diff-panel" aria-labelledby="conflict-local-heading">
                <h3 id="conflict-local-heading">This device</h3>
                <div id="conflict-local-diff" class="conflict-diff-source" aria-label="This device changes"></div>
              </section>
              <section class="conflict-diff-panel" aria-labelledby="conflict-drive-heading">
                <h3 id="conflict-drive-heading">Google Drive</h3>
                <div id="conflict-drive-diff" class="conflict-diff-source" aria-label="Google Drive changes"></div>
              </section>
            </div>
            <label class="conflict-merge-label" for="conflict-merge-source">Resolved document</label>
            <textarea id="conflict-merge-source" spellcheck="false" aria-label="Resolved document source"></textarea>
            <p class="conflict-save-note">Your merged version stays on this device until Drive accepts the update.</p>
            <div class="conflict-dialog-actions">
              <button class="button button-outline" id="cancel-conflict-review" type="button">Back</button>
              <button class="button button-dark" id="apply-conflict-merge" type="button">Save merged version</button>
            </div>
          </div>
        </dialog>

      <dialog class="new-document-dialog import-arxiv-dialog" id="import-arxiv-dialog" aria-labelledby="import-arxiv-heading">
        <form id="import-arxiv-form">
          <h2 id="import-arxiv-heading">Import an arXiv paper</h2>
          <p>Paste an arXiv abstract, HTML, or source link. RoamTeX downloads the LaTeX source and project assets into a new paper.</p>
          <label for="arxiv-url">arXiv link</label>
          <input id="arxiv-url" name="url" type="url" placeholder="https://arxiv.org/abs/1706.03762" required>
          <p class="import-arxiv-status hidden" id="import-arxiv-status" role="status"></p>
          <div class="new-document-actions">
            <button class="button button-outline" id="cancel-arxiv-import" type="button">Cancel</button>
            <button class="button button-dark" id="submit-arxiv-import" type="submit">Import paper</button>
          </div>
        </form>
      </dialog>

        <div class="editor-workspace" id="editor-workspace">
          <nav class="latex-outline hidden" id="latex-outline" aria-label="LaTeX section outline">
            <div class="latex-outline-heading"><h2>Outline</h2><span id="latex-outline-count"></span></div>
            <ol class="latex-outline-list" id="latex-outline-list"></ol>
          </nav>
          <section class="editor-card" id="editor-card" aria-label="Markdown editor">
            <div class="editor-topline">
              <div class="editor-tabs" role="tablist" aria-label="Document view">
                <button class="editor-tab selected" id="write-tab" type="button" role="tab" aria-selected="true"><svg viewBox="0 0 18 18"><path d="m12.5 3.5 2 2m-9 9 2.5-.5 7-7a1.4 1.4 0 0 0-2-2l-7 7zM4 15h10"/></svg>Write</button>
                <button class="editor-tab" id="preview-tab" type="button" role="tab" aria-selected="false"><svg viewBox="0 0 18 18"><path d="M2 9s2.5-4 7-4 7 4 7 4-2.5 4-7 4-7-4-7-4Z"/><circle cx="9" cy="9" r="1.8"/></svg>Preview</button>
              </div>
              <div class="editor-tools"><span class="compile-status hidden" id="compile-status" role="status"></span><button class="editor-view-button hidden" id="outline-toggle-button" type="button" aria-pressed="true" title="Hide section outline"><svg viewBox="0 0 20 20"><path d="M8 5h9M8 10h9M8 15h9"/><circle cx="4" cy="5" r=".8"/><circle cx="4" cy="10" r=".8"/><circle cx="4" cy="15" r=".8"/></svg><span>Outline</span></button><button class="editor-view-button hidden" id="split-preview-button" type="button" aria-pressed="false" title="Show PDF beside the editor"><svg viewBox="0 0 20 20"><rect x="2.5" y="3" width="15" height="14" rx="1.5"/><path d="M10 3v14M5.5 6.5h2m-2 3h2m5-3h2m-2 3h2"/></svg><span>Side view</span></button><span class="keyboard-hint" id="editor-kind">MARKDOWN</span><button id="copy-markdown-button" class="icon-button" type="button" aria-label="Copy source" title="Copy source"><svg viewBox="0 0 20 20"><rect x="7" y="6" width="9" height="11" rx="1.5"/><path d="M12 4V3H4v10h1"/></svg></button></div>
            </div>
            <div class="latex-filebar hidden" id="latex-filebar" role="tablist" aria-label="LaTeX project files">
              <button class="latex-file-tab selected" id="latex-source-file-tab" type="button" role="tab" aria-selected="true">Research Paper.tex</button>
              <button class="latex-file-tab" id="latex-bib-file-tab" type="button" role="tab" aria-selected="false">references.bib</button>
              <div class="additional-project-files" id="additional-project-files"></div>
              <div class="latex-file-actions">
                <button class="project-action-button" id="add-project-files-button" type="button" title="Upload project files">＋ Files</button>
                <button class="project-action-button" id="add-project-folder-button" type="button" title="Upload a folder with its relative paths">＋ Folder</button>
                <button class="project-action-button" id="import-project-archive-button" type="button" title="Import a ZIP or tar.gz LaTeX project">Import project</button>
              </div>
            </div>
            <input class="hidden" id="project-files-input" type="file" multiple aria-label="Upload LaTeX project files">
            <input class="hidden" id="project-folder-input" type="file" multiple webkitdirectory aria-label="Upload a LaTeX project folder">
            <input class="hidden" id="project-archive-input" type="file" accept=".zip,.tar,.gz,.tgz,.tar.gz" aria-label="Import a LaTeX project archive">
            <div class="editor-body">
              <textarea id="editor" spellcheck="true" aria-label="Markdown source" autocapitalize="sentences"></textarea>
              <article class="markdown-preview hidden" id="preview" aria-label="Markdown preview"></article>
              <iframe class="pdf-preview hidden" id="pdf-preview" title="Compiled LaTeX PDF"></iframe>
            </div>
            <div class="editor-footer"><div class="editor-footer-left"><span class="sync-indicator"><i id="sync-dot" class="sync-dot local"></i><span id="sync-status">Saved on this device</span></span><span class="footer-separator">·</span><span id="network-status-small">Ready to write offline</span></div><div class="editor-footer-right"><span id="word-count">0 words</span><span class="footer-separator">·</span><span id="char-count">0 characters</span></div></div>
          </section>
          <section class="pdf-side-panel hidden" id="pdf-side-panel" aria-label="Compiled PDF side view">
            <div class="pdf-side-heading"><div><strong>Compiled PDF</strong><span id="pdf-side-status" role="status">Up to date</span></div><button class="icon-button" id="close-pdf-side-view" type="button" aria-label="Close PDF side view" title="Close PDF side view">×</button></div>
            <iframe class="pdf-side-frame" id="pdf-side-preview" title="Compiled PDF beside the editor"></iframe>
          </section>
        </div>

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
const additionalProjectFiles = document.querySelector<HTMLElement>("#additional-project-files")!;
const projectFilesInput = document.querySelector<HTMLInputElement>("#project-files-input")!;
const projectFolderInput = document.querySelector<HTMLInputElement>("#project-folder-input")!;
const projectArchiveInput = document.querySelector<HTMLInputElement>("#project-archive-input")!;
const fileList = document.querySelector<HTMLElement>("#file-list")!;
const newDocumentButton = document.querySelector<HTMLButtonElement>("#new-document-button")!;
const newDocumentDialog = document.querySelector<HTMLDialogElement>("#new-document-dialog")!;
const newDocumentForm = document.querySelector<HTMLFormElement>("#new-document-form")!;
const newDocumentName = document.querySelector<HTMLInputElement>("#new-document-name")!;
const newDocumentFormat = document.querySelector<HTMLSelectElement>("#new-document-format")!;
const importArxivButton = document.querySelector<HTMLButtonElement>("#import-arxiv-button")!;
const importArxivDialog = document.querySelector<HTMLDialogElement>("#import-arxiv-dialog")!;
const importArxivForm = document.querySelector<HTMLFormElement>("#import-arxiv-form")!;
const arxivUrlInput = document.querySelector<HTMLInputElement>("#arxiv-url")!;
const importArxivStatus = document.querySelector<HTMLElement>("#import-arxiv-status")!;
const importArxivSubmit = document.querySelector<HTMLButtonElement>("#submit-arxiv-import")!;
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
const conflictDialog = document.querySelector<HTMLDialogElement>("#conflict-dialog")!;
const localConflictDiff = document.querySelector<HTMLElement>("#conflict-local-diff")!;
const driveConflictDiff = document.querySelector<HTMLElement>("#conflict-drive-diff")!;
const conflictMergeSource = document.querySelector<HTMLTextAreaElement>("#conflict-merge-source")!;
const toast = document.querySelector<HTMLElement>("#toast")!;
const appFrame = document.querySelector<HTMLElement>("#app-frame")!;
const focusModeButton = document.querySelector<HTMLButtonElement>("#focus-mode-button")!;
const editorWorkspace = document.querySelector<HTMLElement>("#editor-workspace")!;
const latexOutline = document.querySelector<HTMLElement>("#latex-outline")!;
const latexOutlineCount = document.querySelector<HTMLElement>("#latex-outline-count")!;
const latexOutlineList = document.querySelector<HTMLOListElement>("#latex-outline-list")!;
const outlineToggleButton = document.querySelector<HTMLButtonElement>("#outline-toggle-button")!;
const splitPreviewButton = document.querySelector<HTMLButtonElement>("#split-preview-button")!;
const pdfSidePanel = document.querySelector<HTMLElement>("#pdf-side-panel")!;
const pdfSideStatus = document.querySelector<HTMLElement>("#pdf-side-status")!;
const pdfSidePreview = document.querySelector<HTMLIFrameElement>("#pdf-side-preview")!;
const closePdfSideViewButton = document.querySelector<HTMLButtonElement>("#close-pdf-side-view")!;
let latexOutlineHeadings: LatexOutlineHeading[] = [];

let accessToken: string | null = null;
let activeDocument = DOCUMENTS["markdown-sync-test"];
let currentDraft: StoredDraft = createDraft(activeDocument);
const documentRegistry = new Map<string, DocumentDefinition>(Object.values(DOCUMENTS).map((definition) => [definition.key, definition]));
const draftsByKey = new Map<string, StoredDraft>();
let activeLatexFile: "source" | "bibliography" | "project" = "source";
let activeProjectFilePath: string | null = null;
let pendingConflict: PendingConflict | null = null;
let saveTimer: number | undefined;
let remoteCheckTimer: number | undefined;
let remoteDocumentsCheckTimer: number | undefined;
let isBusy = false;
let isPreview = false;
let isFocusMode = false;
let isOutlineVisible = true;
let isPdfSplitView = false;
let isRenamingTitle = false;
let isSwitchingDocument = false;
let isLoadingDriveDocument = false;
let isFolderPickerOpen = false;
let isResolvingConflict = false;
let toastTimer: number | undefined;
let pickerLibraryPromise: Promise<void> | null = null;
let workspaceFolder: DriveFile | null = null;
let currentPdfUrl: string | null = null;
let compiledLatexSource: string | null = null;
let compiledProjectFiles: StoredDraft["projectFiles"] = {};
let lastCompileError: string | null = null;
let latestCompileId = 0;
let latestPreviewId = 0;
let isLatexCompiling = false;

const driveClient = new GoogleDriveClient(
  () => accessToken,
  () => {
    accessToken = null;
    setBusy(isBusy);
    updateDriveCard();
  },
  {
    appFolderName: APP_FOLDER_NAME,
    folderMimeType: APP_FOLDER_MIME_TYPE,
    workspacePropertyKey: APP_PROPERTY_KEY,
    workspacePropertyValue: APP_FOLDER_PROPERTY_VALUE,
    folderIdProperty: APP_FOLDER_ID_PROPERTY,
    appPropertyKey: APP_PROPERTY_KEY,
    documentKeyProperty: DOCUMENT_KEY_PROPERTY,
    projectArchivePropertyKey: PROJECT_ARCHIVE_PROPERTY_KEY,
    projectArchivePropertyValue: PROJECT_ARCHIVE_PROPERTY_VALUE,
    mainFilePathPropertyKey: MAIN_FILE_PATH_PROPERTY_KEY,
  },
);
const latexWorkspace = new LatexWorkspace(workerUrl);

const chooseFolderButton = document.querySelector<HTMLButtonElement>("#choose-folder-button")!;
const folderPickerNote = document.querySelector<HTMLElement>("#folder-picker-note")!;

function currentDocumentTitle() {
  return currentDraft.title ?? activeDocument.title;
}

function currentDocumentFileName() {
  return currentDraft.fileName ?? activeDocument.fileName;
}

function renderDocumentList() {
  fileList.replaceChildren();
  const entries = [...documentRegistry.values()].map((definition) => ({
    definition,
    draft: definition.key === currentDraft.key ? currentDraft : draftsByKey.get(definition.key) ?? null,
  }));
  const titleGroups = new Map<string, typeof entries>();
  for (const entry of entries) {
    const title = sidebarTitleFor(entry.definition.key, entry.draft);
    const groupKey = title.trim().toLocaleLowerCase();
    const group = titleGroups.get(groupKey) ?? [];
    group.push(entry);
    titleGroups.set(groupKey, group);
  }
  const labels = new Map<string, string>();
  for (const group of titleGroups.values()) {
    if (group.length === 1) {
      labels.set(group[0].definition.key, sidebarTitleFor(group[0].definition.key, group[0].draft));
      continue;
    }
    const formatGroups = new Map<DocumentFormat, typeof group>();
    for (const entry of group) {
      const sameFormat = formatGroups.get(entry.definition.format) ?? [];
      sameFormat.push(entry);
      formatGroups.set(entry.definition.format, sameFormat);
    }
    for (const [format, sameFormat] of formatGroups) {
      const formatLabel = format === "latex" ? "LaTeX" : "Markdown";
      const ordered = [...sameFormat].sort((left, right) => left.definition.key.localeCompare(right.definition.key));
      for (const [index, entry] of ordered.entries()) {
        const suffix = sameFormat.length > 1 ? ` · ${formatLabel} ${index + 1}` : ` · ${formatLabel}`;
        labels.set(entry.definition.key, `${sidebarTitleFor(entry.definition.key, entry.draft)}${suffix}`);
      }
    }
  }

  for (const { definition, draft } of entries) {
    const isMarkdownDefault = definition.key === "markdown-sync-test";
    const isLatexDefault = definition.key === "research-paper";
    const button = document.createElement("button");
    button.className = `file-nav${definition.key === activeDocument.key ? " active" : ""}`;
    button.type = "button";
    button.dataset.documentKey = definition.key;
    button.id = isMarkdownDefault ? "markdown-nav" : isLatexDefault ? "latex-nav" : `document-nav-${definition.key}`;
    const icon = document.createElement("span");
    icon.className = `file-type-icon ${definition.format === "latex" ? "latex-icon" : "markdown-icon"}`;
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = definition.format === "latex" ? "TEX" : "MD";
    const title = document.createElement("span");
    title.id = isMarkdownDefault ? "markdown-nav-title" : isLatexDefault ? "latex-nav-title" : `document-title-${definition.key}`;
    title.textContent = labels.get(definition.key) ?? sidebarTitleFor(definition.key, draft);
    button.title = title.textContent;
    const dot = document.createElement("span");
    dot.className = "file-nav-dot";
    button.append(icon, title, dot);
    fileList.append(button);
  }
}

function updateRegisteredDefinition(draft: StoredDraft) {
  if (isBuiltinDocumentKey(draft.key)) return;
  const current = documentRegistry.get(draft.key);
  if (!current) return;
  const updated = {
    ...current,
    title: draft.title ?? current.title,
    fileName: draft.fileName ?? current.fileName,
  };
  documentRegistry.set(draft.key, updated);
  if (activeDocument.key === draft.key) activeDocument = updated;
}

function selectLatexFile(file: "source" | "bibliography") {
  if (activeDocument.format !== "latex") return;
  activeLatexFile = file;
  activeProjectFilePath = null;
  editor.value = file === "source" ? currentDraft.content : bibliographyEditorValue();
  updateCounts();
  updateActiveDocumentUI();
  editor.focus();
}

function selectProjectFile(path: string) {
  if (activeDocument.format !== "latex" || !isEditableProjectFile(path) || !currentDraft.projectFiles?.[path]) return;
  activeLatexFile = "project";
  activeProjectFilePath = path;
  editor.value = projectFileText(currentDraft.projectFiles[path]);
  updateCounts();
  updateActiveDocumentUI();
  editor.focus();
}

function renderProjectFileTabs() {
  additionalProjectFiles.replaceChildren();
  const files = Object.entries(currentDraft.projectFiles ?? {}).sort(([left], [right]) => left.localeCompare(right));
  for (const [path, file] of files) {
    const entry = document.createElement("div");
    entry.className = "project-file-entry";
    const editable = isEditableProjectFile(path);
    if (editable) {
      const select = document.createElement("button");
      select.className = `latex-file-tab project-file-tab${activeLatexFile === "project" && activeProjectFilePath === path ? " selected" : ""}`;
      select.type = "button";
      select.role = "tab";
      select.setAttribute("aria-selected", String(activeLatexFile === "project" && activeProjectFilePath === path));
      select.dataset.projectPath = path;
      select.textContent = path;
      select.title = `Edit ${path}`;
      entry.append(select);
    } else {
      const label = document.createElement("span");
      label.className = "project-asset-name";
      label.textContent = `${path} · ${Math.max(1, Math.round(file.data.byteLength / 1024))} KB`;
      label.title = `${path} (${file.mimeType ?? mimeTypeForPath(path)})`;
      entry.append(label);
    }
    const remove = document.createElement("button");
    remove.className = "project-file-remove";
    remove.type = "button";
    remove.dataset.removeProjectPath = path;
    remove.setAttribute("aria-label", `Remove ${path}`);
    remove.title = `Remove ${path}`;
    remove.textContent = "×";
    entry.append(remove);
    additionalProjectFiles.append(entry);
  }
}

function externalBibliographyPath(): string | null {
  const projectFiles = currentDraft.projectFiles ?? {};
  const source = currentDraft.content.replace(/(?<!\\)%[^\n]*/g, "");
  const bibNames = [
    ...[...source.matchAll(/\\bibliography\s*\{([^}]+)\}/g)].flatMap((match) => match[1]!.split(",")),
    ...[...source.matchAll(/\\addbibresource(?:\s*\[[^\]]*\])?\s*\{([^}]+)\}/g)].map((match) => match[1]!),
  ].map((name) => name.trim().replace(/\.bib$/i, ""));
  const mainDirectory = (currentDraft.mainFilePath ?? "").split("/").slice(0, -1).join("/");
  for (const name of bibNames) {
    const path = `${name}.bib`;
    const localPath = mainDirectory ? `${mainDirectory}/${path}` : path;
    const match = [localPath, path, ...Object.keys(projectFiles).filter((candidate) => candidate.endsWith(`/${path}`))]
      .find((candidate) => projectFiles[candidate]);
    if (match) return match;
  }
  return null;
}

function bibliographyEditorValue() {
  const path = externalBibliographyPath();
  return path ? projectFileText(currentDraft.projectFiles?.[path]) : extractEmbeddedBibliography(currentDraft.content);
}

function updateActiveDocumentUI() {
  const isLatex = activeDocument.format === "latex";
  const isBibliography = isLatex && activeLatexFile === "bibliography";
  const bibProjectPath = isBibliography ? externalBibliographyPath() : null;
  const projectPath = isLatex && activeLatexFile === "project" ? activeProjectFilePath : null;
  const projectFile = projectPath ? currentDraft.projectFiles?.[projectPath] : undefined;
  if (projectPath && !projectFile) {
    activeLatexFile = "source";
    activeProjectFilePath = null;
  }
  const activeProjectPath = projectFile ? projectPath : null;
  const projectExtension = activeProjectPath ? activeProjectPath.split("/").at(-1)?.split(".").at(-1)?.toUpperCase() ?? "FILE" : "";
  renderDocumentList();
  document.querySelector("#breadcrumb-document-title")!.textContent = currentDocumentTitle();
  documentTitle.textContent = currentDocumentTitle();
  documentTitle.setAttribute("aria-label", `${currentDocumentTitle()}. Double-click to rename.`);
  document.querySelector("#document-eyebrow")!.textContent = isLatex ? "OFFLINE LATEX WORKSPACE" : "FIRST STEP · DRIVE SYNC";
  document.querySelector("#document-format")!.textContent = activeProjectPath ?? (isBibliography ? bibProjectPath ?? "BibTeX bibliography" : isLatex ? "LaTeX source" : "Markdown");
  document.querySelector("#editor-kind")!.textContent = activeProjectPath ? projectExtension : isBibliography ? "BIBTEX" : isLatex ? "LATEX" : "MARKDOWN";
  editor.setAttribute("aria-label", activeProjectPath ? `Project file ${activeProjectPath}` : isBibliography ? "BibTeX source" : `${isLatex ? "LaTeX" : "Markdown"} source`);
  document.querySelector("#editor-card")!.setAttribute("aria-label", activeProjectPath ? `Editor for ${activeProjectPath}` : isBibliography ? "BibTeX editor" : `${isLatex ? "LaTeX" : "Markdown"} editor`);
  document.querySelector("#download-label")!.textContent = `Download ${activeProjectPath ?? (isBibliography ? bibProjectPath ?? "references.bib" : currentDocumentFileName())}`;
  document.querySelector("#copy-markdown-button")!.setAttribute("aria-label", `Copy ${activeProjectPath ?? (isBibliography ? "BibTeX file" : isLatex ? "LaTeX source" : "Markdown source")}`);
  document.querySelector("#copy-markdown-button")!.setAttribute("title", `Copy ${activeProjectPath ?? (isBibliography ? "BibTeX file" : isLatex ? "LaTeX source" : "Markdown source")}`);
  document.querySelector("#workspace-tip")!.innerHTML = isLatex
    ? "<strong>Write and compile locally.</strong> Edit citations in the <code>references.bib</code> tab; they sync with the paper file. Cached projects can compile offline."
    : "<strong>Write anywhere.</strong> Documents save locally and sync with Google Drive when connected.";
  templateControl.classList.toggle("hidden", !isLatex);
  compileButton.classList.toggle("hidden", !isLatex);
  importArxivButton.classList.toggle("hidden", !isLatex);
  latexFilebar.classList.toggle("hidden", !isLatex || isPreview);
  latexSourceFileTab.textContent = currentDocumentFileName();
  latexSourceFileTab.classList.toggle("selected", activeLatexFile === "source");
  latexSourceFileTab.setAttribute("aria-selected", String(activeLatexFile === "source"));
  latexBibFileTab.classList.toggle("selected", activeLatexFile === "bibliography");
  latexBibFileTab.setAttribute("aria-selected", String(activeLatexFile === "bibliography"));
  latexBibFileTab.classList.toggle("hidden", isLatex && Boolean(bibProjectPath));
  latexBibFileTab.textContent = bibProjectPath ?? "references.bib";
  renderProjectFileTabs();
  editor.value = activeProjectPath ? projectFileText(projectFile) : isBibliography ? bibliographyEditorValue() : currentDraft.content;
  downloadPdfButton.classList.toggle("hidden", !isLatex || !currentPdfUrl);
  templateSelect.value = currentDraft.templateId ?? "ieee";
  preview.classList.toggle("hidden", !isPreview || isLatex);
  pdfPreview.classList.toggle("hidden", !isPreview || !isLatex || !currentPdfUrl);
  if (isPreview && !isLatex) void renderPreview();
  if (isLatex && isPreview && !currentPdfUrl) {
    preview.textContent = compiledLatexSource === null ? "Compile this document to see the PDF preview." : "Source changed. Compile this document to refresh the PDF preview.";
    preview.classList.remove("hidden");
  }
  renderLatexOutline();
  updatePdfSplitView();
  updateSyncButton();
  updateDriveCard();
}

function updateDocumentInteractivity() {
  const loading = isLoadingDriveDocument || isSwitchingDocument || isResolvingConflict;
  newDocumentButton.disabled = isBusy || isSwitchingDocument || isRenamingTitle || Boolean(pendingConflict);
  editor.readOnly = loading;
  conflictMergeSource.readOnly = isBusy || isResolvingConflict;
  document.querySelector<HTMLButtonElement>("#close-conflict-dialog")!.disabled = isBusy || isResolvingConflict;
  document.querySelector<HTMLButtonElement>("#cancel-conflict-review")!.disabled = isBusy || isResolvingConflict;
  document.querySelector<HTMLButtonElement>("#apply-conflict-merge")!.disabled = isBusy || isResolvingConflict || !pendingConflict;
  latexSourceFileTab.disabled = loading;
  latexBibFileTab.disabled = loading;
  templateSelect.disabled = loading || isBusy || isRenamingTitle || isLatexCompiling;
  compileButton.disabled = loading || isBusy || isFolderPickerOpen || isLatexCompiling;
}

async function renameActiveDocument(input: string) {
  const extension = activeDocument.format === "latex" ? ".tex" : ".md";
  const title = normalizeDocumentTitle(input);
  if (!title || title === currentDocumentTitle()) {
    updateActiveDocumentUI();
    return;
  }

  const previousTitle = currentDocumentTitle();
  const previousFileName = currentDocumentFileName();
  const fileName = `${title}${extension}`;
  currentDraft.title = title;
  currentDraft.fileName = fileName;
  updateRegisteredDefinition(currentDraft);
  updateActiveDocumentUI();
  try {
    await persistDraft();
  } catch (error) {
    currentDraft.title = previousTitle;
    currentDraft.fileName = previousFileName;
    updateRegisteredDefinition(currentDraft);
    updateActiveDocumentUI();
    throw error;
  }

  if (!accessToken || !currentDraft.fileId || !navigator.onLine) {
    setSyncStatus("Name saved on this device", "local");
    return;
  }

  setBusy(true);
  setSyncStatus("Renaming in Google Drive…", "syncing");
  try {
    const renamed = await driveClient.renameFile(currentDraft.fileId, fileName);
    currentDraft.version = renamed.version ?? currentDraft.version;
    currentDraft.fileName = renamed.name ?? fileName;
    currentDraft.baselineFileName = currentDraft.fileName;
    await persistDraft();
    setSyncStatus("Renamed in Google Drive", "synced");
  } catch (error) {
    currentDraft.title = previousTitle;
    currentDraft.fileName = previousFileName;
    updateRegisteredDefinition(currentDraft);
    await persistDraft();
    updateActiveDocumentUI();
    setSyncStatus(errorMessage(error), "error");
    showToast(errorMessage(error));
  } finally {
    setBusy(false);
    updateDriveCard();
    updateSyncButton();
    if (hasPendingDriveChanges() && accessToken && navigator.onLine) queueSync();
  }
}

function startDocumentRename() {
  if (documentTitle.querySelector("input")) return;
  if (pendingConflict) {
    showToast("Resolve the Google Drive conflict before renaming this file.");
    return;
  }
  if (isBusy || isSwitchingDocument || isLoadingDriveDocument || isFolderPickerOpen) {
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
  updateSyncButton();
  updateDriveCard();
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
    } catch (error) {
      setSyncStatus(errorMessage(error), "error");
      showToast(errorMessage(error));
    } finally {
      isRenamingTitle = false;
      updateDocumentInteractivity();
      updateSyncButton();
      updateDriveCard();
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
  syncButton.disabled = isBusy || isSwitchingDocument || isRenamingTitle || isFolderPickerOpen || Boolean(pendingConflict) || !navigator.onLine || !CLIENT_ID;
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

function setFocusMode(enabled: boolean) {
  isFocusMode = enabled;
  appFrame.classList.toggle("focus-mode", isFocusMode);
  focusModeButton.setAttribute("aria-pressed", String(isFocusMode));
  focusModeButton.setAttribute("aria-label", isFocusMode ? "Exit focus mode" : "Enter focus mode");
  focusModeButton.title = isFocusMode ? "Exit focus mode (Esc)" : "Enter focus mode";
  focusModeButton.querySelector("span")!.textContent = isFocusMode ? "Exit focus" : "Focus";
  focusModeButton.classList.toggle("is-active", isFocusMode);
}

function setBusy(busy: boolean) {
  isBusy = busy;
  connectButton.disabled = busy || isSwitchingDocument || isRenamingTitle || isFolderPickerOpen || Boolean(pendingConflict && accessToken) || !CLIENT_ID || !navigator.onLine;
  syncButton.disabled = busy || isSwitchingDocument || isRenamingTitle || isFolderPickerOpen || Boolean(pendingConflict) || !navigator.onLine || !CLIENT_ID;
  chooseFolderButton.disabled = busy || isSwitchingDocument || isRenamingTitle || isFolderPickerOpen || isLatexCompiling || Boolean(pendingConflict) || !PICKER_CONFIGURED || !navigator.onLine;
  const buttonLabel = document.querySelector<HTMLSpanElement>("#connect-button-label");
  if (buttonLabel) buttonLabel.textContent = busy ? "Connecting…" : accessToken ? "Drive connected" : "Connect Drive";
  connectButton.classList.toggle("connected-button", Boolean(accessToken));
  document.querySelector("#sync-button-label")!.textContent = busy ? "Syncing…" : accessToken && !currentDraft.fileId ? "Save to Drive" : "Sync now";
  updateDocumentInteractivity();
}

function updateDriveCard() {
  const connected = Boolean(accessToken);
  connectButton.disabled = isBusy || isSwitchingDocument || isRenamingTitle || isFolderPickerOpen || Boolean(pendingConflict && accessToken) || !CLIENT_ID || !navigator.onLine;
  document.querySelector("#drive-state-pill")!.textContent = connected ? "Connected" : "Not connected";
  document.querySelector("#drive-state-pill")!.className = `state-pill ${connected ? "connected" : "disconnected"}`;
  document.querySelector("#drive-card-copy")!.textContent = connected
    ? `This file syncs with your Google Drive. Folder: ${currentDraft.folderName ?? workspaceFolder?.name ?? APP_FOLDER_NAME}.`
    : "Connect to sync this file between your devices.";
  chooseFolderButton.classList.toggle("hidden", !connected);
  chooseFolderButton.disabled = !PICKER_CONFIGURED || !navigator.onLine || isBusy || isSwitchingDocument || isRenamingTitle || isFolderPickerOpen || isLatexCompiling || Boolean(pendingConflict);
  folderPickerNote.classList.toggle("hidden", !connected || PICKER_CONFIGURED);
  updateSyncButton();
}

function updateCounts() {
  const text = editor.value;
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  document.querySelector("#word-count")!.textContent = `${words} ${words === 1 ? "word" : "words"}`;
  document.querySelector("#char-count")!.textContent = `${text.length} characters`;
}

function updateLatexOutlineSelection() {
  const cursor = editor.selectionStart ?? 0;
  let activeIndex = -1;
  for (const [index, heading] of latexOutlineHeadings.entries()) {
    if (heading.offset > cursor) break;
    activeIndex = index;
  }
  for (const [index, item] of [...latexOutlineList.children].entries()) {
    const button = item.querySelector("button");
    if (!button) continue;
    if (index === activeIndex) button.setAttribute("aria-current", "location");
    else button.removeAttribute("aria-current");
  }
}

function renderLatexOutline() {
  const canShowOutline = activeDocument.format === "latex" && activeLatexFile === "source" && !isPreview;
  outlineToggleButton.classList.toggle("hidden", !canShowOutline);
  outlineToggleButton.setAttribute("aria-label", isOutlineVisible ? "Hide section outline" : "Show section outline");
  outlineToggleButton.setAttribute("aria-pressed", String(isOutlineVisible));
  outlineToggleButton.title = isOutlineVisible ? "Hide section outline" : "Show section outline";
  const visible = canShowOutline && isOutlineVisible;
  latexOutline.classList.toggle("hidden", !visible);
  editorWorkspace.classList.toggle("with-latex-outline", visible);
  if (!visible) return;

  latexOutlineHeadings = parseLatexOutline(editor.value);
  latexOutlineList.replaceChildren();
  latexOutlineCount.textContent = `${latexOutlineHeadings.length} ${latexOutlineHeadings.length === 1 ? "section" : "sections"}`;
  if (latexOutlineHeadings.length === 0) {
    const empty = document.createElement("li");
    empty.className = "latex-outline-empty";
    empty.textContent = "Add a \\section{} heading to build an outline.";
    latexOutlineList.append(empty);
    return;
  }

  for (const heading of latexOutlineHeadings) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.className = "latex-outline-item";
    button.type = "button";
    button.textContent = heading.title;
    button.title = `Jump to ${heading.title}`;
    button.setAttribute("aria-label", `Jump to ${heading.title}`);
    button.style.setProperty("--outline-depth", String(Math.min(heading.depth, 6)));
    button.addEventListener("click", () => {
      editor.focus();
      editor.setSelectionRange(heading.offset, heading.offset);
      updateLatexOutlineSelection();
    });
    item.append(button);
    latexOutlineList.append(item);
  }
  updateLatexOutlineSelection();
}

function updatePdfSplitView() {
  const available = activeDocument.format === "latex" && Boolean(currentPdfUrl);
  if (!available) isPdfSplitView = false;

  splitPreviewButton.classList.toggle("hidden", !available);
  splitPreviewButton.setAttribute("aria-pressed", String(isPdfSplitView));
  splitPreviewButton.setAttribute("aria-label", isPdfSplitView ? "Close PDF side view" : "Show PDF beside the editor");
  splitPreviewButton.title = isPdfSplitView ? "Close PDF side view" : "Show PDF beside the editor";
  splitPreviewButton.querySelector("span")!.textContent = isPdfSplitView ? "Close PDF" : "Side view";

  const visible = available && isPdfSplitView;
  pdfSidePanel.classList.toggle("hidden", !visible);
  editorWorkspace.classList.toggle("with-pdf-split", visible);
  if (!visible || !currentPdfUrl) {
    pdfSidePreview.removeAttribute("src");
    pdfSidePanel.classList.remove("is-stale", "compile-failed");
    return;
  }

  if (pdfSidePreview.getAttribute("src") !== currentPdfUrl) pdfSidePreview.src = currentPdfUrl;
  const stale = compiledLatexSource !== currentDraft.content || !projectFilesEqual(compiledProjectFiles, currentDraft.projectFiles);
  pdfSidePanel.classList.toggle("is-stale", stale);
  pdfSidePanel.classList.toggle("compile-failed", Boolean(lastCompileError));
  pdfSideStatus.textContent = lastCompileError
    ? "Compile failed · showing previous PDF"
    : stale
      ? "Source changed · PDF is out of date"
      : "Up to date";
}

function togglePdfSplitView() {
  if (!currentPdfUrl || activeDocument.format !== "latex") return;
  isPdfSplitView = !isPdfSplitView;
  if (isPdfSplitView && isPreview) {
    activateTab("write");
    return;
  }
  updatePdfSplitView();
}

function activateTab(mode: "write" | "preview") {
  if (mode === "preview") isPdfSplitView = false;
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
  renderLatexOutline();
  updatePdfSplitView();
}

async function renderPreview() {
  if (activeDocument.format !== "markdown") return;
  const renderId = ++latestPreviewId;
  const documentKey = activeDocument.key;
  const source = currentDraft.content;
  const html = await marked.parse(source, { gfm: true, breaks: false });
  if (renderId !== latestPreviewId || documentKey !== activeDocument.key || !isPreview || source !== currentDraft.content) return;
  preview.innerHTML = DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
}

const readDraft = (key: DocumentKey = activeDocument.key) => draftStore.read(key);
const persistDraft = async (draft: StoredDraft = currentDraft) => {
  await draftStore.save(draft);
  draftsByKey.set(draft.key, draft);
};

async function loadRemoteProjectArchive(draft: StoredDraft, forceRead = false): Promise<{ archive: DriveFile | null; files: NonNullable<StoredDraft["projectFiles"]> }> {
  let archive: DriveFile | null = null;
  if (draft.projectArchiveId) {
    try {
      archive = await driveClient.getFile(draft.projectArchiveId);
    } catch {
      archive = null;
    }
  }
  if (!archive || archive.appProperties?.[PROJECT_ARCHIVE_PROPERTY_KEY] !== PROJECT_ARCHIVE_PROPERTY_VALUE) {
    archive = await driveClient.findProjectArchive(draft.key);
  }
  if (!archive) return { archive: null, files: {} };
  if (!forceRead && archive.version === draft.projectArchiveVersion && draft.baselineProjectFiles) {
    return { archive, files: cloneProjectFiles(draft.baselineProjectFiles) };
  }
  const bytes = await driveClient.readBinaryContent(archive.id);
  return { archive, files: openProjectArchive(bytes) };
}

async function writeProjectArchiveForDocument(
  draft: StoredDraft,
  definition: DocumentDefinition,
  files: NonNullable<StoredDraft["projectFiles"]>,
  currentArchive: DriveFile | null,
  folder?: DriveFile,
): Promise<DriveFile> {
  const bytes = createProjectArchive(files);
  if (currentArchive) return driveClient.updateProjectArchive(currentArchive.id, bytes);
  const destination = folder ?? (draft.folderId ? await driveClient.getFolder(draft.folderId) : workspaceFolder ?? await driveClient.ensureWorkspaceFolder());
  return driveClient.createProjectArchive(definition, draft.fileName ?? definition.fileName, bytes, destination);
}

async function writeProjectArchive(files: NonNullable<StoredDraft["projectFiles"]>, currentArchive: DriveFile | null): Promise<DriveFile> {
  return writeProjectArchiveForDocument(currentDraft, activeDocument, files, currentArchive);
}

async function createNewDocument(titleInput: string, format: DocumentFormat) {
  const title = normalizeDocumentTitle(titleInput);
  if (!title) {
    showToast("Enter a name for the new document.");
    return;
  }
  if (pendingConflict || isBusy || isSwitchingDocument || isRenamingTitle) return;

  const definition = createDocumentDefinition(title, format, crypto.randomUUID());
  debugLog("document.created.local", { documentKey: shortId(definition.key), format });
  const draft = createDraft(definition);
  await persistDraft(draft);
  documentRegistry.set(definition.key, definition);
  renderDocumentList();
  newDocumentDialog.close();
  await switchDocument(definition.key);
}

async function createImportedLatexDocument(imported: { source: string; mainFilePath: string; files: StoredDraft["projectFiles"] }, fallbackTitle: string) {
  if (pendingConflict || isBusy || isSwitchingDocument || isRenamingTitle) throw new Error("Resolve the current Drive operation before importing another paper.");
  const title = normalizeDocumentTitle(titleFromLatexSource(imported.source, fallbackTitle)) || "Imported paper";
  const definition = createDocumentDefinition(title, "latex", crypto.randomUUID());
  const draft = createDraft(definition);
  draft.content = imported.source;
  draft.mainFilePath = safeProjectPath(imported.mainFilePath);
  draft.projectFiles = cloneProjectFiles(imported.files);
  draft.baselineProjectFiles = {};
  draft.templateId = /\\documentclass\s*(?:\[[^\]]*\])?\s*\{acmart\}/i.test(imported.source) ? "acm" : "ieee";
  debugLog("latex.project.imported", {
    documentKey: shortId(definition.key),
    mainFilePath: draft.mainFilePath,
    projectFileCount: Object.keys(draft.projectFiles).length,
  });
  await persistDraft(draft);
  documentRegistry.set(definition.key, definition);
  renderDocumentList();
  await switchDocument(definition.key);
}

async function importArxivPaper(url: string) {
  importArxivSubmit.disabled = true;
  importArxivSubmit.textContent = "Downloading source…";
  importArxivStatus.classList.remove("hidden");
  importArxivStatus.textContent = "Fetching the arXiv source archive and finding its main .tex file…";
  try {
    const imported = await fetchArxivProject(url);
    await createImportedLatexDocument(imported, `arXiv ${imported.arxivId ?? "paper"}`);
    importArxivDialog.close();
    arxivUrlInput.value = "";
    importArxivStatus.classList.add("hidden");
    showToast(`Imported arXiv ${imported.arxivId} with ${Object.keys(imported.files).length} project files.`);
  } catch (error) {
    const message = errorMessage(error);
    importArxivStatus.textContent = message;
    showToast(message);
  } finally {
    importArxivSubmit.disabled = false;
    importArxivSubmit.textContent = "Import paper";
  }
}

async function importLocalProjectArchive(file: File) {
  try {
    const imported = importLatexArchive(new Uint8Array(await file.arrayBuffer()), file.name);
    await createImportedLatexDocument(imported, file.name.replace(/\.(?:tar\.gz|tgz|tar|zip)$/i, ""));
    showToast(`Imported project with ${Object.keys(imported.files).length} additional files.`);
  } catch (error) {
    showToast(errorMessage(error));
  } finally {
    projectArchiveInput.value = "";
  }
}

async function uploadProjectFiles(fileList: FileList | null) {
  if (!fileList?.length || activeDocument.format !== "latex") return;
  try {
    const nextFiles = cloneProjectFiles(currentDraft.projectFiles);
    let projectBytes = Object.values(nextFiles).reduce((sum, file) => sum + file.data.byteLength, 0);
    let added = 0;
    for (const file of Array.from(fileList)) {
      const path = safeProjectPath(file.webkitRelativePath || file.name);
      if (path === currentDraft.mainFilePath || path === currentDocumentFileName()) {
        throw new Error(`${path} is the main source file. Import a ZIP or arXiv link to replace the main paper.`);
      }
      if (file.size > 40 * 1024 * 1024) throw new Error(`${path} is larger than the 40 MB per-file limit.`);
      const existing = nextFiles[path]?.data.byteLength ?? 0;
      projectBytes += file.size - existing;
      if (projectBytes > 100 * 1024 * 1024) throw new Error("A project can use up to 100 MB of source files and assets.");
      const [safePath, projectFile] = createProjectFile(path, new Uint8Array(await file.arrayBuffer()), file.type || mimeTypeForPath(path));
      nextFiles[safePath] = projectFile;
      added += 1;
    }
    currentDraft.projectFiles = nextFiles;
    renderProjectFileTabs();
    updatePdfSplitView();
    document.querySelector<HTMLElement>("#compile-status")!.textContent = "Project files changed · compile to refresh PDF";
    await saveDraftAndQueueSync(currentDraft);
    showToast(`Added ${added} project file${added === 1 ? "" : "s"}.`);
  } catch (error) {
    showToast(errorMessage(error));
  } finally {
    projectFilesInput.value = "";
    projectFolderInput.value = "";
  }
}

async function removeProjectFile(path: string) {
  if (!currentDraft.projectFiles?.[path]) return;
  const nextFiles = cloneProjectFiles(currentDraft.projectFiles);
  delete nextFiles[path];
  currentDraft.projectFiles = nextFiles;
  if (activeProjectFilePath === path) {
    activeLatexFile = "source";
    activeProjectFilePath = null;
    updateActiveDocumentUI();
  } else {
    renderProjectFileTabs();
  }
  updatePdfSplitView();
  document.querySelector<HTMLElement>("#compile-status")!.textContent = "Project files changed · compile to refresh PDF";
  await saveDraftAndQueueSync(currentDraft);
  showToast(`Removed ${path}.`);
}

function saveDraftAndQueueSync(draft: StoredDraft = currentDraft) {
  return persistDraft(draft)
    .then(() => queueSync(draft.key))
    .catch((error: unknown) => setSyncStatus(errorMessage(error), "error"));
}

function isLocallyDirty() {
  return currentDraft.content !== currentDraft.baselineContent
    || !projectFilesEqual(currentDraft.projectFiles, currentDraft.baselineProjectFiles);
}

function hasPendingDriveChanges(draft: StoredDraft = currentDraft, definition: DocumentDefinition = activeDocument) {
  return draft.content !== draft.baselineContent
    || !projectFilesEqual(draft.projectFiles, draft.baselineProjectFiles)
    || (draft.fileName ?? definition.fileName) !== (draft.baselineFileName ?? definition.fileName);
}

function updateDocument(content: string) {
  currentDraft.content = content;
  if (activeDocument.format === "latex" && activeLatexFile === "bibliography") {
    editor.value = bibliographyEditorValue();
  } else if (activeDocument.format === "latex" && activeLatexFile === "project" && activeProjectFilePath) {
    editor.value = projectFileText(currentDraft.projectFiles?.[activeProjectFilePath]);
  } else {
    editor.value = content;
  }
  updateCounts();
  if (activeDocument.format === "latex") {
    if (activeLatexFile === "source") renderLatexOutline();
    if (compiledLatexSource !== null && (compiledLatexSource !== currentDraft.content || !projectFilesEqual(compiledProjectFiles, currentDraft.projectFiles))) {
      document.querySelector<HTMLElement>("#compile-status")!.textContent = lastCompileError
        ? "Compile failed · showing previous PDF"
        : "Source changed · last PDF is out of date";
    }
    updatePdfSplitView();
  }
}

async function adoptRemote(file: DriveFile, content: string, projectArchive: DriveFile | null = null, projectFiles: StoredDraft["projectFiles"] = {}) {
  currentDraft.fileId = file.id;
  currentDraft.version = file.version ?? null;
  currentDraft.fileName = file.name ?? currentDocumentFileName();
  currentDraft.title = titleFromFileName(currentDraft.fileName, activeDocument);
  currentDraft.baselineFileName = currentDraft.fileName;
  currentDraft.content = content;
  currentDraft.baselineContent = content;
  currentDraft.mainFilePath = file.appProperties?.[MAIN_FILE_PATH_PROPERTY_KEY] ?? currentDraft.mainFilePath ?? currentDraft.fileName;
  currentDraft.projectArchiveId = projectArchive?.id ?? null;
  currentDraft.projectArchiveVersion = projectArchive?.version ?? null;
  currentDraft.projectFiles = cloneProjectFiles(projectFiles);
  currentDraft.baselineProjectFiles = cloneProjectFiles(projectFiles);
  if (activeDocument.format === "latex") currentDraft.templateId = /\\documentclass\s*(?:\[[^\]]*\])?\s*\{acmart\}/i.test(content) ? "acm" : "ieee";
  updateRegisteredDefinition(currentDraft);
  updateDocument(content);
  await persistDraft();
  syncAlert.classList.add("hidden");
  pendingConflict = null;
}

function showConflict(
  remoteContent: string,
  remoteVersion: string,
  message = "This file was edited on another device while you had local changes.",
  remoteArchive: DriveFile | null = null,
  remoteProjectFiles?: StoredDraft["projectFiles"],
) {
  pendingConflict = {
    content: remoteContent,
    version: remoteVersion,
    projectFiles: remoteProjectFiles ? cloneProjectFiles(remoteProjectFiles) : undefined,
    projectArchiveId: remoteArchive?.id ?? null,
    projectArchiveVersion: remoteArchive?.version ?? null,
  };
  debugLog("sync.conflict.detected", {
    documentKey: shortId(currentDraft.key),
    driveFileId: shortId(currentDraft.fileId),
    localVersion: currentDraft.version,
    remoteVersion,
    localHasEdits: isLocallyDirty(),
  });
  const hasProjectConflict = remoteProjectFiles && !projectFilesEqual(remoteProjectFiles, currentDraft.baselineProjectFiles);
  document.querySelector("#alert-copy")!.textContent = `${message}${hasProjectConflict ? " Project files changed on Drive too; choose which project's files to keep." : ""} Your local edits are saved on this device.`;
  syncAlert.classList.remove("hidden");
  setSyncStatus("Drive changed elsewhere · choose a version", "error");
}

function renderConflictReview(mergedContent = currentDraft.content) {
  if (!pendingConflict) return;
  renderLineDiff(localConflictDiff, currentDraft.baselineContent, currentDraft.content);
  renderLineDiff(driveConflictDiff, currentDraft.baselineContent, pendingConflict.content);
  const projectNote = document.querySelector<HTMLElement>("#conflict-project-note")!;
  const projectConflict = pendingConflict.projectFiles && !projectFilesEqual(pendingConflict.projectFiles, currentDraft.baselineProjectFiles);
  projectNote.classList.toggle("hidden", !projectConflict);
  projectNote.textContent = projectConflict
    ? "Project files also changed. Use Drive replaces this device's assets; Keep my edits or Save merged version keeps this device's assets."
    : "";
  conflictMergeSource.value = mergedContent;
}

function openConflictReview() {
  if (!pendingConflict) return;
  renderConflictReview();
  conflictDialog.showModal();
  conflictMergeSource.focus();
}

async function applyMergedConflict() {
  if (!pendingConflict || !currentDraft.fileId || isBusy) return;
  const conflict = pendingConflict;
  const mergedContent = conflictMergeSource.value;
  debugLog("sync.conflict.review.apply", {
    documentKey: shortId(currentDraft.key),
    driveFileId: shortId(currentDraft.fileId),
    online: Boolean(accessToken && navigator.onLine),
  });
  isResolvingConflict = true;
  updateDocumentInteractivity();
  setBusy(true);
  try {
    let latestContent = conflict.content;
    let latestVersion = conflict.version;
    let latestName = currentDraft.baselineFileName ?? currentDocumentFileName();
    let latestArchive: DriveFile | null = null;
    let latestProjectFiles = conflict.projectFiles ?? currentDraft.baselineProjectFiles ?? {};
    if (accessToken && navigator.onLine) {
      const latest = await driveClient.getFile(currentDraft.fileId);
      latestContent = latest.version === conflict.version
        ? conflict.content
        : await driveClient.readContent(latest.id);
      if (latestContent !== conflict.content) {
        debugLog("sync.conflict.review.stale", {
          documentKey: shortId(currentDraft.key),
          driveFileId: shortId(latest.id),
          previousRemoteVersion: conflict.version,
          latestRemoteVersion: latest.version,
        });
        const refreshed = await loadRemoteProjectArchive(currentDraft);
        showConflict(latestContent, latest.version ?? "", "Google Drive changed again while you were reviewing the conflict.", refreshed.archive, refreshed.files);
        renderConflictReview(mergedContent);
        showToast("Drive changed again. Review the refreshed comparison before saving.");
        return;
      }
      latestVersion = latest.version ?? conflict.version;
      latestName = latest.name ?? latestName;
      const refreshed = await loadRemoteProjectArchive({
        ...currentDraft,
        projectArchiveId: conflict.projectArchiveId ?? null,
        projectArchiveVersion: conflict.projectArchiveVersion ?? null,
      }, true);
      if ((refreshed.archive?.version ?? null) !== (conflict.projectArchiveVersion ?? null)) {
        showConflict(latestContent, latestVersion, "Project files changed again while you were reviewing the conflict.", refreshed.archive, refreshed.files);
        renderConflictReview(mergedContent);
        showToast("Drive project files changed again. Review the refreshed comparison before saving.");
        return;
      }
      latestArchive = refreshed.archive;
      latestProjectFiles = refreshed.files;
    }

    currentDraft.content = mergedContent;
    currentDraft.baselineContent = latestContent;
    currentDraft.version = latestVersion;
    currentDraft.baselineFileName = latestName;
    currentDraft.projectArchiveId = latestArchive?.id ?? conflict.projectArchiveId ?? null;
    currentDraft.projectArchiveVersion = latestArchive?.version ?? conflict.projectArchiveVersion ?? null;
    currentDraft.baselineProjectFiles = cloneProjectFiles(latestProjectFiles);
    updateDocument(mergedContent);
    await persistDraft();
    pendingConflict = null;
    syncAlert.classList.add("hidden");
    conflictDialog.close();
    updateActiveDocumentUI();
    setBusy(false);
    isResolvingConflict = false;
    updateDocumentInteractivity();
    if (!accessToken || !navigator.onLine) {
      debugLog("sync.conflict.review.saved-offline", { documentKey: shortId(currentDraft.key) });
      setSyncStatus("Merged version saved on this device · sync when online", "local");
      showToast("Merged version saved on this device. It will sync when you reconnect.");
      return;
    }
    const synced = await syncDocument();
    debugLog("sync.conflict.review.saved", { documentKey: shortId(currentDraft.key), synced });
    if (synced) showToast("Merged version synced with Google Drive.");
    else if (!pendingConflict) showToast("Merged version saved on this device.");
  } catch (error) {
    setSyncStatus(errorMessage(error), "error");
    showToast(errorMessage(error));
  } finally {
    setBusy(false);
    isResolvingConflict = false;
    updateDocumentInteractivity();
  }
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
  if (!accessToken || !currentDraft.fileId || isBusy || isLatexCompiling || isSwitchingDocument || isRenamingTitle || isFolderPickerOpen || pendingConflict) return;
  if (!navigator.onLine) {
    showToast("Reconnect to the internet to change the Drive folder.");
    return;
  }
  const targetDraft = currentDraft;
  const targetFileId = targetDraft.fileId;
  if (!targetFileId) return;
  if (!PICKER_CONFIGURED) {
    showToast("Add the Google Picker API key and project number to enable folder selection.");
    return;
  }

  isFolderPickerOpen = true;
  updateDriveCard();
  chooseFolderButton.disabled = true;
  try {
    await loadGooglePicker();
    const pickerApi = window.google?.picker;
    if (!pickerApi || !accessToken) throw new Error("Google Drive disconnected before the folder picker opened.");
    if (currentDraft !== targetDraft) {
      isFolderPickerOpen = false;
      updateDriveCard();
      showToast("The open document changed. Choose its Drive folder again.");
      return;
    }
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
          isFolderPickerOpen = false;
          setBusy(false);
          updateDriveCard();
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
            const file = await driveClient.getFile(targetFileId);
            const movedFile = await driveClient.assignToFolder(file, folder);
            if (targetDraft.projectArchiveId) {
              const projectArchive = await driveClient.getFile(targetDraft.projectArchiveId);
              const movedArchive = await driveClient.assignToFolder(projectArchive, folder);
              targetDraft.projectArchiveVersion = movedArchive.version ?? targetDraft.projectArchiveVersion;
            }
            workspaceFolder = folder;
            targetDraft.folderId = folder.id;
            targetDraft.folderName = folder.name;
            targetDraft.version = movedFile.version ?? targetDraft.version;
            await persistDraft(targetDraft);
            setSyncStatus("Synced with Drive", "synced");
            showToast(`Folder changed to ${folder.name}.`);
          } catch (error) {
            setSyncStatus(errorMessage(error), "error");
            showToast(errorMessage(error));
          } finally {
            isFolderPickerOpen = false;
            setBusy(false);
            updateDriveCard();
            updateSyncButton();
            if (currentDraft === targetDraft && hasPendingDriveChanges(targetDraft)) queueSync(targetDraft.key);
          }
        })();
      })
      .build();
    picker.setVisible(true);
  } catch (error) {
    isFolderPickerOpen = false;
    setBusy(isBusy);
    updateDriveCard();
    showToast(errorMessage(error));
  }
}

async function connectAndLoad() {
  if (isBusy || isRenamingTitle || isSwitchingDocument || isFolderPickerOpen) return;
  if (pendingConflict && accessToken) return;
  if (!navigator.onLine) {
    showToast("Reconnect to the internet before connecting Google Drive.");
    return;
  }
  setBusy(true);
  setSyncStatus("Connecting to Google Drive…", "syncing");
  try {
    if (!accessToken) accessToken = await requestAccessToken();
    isLoadingDriveDocument = true;
    updateDocumentInteractivity();
    await persistDraft();
    await initializeDriveFile();
    await refreshDriveDocuments();
    await syncPendingLocalDocuments();
    updateActiveDocumentUI();
    updateDriveCard();
    connectButton.classList.add("connected-button");
    connectButton.innerHTML = `<span class="button-icon"><svg viewBox="0 0 20 20"><path d="m4 10 4 4 8-8"/></svg></span><span id="connect-button-label">Drive connected</span>`;
    updateSyncButton();
    startRemoteChecks();
    showToast("Drive connected. This file will sync across your devices.");
  } catch (error) {
    setSyncStatus(errorMessage(error), "error");
    showToast(errorMessage(error));
  } finally {
    isLoadingDriveDocument = false;
    setBusy(false);
    updateDriveCard();
    updateSyncButton();
    if (accessToken && currentDraft.fileId && hasPendingDriveChanges() && !pendingConflict && navigator.onLine) {
      void syncDocument();
    }
  }
}

async function initializeDriveFile() {
  const stored = await readDraft();
  let file = stored?.fileId ? await driveClient.getFile(stored.fileId) : await driveClient.findDocument(activeDocument);
  debugLog("drive.document.resolve", {
    documentKey: shortId(activeDocument.key),
    storedFileId: shortId(stored?.fileId),
    resolvedFileId: shortId(file?.id),
    matchedStoredId: Boolean(file && stored?.fileId === file.id),
  });
  let folder: DriveFile;
  if (file) {
    const savedFolderId = file.appProperties?.[APP_FOLDER_ID_PROPERTY];
    if (savedFolderId) {
      folder = await driveClient.getFolder(savedFolderId);
      if (!file.parents?.includes(folder.id)) file = await driveClient.assignToFolder(file, folder);
    } else {
      folder = await driveClient.ensureWorkspaceFolder();
      file = await driveClient.assignToFolder(file, folder);
    }
  } else {
    folder = stored?.folderId ? await driveClient.getFolder(stored.folderId) : workspaceFolder ?? await driveClient.ensureWorkspaceFolder();
  }
  workspaceFolder = folder;
  currentDraft.folderId = folder.id;
  currentDraft.folderName = folder.name;
  if (stored) {
    stored.folderId = folder.id;
    stored.folderName = folder.name;
  }

  if (!file) {
    const contentBeingCreated = currentDraft.content;
    currentDraft.mainFilePath ??= currentDocumentFileName();
    const created = await driveClient.createDocument(activeDocument, currentDocumentFileName(), contentBeingCreated, folder, currentDraft.mainFilePath);
    debugLog("drive.document.created", {
      documentKey: shortId(activeDocument.key),
      driveFileId: shortId(created.id),
      format: activeDocument.format,
    });
    currentDraft.fileId = created.id;
    currentDraft.version = created.version ?? null;
    currentDraft.fileName = created.name ?? currentDocumentFileName();
    currentDraft.baselineFileName = currentDraft.fileName;
    currentDraft.baselineContent = contentBeingCreated;
    const projectFiles = currentDraft.projectFiles ?? {};
    currentDraft.projectFiles = projectFiles;
    if (Object.keys(projectFiles).length) {
      const archive = await writeProjectArchive(projectFiles, null);
      currentDraft.projectArchiveId = archive.id;
      currentDraft.projectArchiveVersion = archive.version ?? null;
    }
    currentDraft.baselineProjectFiles = cloneProjectFiles(projectFiles);
    await persistDraft();
    await updateDriveLink(created);
    setSyncStatus("Saved to Drive", "synced");
    return;
  }

  const localFileName = stored?.fileName ?? currentDocumentFileName();
  const localNameWasChanged = localFileName !== activeDocument.fileName;
  if (localNameWasChanged && file.name !== localFileName) {
    const previousVersion = file.version;
    file = await driveClient.renameFile(file.id, localFileName);
    currentDraft.version = file.version ?? currentDraft.version;
    currentDraft.fileName = localFileName;
    currentDraft.title = stored?.title ?? titleFromFileName(localFileName, activeDocument);
    if (stored && stored.version === previousVersion) stored.version = file.version ?? stored.version;
  } else if (!localNameWasChanged && file.name && file.name !== activeDocument.fileName) {
    currentDraft.fileName = file.name;
    currentDraft.title = titleFromFileName(file.name, activeDocument);
    if (stored) {
      stored.fileName = file.name;
      stored.title = currentDraft.title;
    }
  }
  currentDraft.fileName = file.name ?? currentDocumentFileName();
  currentDraft.baselineFileName = currentDraft.fileName;
  currentDraft.mainFilePath = file.appProperties?.[MAIN_FILE_PATH_PROPERTY_KEY] ?? stored?.mainFilePath ?? currentDraft.fileName;
  if (stored) {
    stored.fileName = currentDraft.fileName;
    stored.title = currentDraft.title;
    stored.baselineFileName = currentDraft.fileName;
  }
  updateRegisteredDefinition(currentDraft);

  const remoteContent = await driveClient.readContent(file.id);
  const remoteProject = activeDocument.format === "latex"
    ? await loadRemoteProjectArchive(stored ?? currentDraft)
    : { archive: null, files: {} };
  const hasSavedLocalEdits = Boolean(stored && hasPendingDriveChanges(stored, activeDocument));
  const belongsToThisFile = stored?.fileId === file.id;
  const remoteContentChanged = Boolean(stored && remoteContent !== stored.baselineContent);
  const remoteProjectFilesChanged = Boolean(stored && !projectFilesEqual(remoteProject.files, stored.baselineProjectFiles));
  const remoteChanged = remoteContentChanged || remoteProjectFilesChanged;

  if (hasSavedLocalEdits && (!belongsToThisFile || remoteChanged)) {
    currentDraft = stored!;
    currentDraft.fileId = file.id;
    currentDraft.version = file.version ?? null;
    updateDocument(currentDraft.content);
    await persistDraft();
    showConflict(remoteContent, file.version ?? "", belongsToThisFile
      ? "Drive has a newer version than the one you edited offline."
      : "This browser has local edits and Drive has a copy of this file.", remoteProject.archive, remoteProject.files);
  } else if (hasSavedLocalEdits && belongsToThisFile) {
    currentDraft = stored!;
    currentDraft.fileId = file.id;
    currentDraft.version = file.version ?? null;
    currentDraft.projectArchiveId = remoteProject.archive?.id ?? null;
    currentDraft.projectArchiveVersion = remoteProject.archive?.version ?? null;
    updateDocument(currentDraft.content);
    await persistDraft();
    await syncDocument();
  } else {
    await adoptRemote(file, remoteContent, remoteProject.archive, remoteProject.files);
    await updateDriveLink(file);
    setSyncStatus("Synced with Drive", "synced");
  }
  await updateDriveLink(file);
  updateDriveCard();
}

async function refreshDriveDocuments() {
  const files = await driveClient.listDocuments();
  let activeMetadataChanged = false;
  for (const file of files) {
    const propertyValue = file.appProperties?.[APP_PROPERTY_KEY];
    const format: DocumentFormat | null = propertyValue === LATEX_PROPERTY_VALUE
      ? "latex"
      : propertyValue === MARKDOWN_PROPERTY_VALUE ? "markdown" : null;
    if (!format) continue;

    const defaultKey = format === "latex" ? "research-paper" : "markdown-sync-test";
    const baseDefinition = DOCUMENTS[defaultKey];
    const draftsForFile = [...new Map([currentDraft, ...draftsByKey.values()].map((draft) => [draft.key, draft])).values()]
      .filter((draft) => draft.fileId === file.id);
    const knownDraft = draftsForFile[0];
    const key = file.appProperties?.[DOCUMENT_KEY_PROPERTY]
      ?? knownDraft?.key
      ?? (format === "markdown" || file.name === DOCUMENTS["research-paper"].fileName ? defaultKey : `drive-${file.id}`);
    debugLog("drive.document.discovered", {
      driveFileId: shortId(file.id),
      format,
      hasDocumentKey: Boolean(file.appProperties?.[DOCUMENT_KEY_PROPERTY]),
      documentKey: shortId(file.appProperties?.[DOCUMENT_KEY_PROPERTY]),
      resolvedKey: shortId(key),
      localKeysForFile: draftsForFile.map((draft) => shortId(draft.key) ?? ""),
    });
    let definition = documentRegistry.get(key);
    if (!definition) {
      const title = titleFromFileName(file.name, baseDefinition);
      definition = { ...createDocumentDefinition(title, format, key), fileName: file.name };
      documentRegistry.set(key, definition);
    }

    let draft = key === currentDraft.key ? currentDraft : draftsByKey.get(key) ?? await readDraft(key) ?? null;
    const folderId = file.appProperties?.[APP_FOLDER_ID_PROPERTY] ?? null;
    if (!draft) {
      draft = createDraft(definition);
      draft.fileId = file.id;
      draft.version = file.version ?? null;
      draft.fileName = file.name;
      draft.title = titleFromFileName(file.name, definition);
      draft.baselineFileName = file.name;
      draft.folderId = folderId;
      draft.propertyValue = propertyValue;
      await persistDraft(draft);
    } else {
      draft.format = format;
      draft.propertyValue = propertyValue;
      const definitionForChanges = documentRegistry.get(key) ?? definition;
      const localNameChanged = (draft.fileName ?? definitionForChanges.fileName)
        !== (draft.baselineFileName ?? definitionForChanges.fileName);
      if (!draft.fileId && !hasPendingDriveChanges(draft, definitionForChanges)) {
        draft.fileId = file.id;
        draft.version = file.version ?? null;
        draft.fileName = file.name;
        draft.title = titleFromFileName(file.name, definitionForChanges);
        draft.baselineFileName = file.name;
        draft.folderId = folderId;
        await persistDraft(draft);
      } else if (draft.fileId === file.id && !localNameChanged && file.name !== draft.fileName) {
        const previousName = draft.fileName;
        draft.fileName = file.name;
        draft.title = titleFromFileName(file.name, definitionForChanges);
        draft.baselineFileName = file.name;
        await persistDraft(draft);
        if (key === currentDraft.key && previousName !== draft.fileName) activeMetadataChanged = true;
      }
    }

    updateRegisteredDefinition(draft);
    if (!documentRegistry.has(key)) documentRegistry.set(key, definition);
  }
  if (activeMetadataChanged) updateActiveDocumentUI();
  else renderDocumentList();
}

async function syncPendingLocalDocuments() {
  const drafts = await draftStore.readAll();
  for (const draft of drafts) {
    if (draft.fileId) continue;
    const definition = documentRegistry.get(draft.key) ?? documentDefinitionFromDraft(draft);
    if (!documentRegistry.has(draft.key)) documentRegistry.set(draft.key, definition);
    const isNewDocument = !isBuiltinDocumentKey(draft.key);
    if (!isNewDocument && !hasPendingDriveChanges(draft, definition)) continue;

    const existingFile = await driveClient.findDocument(definition);
    if (existingFile) continue;

    const folder = draft.folderId
      ? await driveClient.getFolder(draft.folderId)
      : workspaceFolder ?? await driveClient.ensureWorkspaceFolder();
    draft.mainFilePath ??= definition.fileName;
    const file = await driveClient.createDocument(definition, draft.fileName ?? definition.fileName, draft.content, folder, draft.mainFilePath);
    debugLog("drive.pending-document.created", {
      documentKey: shortId(draft.key),
      driveFileId: shortId(file.id),
      format: definition.format,
    });
    draft.fileId = file.id;
    draft.version = file.version ?? null;
    draft.fileName = file.name ?? draft.fileName ?? definition.fileName;
    draft.title = titleFromFileName(draft.fileName, definition);
    draft.baselineFileName = draft.fileName;
    draft.baselineContent = draft.content;
    draft.projectFiles ??= {};
    if (definition.format === "latex" && Object.keys(draft.projectFiles).length) {
      const archive = await writeProjectArchiveForDocument(draft, definition, draft.projectFiles, null, folder);
      draft.projectArchiveId = archive.id;
      draft.projectArchiveVersion = archive.version ?? null;
    }
    draft.baselineProjectFiles = cloneProjectFiles(draft.projectFiles);
    draft.folderId = folder.id;
    draft.folderName = folder.name;
    await persistDraft(draft);
    updateRegisteredDefinition(draft);
  }
  renderDocumentList();
}

async function switchDocument(key: DocumentDefinition["key"]) {
  if (activeDocument.key === key) return;
  const nextDocument = documentRegistry.get(key);
  if (!nextDocument) return;
  if (isBusy || isLatexCompiling || isRenamingTitle || isSwitchingDocument || isFolderPickerOpen) {
    showToast(isLatexCompiling
      ? "Wait for the LaTeX compile to finish, then switch documents."
      : isRenamingTitle
        ? "Finish renaming this document before switching files."
        : "Wait for the current Drive operation to finish, then switch documents.");
    return;
  }
  if (pendingConflict) {
    showToast("Resolve the Google Drive conflict before switching documents.");
    return;
  }

  isSwitchingDocument = true;
  updateDocumentInteractivity();
  updateDriveCard();
  updateSyncButton();
  window.clearTimeout(saveTimer);
  saveTimer = undefined;
  const previousDraft = currentDraft;
  try {
    await persistDraft(previousDraft);
    if (accessToken && navigator.onLine && previousDraft.fileId && hasPendingDriveChanges(previousDraft)) {
      await syncDocument(true);
      if (pendingConflict) {
        showToast("Resolve the Google Drive conflict before switching documents.");
        return;
      }
    }

    const nextDraft = await readDraft(key) ?? draftsByKey.get(key) ?? createDraft(nextDocument);
    debugLog("document.switch", {
      fromKey: shortId(previousDraft.key),
      fromDriveFileId: shortId(previousDraft.fileId),
      toKey: shortId(key),
      toDriveFileId: shortId(nextDraft.fileId),
      sameDriveFile: Boolean(previousDraft.fileId && previousDraft.fileId === nextDraft.fileId),
    });
    activeDocument = nextDocument;
    currentDraft = nextDraft;
    draftsByKey.set(key, nextDraft);
    activeLatexFile = "source";
    activeProjectFilePath = null;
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
    if (currentPdfUrl) URL.revokeObjectURL(currentPdfUrl);
    currentPdfUrl = null;
    compiledLatexSource = null;
    compiledProjectFiles = {};
    compiledProjectFiles = {};
    lastCompileError = null;
    pdfPreview.removeAttribute("src");
    downloadPdfButton.classList.add("hidden");
    document.querySelector<HTMLButtonElement>("#open-drive-button")!.classList.add("hidden");
    document.querySelector<HTMLElement>("#compile-status")!.classList.toggle("hidden", activeDocument.format !== "latex");
    document.querySelector<HTMLElement>("#compile-status")!.textContent = activeDocument.format === "latex" ? "Ready to compile" : "";
    updateCounts();
    updateActiveDocumentUI();
    setSyncStatus("Saved on this device", "local");

    if (accessToken && navigator.onLine) {
      setBusy(true);
      setSyncStatus("Loading from Google Drive…", "syncing");
      isLoadingDriveDocument = true;
      updateDocumentInteractivity();
      try {
        await initializeDriveFile();
        updateActiveDocumentUI();
      } catch (error) {
        setSyncStatus(errorMessage(error), "error");
        showToast(errorMessage(error));
      } finally {
        isLoadingDriveDocument = false;
        setBusy(false);
        updateSyncButton();
        updateDriveCard();
      }
    }
  } catch (error) {
    setSyncStatus(errorMessage(error), "error");
    showToast(errorMessage(error));
  } finally {
    isSwitchingDocument = false;
    updateDocumentInteractivity();
    updateDriveCard();
    updateSyncButton();
    if (accessToken && navigator.onLine && currentDraft.fileId && hasPendingDriveChanges() && !pendingConflict) {
      queueSync(currentDraft.key);
    }
  }
}

async function compileLatex() {
  if (activeDocument.format !== "latex" || isLatexCompiling) return;
  const compileId = ++latestCompileId;
  const documentKey = activeDocument.key;
  const source = currentDraft.content;
  const projectFiles = cloneProjectFiles(currentDraft.projectFiles);
  const mainFilePath = currentDraft.mainFilePath ?? currentDocumentFileName();
  lastCompileError = null;
  isLatexCompiling = true;
  updatePdfSplitView();
  updateDocumentInteractivity();
  const compileStatus = document.querySelector<HTMLElement>("#compile-status")!;
  compileButton.disabled = true;
  compileButton.querySelector("span")!.textContent = "Compiling…";
  compileStatus.classList.remove("hidden");
  compileStatus.textContent = navigator.onLine ? "Starting the LaTeX engine…" : "Compiling with cached TeX packages…";
  try {
    const { result, messages } = await latexWorkspace.compile(
      source,
      mainFilePath,
      projectFiles,
      (stage, detail) => {
        if (compileId === latestCompileId && activeDocument.key === documentKey) {
          compileStatus.textContent = `${stage}: ${detail}`;
        }
      },
    );
    if (compileId !== latestCompileId || activeDocument.key !== documentKey) return;
    if (currentDraft.content !== source || !projectFilesEqual(currentDraft.projectFiles, projectFiles)) {
      compileStatus.textContent = "Project changed during compile; compile again.";
      updatePdfSplitView();
      return;
    }
    if (!result.success) {
      const details = messages.filter((message) => /CTAN|TEXLIVE|bundle fetch|package/i.test(message)).slice(-24).join("\n");
      lastCompileError = result.error || "Compilation failed";
      if (currentPdfUrl) {
        compileStatus.textContent = "Compile failed · showing previous PDF";
        updatePdfSplitView();
        showToast(`Compilation failed: ${result.error}`);
        if (!isPdfSplitView) activateTab("preview");
      } else {
        preview.textContent = `${result.error}\n\n${result.log ?? ""}${details ? `\n\nPackage loading details:\n${details}` : ""}`;
        preview.classList.remove("hidden");
        pdfPreview.classList.add("hidden");
        compileStatus.textContent = "Compilation failed · see the log";
        activateTab("preview");
      }
      return;
    }
    if (currentPdfUrl) URL.revokeObjectURL(currentPdfUrl);
    currentPdfUrl = URL.createObjectURL(new Blob([result.pdf], { type: "application/pdf" }));
    compiledLatexSource = source;
    compiledProjectFiles = cloneProjectFiles(projectFiles);
    lastCompileError = null;
    pdfPreview.src = currentPdfUrl;
    downloadPdfButton.classList.remove("hidden");
    compileStatus.textContent = result.cached ? "PDF ready · cached result" : "PDF ready";
    updatePdfSplitView();
    if (!isPdfSplitView) activateTab("preview");
  } catch (error) {
    if (compileId !== latestCompileId || activeDocument.key !== documentKey) return;
    const message = errorMessage(error);
    lastCompileError = message;
    if (currentPdfUrl) {
      compileStatus.textContent = "Compile failed · showing previous PDF";
      updatePdfSplitView();
      showToast(message);
      if (!isPdfSplitView) activateTab("preview");
    } else {
      preview.textContent = `${message}\n\nThe first compile needs an internet connection to fetch the TeX engine and required packages. Try again online, then cached packages can be used offline.`;
      preview.classList.remove("hidden");
      pdfPreview.classList.add("hidden");
      compileStatus.textContent = "Could not start the LaTeX engine";
      activateTab("preview");
    }
  } finally {
    if (compileId === latestCompileId) {
      isLatexCompiling = false;
      updateDocumentInteractivity();
      compileButton.querySelector("span")!.textContent = "Compile PDF";
    }
  }
}

async function syncDocument(allowDuringSwitch = false): Promise<boolean> {
  if (!accessToken || !currentDraft.fileId || !navigator.onLine || isBusy || isRenamingTitle || isFolderPickerOpen || (isSwitchingDocument && !allowDuringSwitch)) return false;
  if (pendingConflict) return false;
  let editsArrivedDuringUpload = false;
  let didSync = false;
  setBusy(true);
  setSyncStatus("Checking Google Drive…", "syncing");
  debugLog("sync.start", {
    documentKey: shortId(currentDraft.key),
    driveFileId: shortId(currentDraft.fileId),
    localVersion: currentDraft.version,
    localHasEdits: isLocallyDirty(),
  });
  try {
    let latest = await driveClient.getFile(currentDraft.fileId);
    let remoteProject = activeDocument.format === "latex"
      ? await loadRemoteProjectArchive(currentDraft)
      : { archive: null, files: {} };
    const baselineFileName = currentDraft.baselineFileName ?? activeDocument.fileName;
    const localFileName = currentDocumentFileName();
    const localNameChanged = localFileName !== baselineFileName;
    let documentNameChanged = false;
    let documentContentChanged = false;
    let remoteContent: string | null = null;
    debugLog("sync.version-check", {
      documentKey: shortId(currentDraft.key),
      driveFileId: shortId(currentDraft.fileId),
      localVersion: currentDraft.version,
      remoteVersion: latest.version,
      localHasEdits: isLocallyDirty(),
    });

    if (currentDraft.version && latest.version && currentDraft.version !== latest.version) {
      remoteContent = await driveClient.readContent(currentDraft.fileId);
      const remoteContentChanged = remoteContent !== currentDraft.baselineContent;
      debugLog("sync.remote-compare", {
        documentKey: shortId(currentDraft.key),
        driveFileId: shortId(currentDraft.fileId),
        remoteContentChanged,
        localHasEdits: isLocallyDirty(),
      });
      if (isLocallyDirty() && remoteContentChanged) {
        showConflict(remoteContent, latest.version, "Drive changed on another device while this browser also has edits.", remoteProject.archive, remoteProject.files);
        return false;
      }
      if (isLocallyDirty()) {
        currentDraft.version = latest.version;
        currentDraft.baselineFileName = latest.name ?? baselineFileName;
        if (!localNameChanged && latest.name) {
          currentDraft.fileName = latest.name;
          currentDraft.title = titleFromFileName(latest.name, activeDocument);
          documentNameChanged = true;
        }
        updateDocument(currentDraft.content);
        await persistDraft();
      } else {
        const previousContent = currentDraft.content;
        const previousTitle = currentDocumentTitle();
        const previousFileName = currentDocumentFileName();
        await adoptRemote(latest, remoteContent, remoteProject.archive, remoteProject.files);
        documentContentChanged = currentDraft.content !== previousContent;
        documentNameChanged = currentDocumentTitle() !== previousTitle || currentDocumentFileName() !== previousFileName;
        if (localNameChanged) {
          currentDraft.title = titleFromFileName(localFileName, activeDocument);
          currentDraft.fileName = localFileName;
          documentNameChanged = true;
        }
      }
    }

    if (latest.name !== currentDocumentFileName()) {
      latest = await driveClient.renameFile(currentDraft.fileId, currentDocumentFileName());
      currentDraft.version = latest.version ?? currentDraft.version;
      currentDraft.fileName = latest.name ?? currentDocumentFileName();
      currentDraft.baselineFileName = currentDraft.fileName;
      documentNameChanged = true;
      await persistDraft();
    } else {
      currentDraft.version = latest.version ?? currentDraft.version;
      currentDraft.baselineFileName = latest.name ?? currentDocumentFileName();
    }

    if (activeDocument.format === "latex") {
      const baselineProjectFiles = currentDraft.baselineProjectFiles ?? {};
      const localProjectFiles = currentDraft.projectFiles ?? {};
      const localProjectChanged = !projectFilesEqual(localProjectFiles, baselineProjectFiles);
      const remoteProjectChanged = !projectFilesEqual(remoteProject.files, baselineProjectFiles);
      if (localProjectChanged && remoteProjectChanged && !projectFilesEqual(localProjectFiles, remoteProject.files)) {
        const conflictContent = remoteContent ?? await driveClient.readContent(currentDraft.fileId);
        showConflict(conflictContent, latest.version ?? currentDraft.version ?? "", "Project files changed on both this device and Google Drive.", remoteProject.archive, remoteProject.files);
        return false;
      }
      if (remoteProjectChanged && !localProjectChanged) {
        currentDraft.projectFiles = cloneProjectFiles(remoteProject.files);
        currentDraft.baselineProjectFiles = cloneProjectFiles(remoteProject.files);
        currentDraft.projectArchiveId = remoteProject.archive?.id ?? null;
        currentDraft.projectArchiveVersion = remoteProject.archive?.version ?? null;
        updateActiveDocumentUI();
        documentContentChanged = true;
      } else if (localProjectChanged && !projectFilesEqual(localProjectFiles, remoteProject.files)) {
        const filesBeingSynced = cloneProjectFiles(localProjectFiles);
        const updatedArchive = await writeProjectArchive(filesBeingSynced, remoteProject.archive);
        currentDraft.projectArchiveId = updatedArchive.id;
        currentDraft.projectArchiveVersion = updatedArchive.version ?? null;
        currentDraft.baselineProjectFiles = cloneProjectFiles(filesBeingSynced);
        editsArrivedDuringUpload ||= !projectFilesEqual(currentDraft.projectFiles, filesBeingSynced);
        await persistDraft();
      } else {
        currentDraft.projectArchiveId = remoteProject.archive?.id ?? null;
        currentDraft.projectArchiveVersion = remoteProject.archive?.version ?? null;
        currentDraft.baselineProjectFiles = cloneProjectFiles(remoteProject.files);
      }
    }

    if (activeDocument.format === "latex") {
      const mainFilePath = currentDraft.mainFilePath ?? currentDocumentFileName();
      if (latest.appProperties?.[MAIN_FILE_PATH_PROPERTY_KEY] !== mainFilePath) {
        latest = await driveClient.updateMainFilePath(latest, mainFilePath);
        currentDraft.version = latest.version ?? currentDraft.version;
      }
    }

    if (currentDraft.content !== currentDraft.baselineContent) {
      const contentBeingSynced = currentDraft.content;
      const updated = await driveClient.updateDocument(currentDraft.fileId, contentBeingSynced, activeDocument.mimeType);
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
    if (documentNameChanged || documentContentChanged) updateActiveDocumentUI();
    didSync = true;
    debugLog("sync.complete", {
      documentKey: shortId(currentDraft.key),
      driveFileId: shortId(currentDraft.fileId),
      version: currentDraft.version,
      changed: documentContentChanged,
    });
  } catch (error) {
    debugLog("sync.failed", {
      documentKey: shortId(currentDraft.key),
      driveFileId: shortId(currentDraft.fileId),
      errorType: error instanceof Error ? error.name : "unknown",
    });
    setSyncStatus(errorMessage(error), "error");
  } finally {
    setBusy(false);
    updateSyncButton();
    if (editsArrivedDuringUpload && accessToken && currentDraft.fileId && !pendingConflict && navigator.onLine) {
      queueSync(currentDraft.key);
    }
  }
  return didSync;
}

function queueSync(key: DocumentKey = activeDocument.key) {
  if (!accessToken || !navigator.onLine || pendingConflict) return;
  if (key !== activeDocument.key || isSwitchingDocument) return;
  if (!currentDraft.fileId) return;
  setSyncStatus("Changes saved on this device · waiting to sync", "local");
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    if (activeDocument.key !== key) {
      return;
    }
    void syncDocument();
  }, 1000);
}

function startRemoteChecks() {
  window.clearInterval(remoteCheckTimer);
  window.clearInterval(remoteDocumentsCheckTimer);
  remoteCheckTimer = window.setInterval(() => {
    if (!document.hidden && navigator.onLine && accessToken && !isBusy && !isFolderPickerOpen) {
      if (currentDraft.fileId) void syncDocument();
      else void connectAndLoad();
    }
  }, 15000);
  remoteDocumentsCheckTimer = window.setInterval(() => {
    if (!document.hidden) void refreshDriveDocumentsWhenIdle();
  }, 60000);
}

async function refreshDriveDocumentsWhenIdle() {
  if (!accessToken || !navigator.onLine || isBusy || isFolderPickerOpen || pendingConflict) return;
  setBusy(true);
  try {
    await refreshDriveDocuments();
    await syncPendingLocalDocuments();
  } catch (error) {
    setSyncStatus(errorMessage(error), "error");
  } finally {
    setBusy(false);
  }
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
  if (!pendingConflict || !currentDraft.fileId || isBusy) return;
  isResolvingConflict = true;
  updateDocumentInteractivity();
  setBusy(true);
  try {
    const conflict = pendingConflict;
    const file = await driveClient.getFile(currentDraft.fileId);
    const content = file.version === conflict.version ? conflict.content : await driveClient.readContent(file.id);
    const project = await loadRemoteProjectArchive({
      ...currentDraft,
      projectArchiveId: conflict.projectArchiveId ?? null,
      projectArchiveVersion: conflict.projectArchiveVersion ?? null,
    }, true);
    await adoptRemote(file, content, project.archive, project.files);
    updateActiveDocumentUI();
    await updateDriveLink(file);
    setSyncStatus("Using the Drive version", "synced");
    showToast("Updated this device with the Drive version.");
  } catch (error) {
    setSyncStatus(errorMessage(error), "error");
    showToast(errorMessage(error));
  } finally {
    setBusy(false);
    isResolvingConflict = false;
    updateDocumentInteractivity();
  }
}

async function keepLocalVersion() {
  if (!pendingConflict || !currentDraft.fileId || isBusy) return;
  setBusy(true);
  try {
    const conflict = pendingConflict;
    currentDraft.version = pendingConflict.version;
    if (conflict.projectFiles) {
      currentDraft.projectArchiveId = conflict.projectArchiveId ?? null;
      currentDraft.projectArchiveVersion = conflict.projectArchiveVersion ?? null;
      currentDraft.baselineProjectFiles = cloneProjectFiles(conflict.projectFiles);
    }
    currentDraft.baselineContent = pendingConflict.content;
    await persistDraft();
    pendingConflict = null;
    syncAlert.classList.add("hidden");
    updateDriveCard();
    updateSyncButton();
    setBusy(false);
    await syncDocument();
  } catch (error) {
    setSyncStatus(errorMessage(error), "error");
    showToast(errorMessage(error));
  } finally {
    if (isBusy) setBusy(false);
  }
}

function setOnlineState() {
  const online = navigator.onLine;
  document.querySelector("#network-label")!.textContent = online ? "Online" : "Offline";
  document.querySelector(".network-indicator")!.classList.toggle("offline", !online);
  document.querySelector("#network-status-small")!.textContent = online ? "Ready to sync" : "Offline · edits stay on this device";
  updateSyncButton();
  updateDriveCard();
  if (online && accessToken && !isBusy) void checkDriveOnResume();
  else if (!online) setSyncStatus("Offline · local changes are safe", "local");
}

async function checkDriveOnResume() {
  if (!accessToken || !navigator.onLine || isBusy) return;
  if (currentDraft.fileId) await syncDocument();
  else {
    await connectAndLoad();
    return;
  }
  await refreshDriveDocumentsWhenIdle();
}

editor.addEventListener("input", () => {
  if (activeDocument.format === "latex" && activeLatexFile === "project" && activeProjectFilePath) {
    const currentFile = currentDraft.projectFiles?.[activeProjectFilePath];
    if (!currentFile) return;
    currentDraft.projectFiles = {
      ...currentDraft.projectFiles,
      [activeProjectFilePath]: { ...currentFile, data: new TextEncoder().encode(editor.value) },
    };
    updateCounts();
    lastCompileError = null;
    document.querySelector<HTMLElement>("#compile-status")!.textContent = currentPdfUrl
      ? "Project file changed · last PDF is out of date"
      : "Project file changed · compile to preview";
    updatePdfSplitView();
    void saveDraftAndQueueSync(currentDraft);
    return;
  }
  if (activeDocument.format === "latex" && activeLatexFile === "bibliography") {
    const bibPath = externalBibliographyPath();
    if (bibPath) {
      const file = currentDraft.projectFiles?.[bibPath];
      if (file) {
        currentDraft.projectFiles = {
          ...currentDraft.projectFiles,
          [bibPath]: { ...file, data: new TextEncoder().encode(editor.value) },
        };
        updateCounts();
        lastCompileError = null;
        document.querySelector<HTMLElement>("#compile-status")!.textContent = currentPdfUrl
          ? "Bibliography changed · last PDF is out of date"
          : "Bibliography changed · compile to preview";
        updatePdfSplitView();
        void saveDraftAndQueueSync(currentDraft);
      }
      return;
    }
  }
  const content = activeDocument.format === "latex" && activeLatexFile === "bibliography"
    ? replaceEmbeddedBibliography(currentDraft.content, editor.value)
    : editor.value;
  updateDocument(content);
  if (activeDocument.format === "latex") {
    lastCompileError = null;
    document.querySelector<HTMLElement>("#compile-status")!.textContent = currentPdfUrl
      ? "Source changed · last PDF is out of date"
      : "Source changed · compile to preview";
    if (isPreview && !currentPdfUrl) {
      preview.textContent = "Source changed. Compile this document to refresh the PDF preview.";
      preview.classList.remove("hidden");
    }
    updatePdfSplitView();
  }
  void saveDraftAndQueueSync(currentDraft);
  if (isPreview && activeDocument.format === "markdown") void renderPreview();
});
editor.addEventListener("click", updateLatexOutlineSelection);
editor.addEventListener("keyup", updateLatexOutlineSelection);
editor.addEventListener("select", updateLatexOutlineSelection);
focusModeButton.addEventListener("click", () => setFocusMode(!isFocusMode));
outlineToggleButton.addEventListener("click", () => {
  isOutlineVisible = !isOutlineVisible;
  renderLatexOutline();
});
splitPreviewButton.addEventListener("click", togglePdfSplitView);
closePdfSideViewButton.addEventListener("click", () => {
  isPdfSplitView = false;
  updatePdfSplitView();
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !isFocusMode || document.querySelector("dialog[open]")) return;
  setFocusMode(false);
  focusModeButton.focus();
});
writeTab.addEventListener("click", () => activateTab("write"));
previewTab.addEventListener("click", () => activateTab("preview"));
latexSourceFileTab.addEventListener("click", () => selectLatexFile("source"));
latexBibFileTab.addEventListener("click", () => selectLatexFile("bibliography"));
additionalProjectFiles.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const removeButton = target.closest<HTMLButtonElement>("button[data-remove-project-path]");
  if (removeButton?.dataset.removeProjectPath) {
    void removeProjectFile(removeButton.dataset.removeProjectPath);
    return;
  }
  const fileButton = target.closest<HTMLButtonElement>("button[data-project-path]");
  if (fileButton?.dataset.projectPath) selectProjectFile(fileButton.dataset.projectPath);
});
document.querySelector<HTMLButtonElement>("#add-project-files-button")!.addEventListener("click", () => projectFilesInput.click());
document.querySelector<HTMLButtonElement>("#add-project-folder-button")!.addEventListener("click", () => projectFolderInput.click());
document.querySelector<HTMLButtonElement>("#import-project-archive-button")!.addEventListener("click", () => projectArchiveInput.click());
projectFilesInput.addEventListener("change", () => void uploadProjectFiles(projectFilesInput.files));
projectFolderInput.addEventListener("change", () => void uploadProjectFiles(projectFolderInput.files));
projectArchiveInput.addEventListener("change", () => {
  const file = projectArchiveInput.files?.[0];
  if (file) void importLocalProjectArchive(file);
});
importArxivButton.addEventListener("click", () => {
  importArxivStatus.classList.add("hidden");
  importArxivDialog.showModal();
  arxivUrlInput.focus();
});
document.querySelector<HTMLButtonElement>("#cancel-arxiv-import")!.addEventListener("click", () => importArxivDialog.close());
importArxivForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void importArxivPaper(arxivUrlInput.value);
});
documentTitle.addEventListener("dblclick", startDocumentRename);
documentTitle.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && event.target === documentTitle) {
    event.preventDefault();
    startDocumentRename();
  }
});
fileList.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const button = target.closest<HTMLButtonElement>("button[data-document-key]");
  if (button?.dataset.documentKey) void switchDocument(button.dataset.documentKey);
});
newDocumentButton.addEventListener("click", () => {
  if (newDocumentButton.disabled) return;
  newDocumentDialog.showModal();
  newDocumentName.focus();
  newDocumentName.select();
});
document.querySelector<HTMLButtonElement>("#cancel-new-document")!.addEventListener("click", () => newDocumentDialog.close());
newDocumentForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void createNewDocument(newDocumentName.value, newDocumentFormat.value as DocumentFormat).catch((error: unknown) => {
    setSyncStatus(errorMessage(error), "error");
    showToast(errorMessage(error));
  });
});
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
  activeProjectFilePath = null;
  currentDraft.mainFilePath = currentDocumentFileName();
  updateDocument(LATEX_TEMPLATES[templateId].content);
  void saveDraftAndQueueSync(currentDraft);
  if (currentPdfUrl) URL.revokeObjectURL(currentPdfUrl);
  currentPdfUrl = null;
  compiledLatexSource = null;
  compiledProjectFiles = {};
  lastCompileError = null;
  pdfPreview.removeAttribute("src");
  downloadPdfButton.classList.add("hidden");
  document.querySelector<HTMLElement>("#compile-status")!.textContent = "Template changed · compile to preview";
  updateActiveDocumentUI();
});
document.querySelector("#use-drive-button")!.addEventListener("click", () => void useDriveVersion());
document.querySelector("#keep-local-button")!.addEventListener("click", () => void keepLocalVersion());
document.querySelector<HTMLButtonElement>("#review-conflict-button")!.addEventListener("click", openConflictReview);
document.querySelector<HTMLButtonElement>("#close-conflict-dialog")!.addEventListener("click", () => conflictDialog.close());
document.querySelector<HTMLButtonElement>("#cancel-conflict-review")!.addEventListener("click", () => conflictDialog.close());
document.querySelector<HTMLButtonElement>("#apply-conflict-merge")!.addEventListener("click", () => void applyMergedConflict());
document.querySelector("#download-button")!.addEventListener("click", () => {
  const isBibFile = activeDocument.format === "latex" && activeLatexFile === "bibliography";
  const projectPath = activeDocument.format === "latex"
    ? activeLatexFile === "project" ? activeProjectFilePath : isBibFile ? externalBibliographyPath() : null
    : undefined;
  const projectFile = projectPath ? currentDraft.projectFiles?.[projectPath] : undefined;
  const content = projectFile ? projectFile.data : isBibFile ? editor.value : currentDraft.content;
  const fileName = projectPath?.split("/").at(-1) ?? (isBibFile ? "references.bib" : currentDocumentFileName());
  const blob = content instanceof Uint8Array
    ? new Blob([content], { type: projectFile?.mimeType ?? mimeTypeForPath(fileName) })
    : new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
});
downloadPdfButton.addEventListener("click", () => {
  if (!currentPdfUrl) return;
  const anchor = document.createElement("a");
  anchor.href = currentPdfUrl;
  anchor.download = currentDocumentFileName().replace(/\.tex$/i, ".pdf");
  anchor.click();
});
document.querySelector("#copy-markdown-button")!.addEventListener("click", async () => {
  const label = activeDocument.format === "latex"
    ? activeLatexFile === "project" ? activeProjectFilePath ?? "project file" : activeLatexFile === "bibliography" ? externalBibliographyPath() ?? "BibTeX bibliography" : "LaTeX source"
    : "Markdown source";
  try {
    await navigator.clipboard.writeText(editor.value);
    showToast(`${label} copied to clipboard.`);
  } catch (error) {
    showToast(error instanceof Error ? error.message : "Clipboard access was blocked. Select the text to copy it manually.");
  }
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
  if (accessToken && navigator.onLine) void checkDriveOnResume();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && accessToken && navigator.onLine) void checkDriveOnResume();
});

async function boot() {
  if (!CLIENT_ID) {
    setupBanner.classList.remove("hidden");
    connectButton.disabled = true;
    connectButton.title = "Add VITE_GOOGLE_CLIENT_ID to .env.local to connect Drive";
  }
  try {
    const savedDrafts = await draftStore.readAll();
    savedDrafts.sort((left, right) => (left.createdAt ?? left.updatedAt) - (right.createdAt ?? right.updatedAt));
    const localDraftGroups = new Map<string, StoredDraft[]>();
    for (const draft of savedDrafts) {
      if (!draft.fileId) continue;
      const group = localDraftGroups.get(draft.fileId) ?? [];
      group.push(draft);
      localDraftGroups.set(draft.fileId, group);
    }
    debugLog("boot.local-documents", {
      count: savedDrafts.length,
      documents: savedDrafts.map((draft) => `${shortId(draft.key)}:${draft.format ?? "?"}:${shortId(draft.fileId) ?? "local"}`),
      sharedFileIds: [...localDraftGroups]
        .filter(([, drafts]) => drafts.length > 1)
        .map(([fileId, drafts]) => `${shortId(fileId)}=[${drafts.map((draft) => shortId(draft.key) ?? "").join(",")}]`),
    });
    for (const draft of savedDrafts) {
      draftsByKey.set(draft.key, draft);
      if (!documentRegistry.has(draft.key)) {
        documentRegistry.set(draft.key, documentDefinitionFromDraft(draft));
      }
    }
    currentDraft = draftsByKey.get(activeDocument.key) ?? createDraft(activeDocument);
    draftsByKey.set(currentDraft.key, currentDraft);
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
