import DOMPurify from "dompurify";
import { marked } from "marked";
import "./styles.css";

const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() ?? "";
const PICKER_API_KEY = import.meta.env.VITE_GOOGLE_API_KEY?.trim() ?? "";
const GOOGLE_PROJECT_NUMBER = import.meta.env.VITE_GOOGLE_PROJECT_NUMBER?.trim() ?? "";
const PICKER_CONFIGURED = Boolean(PICKER_API_KEY && GOOGLE_PROJECT_NUMBER);
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const APP_FOLDER_NAME = "Paper Anywhere";
const APP_FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";
const APP_FOLDER_PROPERTY_VALUE = "workspace-folder-v1";
const APP_FILE_NAME = "Paper Anywhere - Markdown Sync Test.md";
const APP_PROPERTY_KEY = "paperAnywhereWorkspace";
const APP_PROPERTY_VALUE = "markdown-sync-pilot-v1";
const APP_FOLDER_ID_PROPERTY = "paperAnywhereFolderId";
const DEFAULT_CONTENT = `# Research notes

This is the first Paper Anywhere sync test. Edit this Markdown file on one device, then open the same workspace on another device to check Drive sync.

## Ideas

- Add an introduction here
- Collect references and questions

## References

Add links or notes here. LaTeX and a BibTeX file will come next.
`;

type StoredDraft = {
  key: "markdown-sync-test";
  content: string;
  baselineContent: string;
  fileId: string | null;
  version: string | null;
  folderId?: string | null;
  folderName?: string | null;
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
      <div class="topbar-center"><span class="breadcrumb-muted">Workspace</span><span class="crumb-slash">/</span><span>Markdown sync test</span></div>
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
        <button class="file-nav active" type="button"><span class="file-type-icon markdown-icon">M↓</span><span>Markdown sync test</span><span class="file-nav-dot"></span></button>
        <button class="new-file-button" type="button" disabled title="More document types are coming after the Drive sync pilot"><span>＋</span> New document <span class="soon-label">SOON</span></button>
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
            <div class="eyebrow">FIRST STEP · DRIVE SYNC</div>
            <h1>Markdown sync test</h1>
            <div class="document-meta"><span class="markdown-label"><span class="markdown-glyph">M↓</span> Markdown</span><span class="meta-separator">·</span><span id="save-label">Local draft</span></div>
          </div>
          <div class="document-actions">
            <button class="button button-outline" id="sync-button" type="button" disabled><svg viewBox="0 0 20 20"><path d="M16 8a6 6 0 0 0-10.9-2L3 8m0-4v4h4M4 12a6 6 0 0 0 10.9 2L17 12m0 4v-4h-4"/></svg><span id="sync-button-label">Sync now</span></button>
            <button class="button button-accent" id="download-button" type="button"><svg viewBox="0 0 20 20"><path d="M10 3v9m0 0 3-3m-3 3L7 9M4 14v2h12v-2"/></svg><span>Download .md</span></button>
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

        <section class="editor-card" aria-label="Markdown editor">
          <div class="editor-topline">
            <div class="editor-tabs" role="tablist" aria-label="Document view">
              <button class="editor-tab selected" id="write-tab" type="button" role="tab" aria-selected="true"><svg viewBox="0 0 18 18"><path d="m12.5 3.5 2 2m-9 9 2.5-.5 7-7a1.4 1.4 0 0 0-2-2l-7 7zM4 15h10"/></svg>Write</button>
              <button class="editor-tab" id="preview-tab" type="button" role="tab" aria-selected="false"><svg viewBox="0 0 18 18"><path d="M2 9s2.5-4 7-4 7 4 7 4-2.5 4-7 4-7-4-7-4Z"/><circle cx="9" cy="9" r="1.8"/></svg>Preview</button>
            </div>
            <div class="editor-tools"><span class="keyboard-hint">MARKDOWN</span><button id="copy-markdown-button" class="icon-button" type="button" aria-label="Copy Markdown" title="Copy document"><svg viewBox="0 0 20 20"><rect x="7" y="6" width="9" height="11" rx="1.5"/><path d="M12 4V3H4v10h1"/></svg></button></div>
          </div>
          <div class="editor-body">
            <textarea id="editor" spellcheck="true" aria-label="Markdown source" autocapitalize="sentences"></textarea>
            <article class="markdown-preview hidden" id="preview" aria-label="Markdown preview"></article>
          </div>
          <div class="editor-footer"><div class="editor-footer-left"><span class="sync-indicator"><i id="sync-dot" class="sync-dot local"></i><span id="sync-status">Saved on this device</span></span><span class="footer-separator">·</span><span id="network-status-small">Ready to write offline</span></div><div class="editor-footer-right"><span id="word-count">0 words</span><span class="footer-separator">·</span><span id="char-count">0 characters</span></div></div>
        </section>

        <div class="below-editor"><span class="tip-icon"><svg viewBox="0 0 20 20"><path d="M10 2.5a5.3 5.3 0 0 0-3.2 9.5c.7.5 1.2 1.4 1.2 2.3h4c0-.9.5-1.8 1.2-2.3A5.3 5.3 0 0 0 10 2.5Z"/><path d="M8.2 17h3.6M8.5 14.3h3"/></svg></span><p><strong>Start with one Markdown file.</strong> Once Drive sync is solid, this workspace will grow into a full LaTeX paper editor.</p><button class="learn-link" id="offline-help-button" type="button">How offline sync works <span>↗</span></button></div>
      </main>
    </div>
    <div class="toast hidden" id="toast" role="status" aria-live="polite"></div>
  </div>
`;

const editor = document.querySelector<HTMLTextAreaElement>("#editor")!;
const preview = document.querySelector<HTMLElement>("#preview")!;
const writeTab = document.querySelector<HTMLButtonElement>("#write-tab")!;
const previewTab = document.querySelector<HTMLButtonElement>("#preview-tab")!;
const connectButton = document.querySelector<HTMLButtonElement>("#connect-button")!;
const syncButton = document.querySelector<HTMLButtonElement>("#sync-button")!;
const saveLabel = document.querySelector<HTMLElement>("#save-label")!;
const syncStatus = document.querySelector<HTMLElement>("#sync-status")!;
const syncDot = document.querySelector<HTMLElement>("#sync-dot")!;
const setupBanner = document.querySelector<HTMLElement>("#setup-banner")!;
const syncAlert = document.querySelector<HTMLElement>("#sync-alert")!;
const toast = document.querySelector<HTMLElement>("#toast")!;

let accessToken: string | null = null;
let currentDraft: StoredDraft = {
  key: "markdown-sync-test",
  content: DEFAULT_CONTENT,
  baselineContent: DEFAULT_CONTENT,
  fileId: null,
  version: null,
  folderId: null,
  folderName: null,
  updatedAt: Date.now(),
};
let pendingConflict: PendingConflict | null = null;
let saveTimer: number | undefined;
let remoteCheckTimer: number | undefined;
let isBusy = false;
let isPreview = false;
let toastTimer: number | undefined;
let databasePromise: Promise<IDBDatabase> | null = null;
let pickerLibraryPromise: Promise<void> | null = null;

const chooseFolderButton = document.querySelector<HTMLButtonElement>("#choose-folder-button")!;
const folderPickerNote = document.querySelector<HTMLElement>("#folder-picker-note")!;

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
  syncButton.disabled = busy || !accessToken || !currentDraft.fileId || !navigator.onLine;
  chooseFolderButton.disabled = busy || !PICKER_CONFIGURED;
  const buttonLabel = document.querySelector<HTMLSpanElement>("#connect-button-label");
  if (buttonLabel) buttonLabel.textContent = busy ? "Connecting…" : accessToken ? "Drive connected" : "Connect Drive";
  document.querySelector("#sync-button-label")!.textContent = busy ? "Syncing…" : "Sync now";
}

function updateDriveCard() {
  const connected = Boolean(accessToken);
  document.querySelector("#drive-state-pill")!.textContent = connected ? "Connected" : "Not connected";
  document.querySelector("#drive-state-pill")!.className = `state-pill ${connected ? "connected" : "disconnected"}`;
  document.querySelector("#drive-card-copy")!.textContent = connected
    ? `This file syncs with your Google Drive. Folder: ${currentDraft.folderName ?? APP_FOLDER_NAME}.`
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
  preview.classList.toggle("hidden", !isPreview);
  if (isPreview) renderPreview();
}

async function renderPreview() {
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

async function readDraft(): Promise<StoredDraft | null> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction("drafts", "readonly").objectStore("drafts").get("markdown-sync-test");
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
  editor.value = content;
  updateCounts();
}

async function adoptRemote(file: DriveFile, content: string) {
  currentDraft.fileId = file.id;
  currentDraft.version = file.version ?? null;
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

async function findPreviousTestFile(): Promise<DriveFile | null> {
  const query = `name='${APP_FILE_NAME}' and mimeType='text/markdown' and appProperties has { key='${APP_PROPERTY_KEY}' and value='${APP_PROPERTY_VALUE}' } and trashed=false`;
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

function multipartBody(metadata: Record<string, unknown>, content: string) {
  const boundary = `paper_anywhere_${crypto.randomUUID().replaceAll("-", "")}`;
  const body = [
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    `--${boundary}\r\nContent-Type: text/markdown; charset=UTF-8\r\n\r\n${content}\r\n`,
    `--${boundary}--`,
  ].join("");
  return { boundary, body };
}

async function createTestFile(content: string, folder: DriveFile): Promise<DriveFile> {
  const { boundary, body } = multipartBody({
    name: APP_FILE_NAME,
    mimeType: "text/markdown",
    parents: [folder.id],
    description: "Markdown sync test file created by Paper Anywhere.",
    appProperties: {
      [APP_PROPERTY_KEY]: APP_PROPERTY_VALUE,
      [APP_FOLDER_ID_PROPERTY]: folder.id,
    },
  }, content);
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
            syncButton.disabled = !accessToken || !currentDraft.fileId || !navigator.onLine;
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
    headers: { "Content-Type": "text/markdown; charset=UTF-8" },
    body: content,
  });
  return getFile(fileId);
}

async function connectAndLoad() {
  if (isBusy) return;
  setBusy(true);
  setSyncStatus("Connecting to Google Drive…", "syncing");
  try {
    accessToken = await requestAccessToken();
    await initializeDriveFile();
    updateDriveCard();
    connectButton.classList.add("connected-button");
    connectButton.innerHTML = `<span class="button-icon"><svg viewBox="0 0 20 20"><path d="m4 10 4 4 8-8"/></svg></span><span id="connect-button-label">Drive connected</span>`;
    syncButton.disabled = !navigator.onLine;
    startRemoteChecks();
    showToast("Drive connected. This file will sync across your devices.");
  } catch (error) {
    accessToken = null;
    setSyncStatus(errorMessage(error), "error");
    showToast(errorMessage(error));
  } finally {
    setBusy(false);
    updateDriveCard();
    syncButton.disabled = !accessToken || !currentDraft.fileId || !navigator.onLine;
    if (accessToken && currentDraft.fileId && isLocallyDirty() && !pendingConflict && navigator.onLine) {
      void syncDocument();
    }
  }
}

async function initializeDriveFile() {
  const stored = await readDraft();
  let file = stored?.fileId ? await getFile(stored.fileId) : await findPreviousTestFile();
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
    folder = stored?.folderId ? await getFolder(stored.folderId) : await ensureWorkspaceFolder();
  }
  currentDraft.folderId = folder.id;
  currentDraft.folderName = folder.name;
  if (stored) {
    stored.folderId = folder.id;
    stored.folderName = folder.name;
  }

  if (!file) {
    const created = await createTestFile(currentDraft.content, folder);
    currentDraft.fileId = created.id;
    currentDraft.version = created.version ?? null;
    currentDraft.baselineContent = currentDraft.content;
    await persistDraft();
    await updateDriveLink(created);
    setSyncStatus("Saved to Drive", "synced");
    return;
  }

  const remoteContent = await readFileContent(file.id);
  const hasSavedLocalEdits = Boolean(stored && stored.content !== stored.baselineContent);
  const belongsToThisFile = stored?.fileId === file.id;

  if (hasSavedLocalEdits && (!belongsToThisFile || stored?.version !== file.version)) {
    currentDraft = stored!;
    currentDraft.fileId = file.id;
    currentDraft.version = file.version ?? null;
    updateDocument(currentDraft.content);
    await persistDraft();
    showConflict(remoteContent, file.version ?? "", belongsToThisFile
      ? "Drive has a newer version than the one you edited offline."
      : "This browser has a local draft and Drive has a file with the same workspace name.");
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

async function syncDocument() {
  if (!accessToken || !currentDraft.fileId || !navigator.onLine || isBusy) return;
  if (pendingConflict) return;
  let editsArrivedDuringUpload = false;
  setBusy(true);
  setSyncStatus("Checking Google Drive…", "syncing");
  try {
    const latest = await getFile(currentDraft.fileId);
    if (currentDraft.version && latest.version && currentDraft.version !== latest.version) {
      const remoteContent = await readFileContent(currentDraft.fileId);
      if (isLocallyDirty()) {
        showConflict(remoteContent, latest.version, "Drive changed on another device while this browser also has edits.");
        return;
      }
      await adoptRemote(latest, remoteContent);
      setSyncStatus("Updated from Drive", "synced");
      return;
    }

    if (isLocallyDirty()) {
      const contentBeingSynced = currentDraft.content;
      const updated = await updateTestFile(currentDraft.fileId, contentBeingSynced);
      currentDraft.version = updated.version ?? latest.version ?? null;
      currentDraft.baselineContent = contentBeingSynced;
      editsArrivedDuringUpload = currentDraft.content !== contentBeingSynced;
      await persistDraft();
      setSyncStatus("Synced with Drive", "synced");
    } else {
      currentDraft.version = latest.version ?? currentDraft.version;
      await persistDraft();
      setSyncStatus("Synced with Drive", "synced");
    }
  } catch (error) {
    setSyncStatus(errorMessage(error), "error");
  } finally {
    setBusy(false);
    syncButton.disabled = !accessToken || !currentDraft.fileId || !navigator.onLine;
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
    if (!document.hidden && navigator.onLine && accessToken && !isBusy) void syncDocument();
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
  syncButton.disabled = !online || !accessToken || !currentDraft.fileId || isBusy;
  updateDriveCard();
  if (online && accessToken) void syncDocument();
  else if (!online) setSyncStatus("Offline · local changes are safe", "local");
}

editor.addEventListener("input", () => {
  updateDocument(editor.value);
  updateCounts();
  void persistDraft().then(queueSync).catch((error) => setSyncStatus(errorMessage(error), "error"));
  if (isPreview) void renderPreview();
});
writeTab.addEventListener("click", () => activateTab("write"));
previewTab.addEventListener("click", () => activateTab("preview"));
connectButton.addEventListener("click", () => void connectAndLoad());
chooseFolderButton.addEventListener("click", () => void chooseDriveFolder());
syncButton.addEventListener("click", () => void (accessToken ? syncDocument() : connectAndLoad()));
document.querySelector("#use-drive-button")!.addEventListener("click", () => void useDriveVersion());
document.querySelector("#keep-local-button")!.addEventListener("click", () => void keepLocalVersion());
document.querySelector("#download-button")!.addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([editor.value], { type: "text/markdown;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "research-notes.md";
  anchor.click();
  URL.revokeObjectURL(url);
});
document.querySelector("#copy-markdown-button")!.addEventListener("click", async () => {
  await navigator.clipboard.writeText(editor.value);
  showToast("Markdown copied to clipboard.");
});
document.querySelector("#account-button")!.addEventListener("click", () => {
  if (accessToken) void syncDocument();
  else void connectAndLoad();
});
document.querySelector("#offline-help-button")!.addEventListener("click", () => {
  showToast("Each device needs one online sync first. Offline edits sync when that device reconnects.");
});
window.addEventListener("online", setOnlineState);
window.addEventListener("offline", setOnlineState);
window.addEventListener("focus", () => {
  if (accessToken && navigator.onLine) void syncDocument();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && accessToken && navigator.onLine) void syncDocument();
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
    updateDriveCard();
  } catch (error) {
    setSyncStatus(errorMessage(error), "error");
  }
  setOnlineState();
  if ("serviceWorker" in navigator && import.meta.env.PROD) {
    void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL });
  }
}

void boot();
