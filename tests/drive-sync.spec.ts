import { expect, test, type Page } from "@playwright/test";

type FakeDriveDocument = { id: string; name: string; mimeType: string; property: string; content: string; version: number; documentKey: string; projectArchive?: boolean; archiveData?: Uint8Array };
type FakeDrive = { content: string; version: number; format?: "markdown" | "latex"; exists?: boolean; folderExists?: boolean; fileInFolder?: boolean; folderId?: string; fileName?: string; mimeType?: string; additionalDocuments?: FakeDriveDocument[] };

async function installGoogleMocks(page: Page, drive: FakeDrive) {
  const uploadSessions = new Map<string, { metadata: { name: string; mimeType: string; parents: string[]; appProperties: Record<string, string> }; fileId?: string }>();
  let uploadSessionId = 0;
  await page.addInitScript(() => {
    Object.defineProperty(window, "google", {
      configurable: true,
      value: {
        accounts: {
          oauth2: {
            initTokenClient: (options: { callback: (token: { access_token: string; expires_in: number }) => void }) => ({
              requestAccessToken: () => options.callback({ access_token: "playwright-access-token", expires_in: 3600 }),
            }),
          },
        },
        picker: {
          Action: { PICKED: "picked", CANCEL: "cancel" },
          ViewId: { FOLDERS: "folders" },
          DocsView: class {
            setIncludeFolders() { return this; }
            setSelectFolderEnabled() { return this; }
          },
          PickerBuilder: class {
            callback?: (response: { action: string; docs?: { id: string; name: string; mimeType: string }[] }) => void;
            addView() { return this; }
            setOAuthToken() { return this; }
            setDeveloperKey() { return this; }
            setAppId() { return this; }
            setCallback(callback: (response: { action: string; docs?: { id: string; name: string; mimeType: string }[] }) => void) { this.callback = callback; return this; }
            build() {
              return {
                setVisible: (visible: boolean) => {
                  if (visible) this.callback?.({
                    action: "picked",
                    docs: [{ id: "selected-folder", name: "Papers", mimeType: "application/vnd.google-apps.folder" }],
                  });
                },
              };
            }
          },
        },
      },
    });
    Object.defineProperty(window, "gapi", {
      configurable: true,
      value: { load: (_api: string, options: { callback: () => void }) => options.callback() },
    });
  });
  await page.route("https://accounts.google.com/gsi/client", (route) => route.fulfill({ status: 200, contentType: "application/javascript", body: "" }));
  await page.route(/^https:\/\/www\.googleapis\.com\/(?:upload\/)?drive\/v3\//, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace(/^\/(?:upload\/)?drive\/v3/, "");
    const cors = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "authorization,content-type",
      "access-control-allow-methods": "GET,POST,PATCH,OPTIONS",
    };
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    const selectedFolderId = drive.folderId ?? "paper-anywhere-folder";
    const document = drive.format === "latex"
      ? { id: "research-paper-file", name: "Research Paper.tex", mimeType: "text/plain", property: "latex-paper-v1", mediaType: "text/plain" }
      : { id: "markdown-test-file", name: "Paper Anywhere - Markdown Sync Test.md", mimeType: "text/markdown", property: "markdown-sync-pilot-v1", mediaType: "text/markdown" };
    const file = {
      id: document.id,
      name: drive.fileName ?? document.name,
      mimeType: document.mimeType,
      version: String(drive.version),
      modifiedTime: "2026-12-30T00:00:00Z",
      webViewLink: `https://drive.google.test/file/d/${document.id}`,
      parents: drive.fileInFolder === false ? ["root"] : [selectedFolderId],
      appProperties: {
        paperAnywhereWorkspace: document.property,
        ...(drive.fileInFolder === false ? {} : { paperAnywhereFolderId: selectedFolderId }),
      },
    };
    const additionalFiles = (drive.additionalDocuments ?? []).map((extra) => ({
      id: extra.id,
      name: extra.name,
      mimeType: extra.mimeType,
      version: String(extra.version),
      modifiedTime: "2026-12-30T00:00:00Z",
      webViewLink: `https://drive.google.test/file/d/${extra.id}`,
      parents: [selectedFolderId],
      appProperties: {
        paperAnywhereWorkspace: extra.property,
        paperAnywhereDocumentKey: extra.documentKey,
        paperAnywhereFolderId: selectedFolderId,
        ...(extra.projectArchive ? { paperAnywhereProjectArchive: "latex-project-v1" } : {}),
      },
    }));
    const extraFile = (id: string) => additionalFiles.find((candidate) => candidate.id === id);
    const folder = {
      id: "paper-anywhere-folder",
      name: "Paper Anywhere",
      mimeType: "application/vnd.google-apps.folder",
      version: "1",
      webViewLink: "https://drive.google.test/drive/folders/paper-anywhere-folder",
    };
    const chosenFolder = {
      id: "selected-folder",
      name: "Papers",
      mimeType: "application/vnd.google-apps.folder",
      version: "1",
      webViewLink: "https://drive.google.test/drive/folders/selected-folder",
    };
    if ((path === "/files/selected-folder" || path === "/files/paper-anywhere-folder") && request.method() === "GET") {
      const selected = path.endsWith("selected-folder");
      await route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(selected ? chosenFolder : folder) });
      return;
    }
    if (path === "/files" && request.method() === "GET") {
      const query = url.searchParams.get("q") ?? "";
      const isFolderQuery = query.includes("application/vnd.google-apps.folder");
      const isParentQuery = query.includes("in parents");
      const isProjectArchiveQuery = query.includes("paperAnywhereProjectArchive");
      const keyQuery = query.match(/key='paperAnywhereDocumentKey' and value='([^']+)'/);
      const propertyQuery = query.match(/key='paperAnywhereWorkspace' and value='([^']+)'/);
      const files = isFolderQuery
        ? drive.folderExists === false ? [] : [folder]
        : isProjectArchiveQuery
          ? additionalFiles.filter((candidate) => candidate.appProperties.paperAnywhereProjectArchive === "latex-project-v1")
        : keyQuery
          ? additionalFiles.filter((candidate) => candidate.appProperties.paperAnywhereDocumentKey === keyQuery[1] && !candidate.appProperties.paperAnywhereProjectArchive)
          : propertyQuery
            ? [
                ...(drive.exists === false || document.property !== propertyQuery[1] ? [] : [file]),
                ...additionalFiles.filter((candidate) => candidate.appProperties.paperAnywhereWorkspace === propertyQuery[1]),
              ]
        : isParentQuery
          ? drive.exists === false || drive.fileInFolder === false ? [] : [file]
          : drive.exists === false ? [] : [file];
      await route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify({ files }) });
      return;
    }
    if (path === "/files" && request.method() === "POST") {
      if (url.searchParams.get("uploadType") === "resumable") {
        const metadata = JSON.parse(request.postData() ?? "{}") as { name: string; mimeType: string; parents: string[]; appProperties: Record<string, string> };
        const id = `upload-session-${++uploadSessionId}`;
        uploadSessions.set(id, { metadata });
        await route.fulfill({ status: 200, headers: { ...cors, location: `https://www.googleapis.com/upload/drive/v3/files/${id}`, "access-control-expose-headers": "Location" } });
        return;
      }
      if (request.headers()["content-type"]?.startsWith("application/json")) {
        drive.folderExists = true;
        await route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(folder) });
        return;
      }
      const body = request.postData() ?? "";
      const boundary = request.headers()["content-type"]?.match(/boundary=([^;]+)/)?.[1] ?? "";
      const metadataStart = body.indexOf("\r\n\r\n") + 4;
      const metadataEnd = body.indexOf(`\r\n--${boundary}`, metadataStart);
      const metadata = JSON.parse(body.slice(metadataStart, metadataEnd)) as {
        name: string;
        mimeType: string;
        parents: string[];
        appProperties: Record<string, string>;
      };
      const mediaMarker = `Content-Type: ${metadata.mimeType}; charset=UTF-8\r\n\r\n`;
      const contentStart = body.indexOf(mediaMarker) + mediaMarker.length;
      const contentEnd = body.lastIndexOf(`\r\n--${boundary}--`);
      const content = body.slice(contentStart, contentEnd);
      const documentKey = metadata.appProperties.paperAnywhereDocumentKey;
      if (documentKey !== "markdown-sync-test" && documentKey !== "research-paper") {
        const additionalDocument: FakeDriveDocument = {
          id: `created-${documentKey}`,
          name: metadata.name,
          mimeType: metadata.mimeType,
          property: metadata.appProperties.paperAnywhereWorkspace,
          documentKey,
          content,
          version: 1,
        };
        drive.additionalDocuments ??= [];
        drive.additionalDocuments.push(additionalDocument);
        await route.fulfill({
          status: 200,
          headers: cors,
          contentType: "application/json",
          body: JSON.stringify({
            id: additionalDocument.id,
            name: additionalDocument.name,
            mimeType: additionalDocument.mimeType,
            version: String(additionalDocument.version),
            parents: metadata.parents,
            appProperties: metadata.appProperties,
            webViewLink: `https://drive.google.test/file/d/${additionalDocument.id}`,
          }),
        });
        return;
      }
      drive.content = content;
      drive.version = Math.max(1, drive.version + 1);
      drive.exists = true;
      drive.fileInFolder = true;
      drive.folderId = "paper-anywhere-folder";
      drive.fileName = document.name;
      drive.mimeType = document.mimeType;
      await route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify({ ...file, version: String(drive.version) }) });
      return;
    }
    const resumableId = path.match(/^\/files\/(upload-session-\d+)$/)?.[1];
    if (resumableId && request.method() === "PUT") {
      const session = uploadSessions.get(resumableId);
      if (!session) {
        await route.fulfill({ status: 404, headers: cors });
        return;
      }
      const bytes = new Uint8Array(request.postDataBuffer() ?? Buffer.alloc(0));
      if (session.fileId) {
        const existing = drive.additionalDocuments?.find((candidate) => candidate.id === session.fileId);
        if (existing) {
          existing.archiveData = bytes;
          existing.version += 1;
        }
      } else {
        const documentKey = session.metadata.appProperties.paperAnywhereDocumentKey ?? "";
        const archive: FakeDriveDocument = {
          id: `created-archive-${documentKey}`,
          name: session.metadata.name,
          mimeType: session.metadata.mimeType,
          property: "",
          content: "",
          version: 1,
          documentKey,
          projectArchive: true,
          archiveData: bytes,
        };
        drive.additionalDocuments ??= [];
        drive.additionalDocuments.push(archive);
        session.fileId = archive.id;
      }
      const saved = drive.additionalDocuments?.find((candidate) => candidate.id === session.fileId)!;
      await route.fulfill({
        status: 200,
        headers: cors,
        contentType: "application/json",
        body: JSON.stringify({
          id: saved.id,
          name: saved.name,
          mimeType: saved.mimeType,
          version: String(saved.version),
          parents: session.metadata.parents,
          appProperties: session.metadata.appProperties,
          webViewLink: `https://drive.google.test/file/d/${saved.id}`,
        }),
      });
      return;
    }
    const extraId = path.match(/^\/files\/([^/]+)$/)?.[1];
    const additionalDocument = extraId ? drive.additionalDocuments?.find((candidate) => candidate.id === decodeURIComponent(extraId)) : undefined;
    if (additionalDocument) {
      const currentExtraFile = extraFile(additionalDocument.id)!;
      if (request.method() === "GET" && url.searchParams.get("alt") === "media") {
        const body = additionalDocument.projectArchive ? Buffer.from(additionalDocument.archiveData ?? new Uint8Array()) : additionalDocument.content;
        await route.fulfill({ status: 200, headers: cors, contentType: `${additionalDocument.mimeType}; charset=utf-8`, body });
        return;
      }
      if (request.method() === "GET") {
        await route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(currentExtraFile) });
        return;
      }
      if (request.method() === "PATCH" && url.searchParams.get("uploadType") === "resumable") {
        const id = `upload-session-${++uploadSessionId}`;
        uploadSessions.set(id, {
          metadata: {
            name: additionalDocument.name,
            mimeType: additionalDocument.mimeType,
            parents: currentExtraFile.parents ?? [selectedFolderId],
            appProperties: currentExtraFile.appProperties ?? {},
          },
          fileId: additionalDocument.id,
        });
        await route.fulfill({ status: 200, headers: { ...cors, location: `https://www.googleapis.com/upload/drive/v3/files/${id}`, "access-control-expose-headers": "Location" } });
        return;
      }
      if (request.method() === "PATCH" && request.headers()["content-type"]?.startsWith("application/json")) {
        const metadata = JSON.parse(request.postData() ?? "{}") as { name?: string; appProperties?: Record<string, string> };
        if (metadata.name) additionalDocument.name = metadata.name;
        if (metadata.appProperties) Object.assign(additionalDocument, { appProperties: metadata.appProperties });
        additionalDocument.version += 1;
        await route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(extraFile(additionalDocument.id)) });
        return;
      }
      if (request.method() === "PATCH") {
        additionalDocument.content = request.postData() ?? "";
        additionalDocument.version += 1;
        await route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(extraFile(additionalDocument.id)) });
        return;
      }
    }
    if (path === `/files/${document.id}` && request.method() === "PATCH" && request.headers()["content-type"]?.startsWith("application/json")) {
      const metadata = JSON.parse(request.postData() ?? "{}") as { appProperties?: Record<string, string> };
      if ("name" in metadata) {
        drive.fileName = (metadata as { name: string }).name;
        drive.version += 1;
        await route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify({ ...file, name: drive.fileName, version: String(drive.version) }) });
        return;
      }
      if (metadata.appProperties?.paperAnywhereMainFilePath) {
        drive.version += 1;
        const updatedFile = { ...file, version: String(drive.version), appProperties: { ...file.appProperties, ...metadata.appProperties } };
        await route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(updatedFile) });
        return;
      }
      drive.folderId = url.searchParams.get("addParents") ?? metadata.appProperties?.paperAnywhereFolderId ?? drive.folderId ?? "paper-anywhere-folder";
      drive.fileInFolder = true;
      drive.version += 1;
      const updatedFile = {
        ...file,
        version: String(drive.version),
        parents: [drive.folderId],
        appProperties: { ...file.appProperties, paperAnywhereFolderId: drive.folderId },
      };
      await route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(updatedFile) });
      return;
    }
    if (path === `/files/${document.id}` && url.searchParams.get("alt") === "media") {
      await route.fulfill({ status: 200, headers: cors, contentType: `${document.mediaType}; charset=utf-8`, body: drive.content });
      return;
    }
    if (path === `/files/${document.id}` && request.method() === "GET") {
      await route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(file) });
      return;
    }
    if (path === `/files/${document.id}` && request.method() === "PATCH") {
      drive.content = request.postData() ?? "";
      drive.version += 1;
      await route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify({ ...file, version: String(drive.version) }) });
      return;
    }
    await route.fulfill({ status: 404, headers: cors, contentType: "application/json", body: JSON.stringify({ error: { message: `Unhandled mock route: ${request.method()} ${path}` } }) });
  });
}

test("loads the Drive Markdown file and autosaves edits", async ({ page }) => {
  const drive: FakeDrive = { content: "# Shared notes\n\nStored in Drive.", version: 1 };
  await installGoogleMocks(page, drive);
  await page.goto("/");
  await page.getByRole("button", { name: "Connect Drive" }).click();

  const editor = page.getByRole("textbox", { name: "Markdown source" });
  await expect(editor).toHaveValue("# Shared notes\n\nStored in Drive.");
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();

  await editor.fill("# Shared notes\n\nChanged on this device.");
  await expect.poll(() => drive.content).toBe("# Shared notes\n\nChanged on this device.");
  await expect(page.locator("#save-label")).toHaveText("Synced with Drive");
});

test("creates the first Markdown file in Drive when the workspace is empty", async ({ page }) => {
  const drive: FakeDrive = { content: "", version: 0, exists: false, folderExists: false };
  await installGoogleMocks(page, drive);
  await page.goto("/");
  await page.getByRole("button", { name: "Connect Drive" }).click();

  await expect.poll(() => drive.exists).toBe(true);
  await expect.poll(() => drive.content).toContain("# Research notes");
  await expect(page.locator("#save-label")).toHaveText("Synced with Drive");
});

test("creates and syncs the LaTeX source as a separate Drive file", async ({ page }) => {
  const drive: FakeDrive = { content: "", version: 0, format: "latex", exists: false, folderExists: false };
  await installGoogleMocks(page, drive);
  await page.goto("/");
  await page.getByRole("button", { name: /Research paper/ }).click();
  await page.getByRole("button", { name: "Connect Drive" }).click();

  const editor = page.getByRole("textbox", { name: "LaTeX source" });
  await expect(editor).toHaveValue(/\\documentclass\[conference\]\{IEEEtran\}/);
  await expect.poll(() => drive.fileName).toBe("Research Paper.tex");
  expect(drive.mimeType).toBe("text/plain");
  await expect.poll(() => drive.content).toContain("\\bibliography{references}");

  await editor.fill(`${await editor.inputValue()}\n% Shared paper draft`);
  await expect.poll(() => drive.content).toContain("% Shared paper draft");
  await page.getByRole("tab", { name: "references.bib" }).click();
  const bibliography = page.getByRole("textbox", { name: "BibTeX source" });
  await bibliography.fill("@article{scholar2025,\n  author = {Scholar, Sam},\n  title = {A Copied Citation},\n  journal = {Example Journal},\n  year = {2025}\n}");
  await expect.poll(() => drive.content).toContain("scholar2025");

  await page.locator("#document-title").dblclick();
  const titleInput = page.getByRole("textbox", { name: "Document name" });
  await titleInput.fill("Field Experiments");
  await titleInput.press("Enter");
  await expect(page.locator("#document-title")).toHaveText("Field Experiments");
  await expect.poll(() => drive.fileName).toBe("Field Experiments.tex");
  await expect(page.locator("#latex-nav-title")).toHaveText("Field Experiments");
  await expect(page.locator("#save-label")).toHaveText("Synced with Drive");
});

test("does not list a renamed legacy LaTeX Drive file twice", async ({ page }) => {
  const drive: FakeDrive = {
    content: "\\documentclass{article}\n\\begin{document}\nLegacy paper\\end{document}",
    version: 3,
    format: "latex",
    fileName: "Research paper 1.tex",
  };
  await installGoogleMocks(page, drive);
  await page.goto("/");
  await page.getByRole("button", { name: /Research paper/ }).click();
  await page.getByRole("button", { name: "Connect Drive" }).click();

  await expect(page.getByRole("textbox", { name: "LaTeX source" })).toHaveValue(drive.content);
  await expect(page.locator("#latex-nav-title")).toHaveText("Research paper 1");
  await expect(page.locator(".file-nav")).toHaveCount(2);
});

test("keeps multiple LaTeX papers and their bibliographies separate across reloads", async ({ page }) => {
  await page.goto("/");

  const createLatexDocument = async (title: string) => {
    await page.getByRole("button", { name: "New document" }).click();
    await page.locator("#new-document-name").fill(title);
    await page.locator("#new-document-format").selectOption("latex");
    await page.getByRole("button", { name: "Create document" }).click();
    await expect(page.locator("#document-title")).toHaveText(title);
    await page.getByRole("tab", { name: "references.bib" }).click();
  };

  await createLatexDocument("Paper Alpha");
  const alphaBibliography = page.getByRole("textbox", { name: "BibTeX source" });
  await alphaBibliography.fill("@article{alpha2026,\n  title = {Alpha reference},\n  year = {2026}\n}");

  await createLatexDocument("Paper Beta");
  const betaBibliography = page.getByRole("textbox", { name: "BibTeX source" });
  await betaBibliography.fill("@article{beta2026,\n  title = {Beta reference},\n  year = {2026}\n}");

  const alphaNavigation = page.locator(".file-nav").filter({ hasText: "Paper Alpha" });
  const betaNavigation = page.locator(".file-nav").filter({ hasText: "Paper Beta" });
  await alphaNavigation.click();
  await page.getByRole("tab", { name: "references.bib" }).click();
  await expect(page.getByRole("textbox", { name: "BibTeX source" })).toHaveValue(/alpha2026/);
  await expect(page.getByRole("textbox", { name: "BibTeX source" })).not.toHaveValue(/beta2026/);

  await betaNavigation.click();
  await page.getByRole("tab", { name: "references.bib" }).click();
  await expect(page.getByRole("textbox", { name: "BibTeX source" })).toHaveValue(/beta2026/);
  await expect(page.getByRole("textbox", { name: "BibTeX source" })).not.toHaveValue(/alpha2026/);

  await page.reload();
  await expect(page.locator(".file-nav").filter({ hasText: "Paper Alpha" })).toBeVisible();
  await expect(page.locator(".file-nav").filter({ hasText: "Paper Beta" })).toBeVisible();
  await page.locator(".file-nav").filter({ hasText: "Paper Alpha" }).click();
  await page.getByRole("tab", { name: "references.bib" }).click();
  await expect(page.getByRole("textbox", { name: "BibTeX source" })).toHaveValue(/alpha2026/);
  await expect(page.getByRole("textbox", { name: "BibTeX source" })).not.toHaveValue(/beta2026/);
});

test("distinguishes same-title documents in the Files navigation", async ({ page }) => {
  await page.goto("/");
  const createDocument = async (format: "latex" | "markdown") => {
    await page.getByRole("button", { name: "New document" }).click();
    await page.locator("#new-document-name").fill("Duplicate Title");
    await page.locator("#new-document-format").selectOption(format);
    await page.getByRole("button", { name: "Create document" }).click();
  };

  await createDocument("latex");
  await createDocument("latex");
  await createDocument("markdown");
  await expect(page.getByRole("button", { name: "Duplicate Title · Markdown" })).toBeVisible();

  const duplicateLabels = await page.locator(".file-nav")
    .filter({ hasText: "Duplicate Title" })
    .evaluateAll((buttons) => buttons.map((button) => button.querySelector("span:nth-child(2)")?.textContent ?? ""));
  expect(duplicateLabels.sort()).toEqual([
    "Duplicate Title · LaTeX 1",
    "Duplicate Title · LaTeX 2",
    "Duplicate Title · Markdown",
  ]);
});

test("creates a separate Drive file for a new paper with its own bibliography", async ({ page }) => {
  const drive: FakeDrive = { content: "# Existing notes", version: 1 };
  await installGoogleMocks(page, drive);
  await page.goto("/");
  await page.getByRole("button", { name: "New document" }).click();
  await page.locator("#new-document-name").fill("My New Paper");
  await page.locator("#new-document-format").selectOption("latex");
  await page.getByRole("button", { name: "Create document" }).click();
  await expect(page.locator("#document-title")).toHaveText("My New Paper");
  await page.getByRole("tab", { name: "references.bib" }).click();
  const citation = "@article{paperdrive2026, title={This paper's reference}, year={2026}}";
  await page.getByRole("textbox", { name: "BibTeX source" }).fill(citation);
  await page.getByRole("button", { name: "Connect Drive" }).click();

  await expect.poll(() => drive.additionalDocuments?.length ?? 0).toBe(1);
  const createdPaper = drive.additionalDocuments?.[0];
  expect(createdPaper?.name).toBe("My New Paper.tex");
  expect(createdPaper?.documentKey).toBeTruthy();
  expect(createdPaper?.content).toContain("\\bibliography{references}");
  expect(createdPaper?.content).toContain("paperdrive2026");
});

test("syncs uploaded LaTeX project files to Drive and loads them on a second device", async ({ page, browser }) => {
  const drive: FakeDrive = { content: "# Shared notes", version: 1 };
  await installGoogleMocks(page, drive);
  await page.goto("/");
  await page.getByRole("button", { name: "New document" }).click();
  await page.locator("#new-document-name").fill("Assets Paper");
  await page.locator("#new-document-format").selectOption("latex");
  await page.getByRole("button", { name: "Create document" }).click();
  await page.locator("#project-files-input").setInputFiles({
    name: "plot.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from("<svg xmlns=\"http://www.w3.org/2000/svg\"><circle r=\"1\"/></svg>"),
  });
  await expect(page.getByText("plot.svg", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Connect Drive" }).click();

  await expect.poll(() => drive.additionalDocuments?.filter((candidate) => candidate.projectArchive).length ?? 0).toBe(1);
  const remoteArchive = drive.additionalDocuments!.find((candidate) => candidate.projectArchive)!;
  expect(remoteArchive.archiveData?.byteLength).toBeGreaterThan(20);

  const secondContext = await browser.newContext();
  const secondPage = await secondContext.newPage();
  await installGoogleMocks(secondPage, drive);
  await secondPage.goto("/");
  await secondPage.getByRole("button", { name: "Connect Drive" }).click();
  await secondPage.locator(".file-nav").filter({ hasText: "Assets Paper" }).click();
  await expect(secondPage.getByRole("button", { name: "Remove plot.svg" })).toBeVisible();
  await secondContext.close();
});

test("syncs locally created papers to Drive after reconnecting", async ({ page, context }) => {
  const drive: FakeDrive = { content: "", version: 0, exists: false, folderExists: false };
  await installGoogleMocks(page, drive);
  await page.goto("/");
  await context.setOffline(true);

  const createPaper = async (title: string, key: string) => {
    await page.getByRole("button", { name: "New document" }).click();
    await page.locator("#new-document-name").fill(title);
    await page.locator("#new-document-format").selectOption("latex");
    await page.getByRole("button", { name: "Create document" }).click();
    await page.getByRole("tab", { name: "references.bib" }).click();
    await page.getByRole("textbox", { name: "BibTeX source" }).fill(`@article{${key}, title={${title} reference}, year={2026}}`);
  };

  await createPaper("Offline Alpha", "offlinealpha2026");
  await createPaper("Offline Beta", "offlinebeta2026");
  await context.setOffline(false);
  await page.getByRole("button", { name: "Connect Drive" }).click();

  await expect.poll(() => drive.additionalDocuments?.length ?? 0).toBe(2);
  expect(drive.additionalDocuments?.map(({ name }) => name).sort()).toEqual(["Offline Alpha.tex", "Offline Beta.tex"]);
  expect(drive.additionalDocuments?.find(({ name }) => name === "Offline Alpha.tex")?.content).toContain("offlinealpha2026");
  expect(drive.additionalDocuments?.find(({ name }) => name === "Offline Beta.tex")?.content).toContain("offlinebeta2026");
});

test("discovers and syncs another device's LaTeX document from Drive", async ({ page }) => {
  const sharedPaper: FakeDriveDocument = {
    id: "shared-paper-file",
    name: "Shared Project.tex",
    mimeType: "text/plain",
    property: "latex-paper-v1",
    documentKey: "shared-project-key",
    content: "\\begin{filecontents*}{references.bib}\n@article{shared2026, title={Shared reference}, year={2026}}\n\\end{filecontents*}\n\\documentclass{article}\n\\begin{document}\nShared paper\\end{document}",
    version: 4,
  };
  const drive: FakeDrive = { content: "# Notes", version: 1, additionalDocuments: [sharedPaper] };
  await installGoogleMocks(page, drive);
  await page.goto("/");
  await page.getByRole("button", { name: "Connect Drive" }).click();

  const paperNavigation = page.locator(".file-nav").filter({ hasText: "Shared Project" });
  await expect(paperNavigation).toBeVisible();
  await paperNavigation.click();
  const editor = page.getByRole("textbox", { name: "LaTeX source" });
  await expect(editor).toHaveValue(sharedPaper.content);
  await editor.fill(`${sharedPaper.content}\n% Updated on this device`);
  await expect.poll(() => sharedPaper.content).toContain("% Updated on this device");

  await page.getByRole("tab", { name: "references.bib" }).click();
  await expect(page.getByRole("textbox", { name: "BibTeX source" })).toHaveValue(/shared2026/);
});

test("renames a document from its title and loads that name on another device", async ({ page, browser }) => {
  const drive: FakeDrive = { content: "# Shared notes", version: 2 };
  await installGoogleMocks(page, drive);
  await page.goto("/");
  await page.getByRole("button", { name: "Connect Drive" }).click();

  const secondPage = await browser.newPage();
  await installGoogleMocks(secondPage, drive);
  await secondPage.goto("/");
  await secondPage.getByRole("button", { name: "Connect Drive" }).click();
  await expect(secondPage.locator("#document-title")).toHaveText("Markdown sync test");

  await page.locator("#document-title").dblclick();
  const titleInput = page.getByRole("textbox", { name: "Document name" });
  await titleInput.fill("Field Notes");
  await titleInput.press("Enter");
  await expect(page.locator("#document-title")).toHaveText("Field Notes");
  await expect(page.locator("#markdown-nav-title")).toHaveText("Field Notes");
  await expect.poll(() => drive.fileName).toBe("Field Notes.md");
  await secondPage.getByRole("button", { name: "Sync now" }).click();
  await expect(secondPage.locator("#document-title")).toHaveText("Field Notes");
  await expect(secondPage.locator("#markdown-nav-title")).toHaveText("Field Notes");
});

test("moves the earlier root test file into the dedicated workspace folder", async ({ page }) => {
  const drive: FakeDrive = { content: "# Earlier test\n\nKeep this file.", version: 1, folderExists: false, fileInFolder: false };
  await installGoogleMocks(page, drive);
  await page.goto("/");
  await page.getByRole("button", { name: "Connect Drive" }).click();

  await expect(page.getByRole("textbox", { name: "Markdown source" })).toHaveValue("# Earlier test\n\nKeep this file.");
  expect(drive.folderExists).toBe(true);
  expect(drive.fileInFolder).toBe(true);
});

test("moves the Markdown file into a chosen folder and reuses it on another device", async ({ page, browser }) => {
  const drive: FakeDrive = { content: "# Shared paper\n\nSynced across devices.", version: 3 };
  await installGoogleMocks(page, drive);
  await page.goto("/");
  await page.getByRole("button", { name: "Connect Drive" }).click();

  await page.getByRole("button", { name: "Choose another folder" }).click();
  await expect.poll(() => drive.folderId).toBe("selected-folder");
  await expect(page.locator("#drive-card-copy")).toContainText("Folder: Papers.");

  const secondPage = await browser.newPage();
  await installGoogleMocks(secondPage, drive);
  await secondPage.goto("/");
  await secondPage.getByRole("button", { name: "Connect Drive" }).click();
  await expect(secondPage.getByRole("textbox", { name: "Markdown source" })).toHaveValue(drive.content);
  await expect(secondPage.locator("#drive-card-copy")).toContainText("Folder: Papers.");
});

test("detects a remote edit while this device has offline changes", async ({ page, context }) => {
  const drive: FakeDrive = { content: "# Shared notes\n\nOriginal version.", version: 1 };
  await installGoogleMocks(page, drive);
  await page.goto("/");
  await page.getByRole("button", { name: "Connect Drive" }).click();

  const editor = page.getByRole("textbox", { name: "Markdown source" });
  await expect(editor).toHaveValue("# Shared notes\n\nOriginal version.");
  await expect(page.locator("#save-label")).toHaveText("Synced with Drive");
  await context.setOffline(true);
  await editor.fill("# Shared notes\n\nLocal offline edit.");
  drive.content = "# Shared notes\n\nEdited on another device.";
  drive.version = 2;

  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByRole("alert")).toContainText("Drive changed on another device");
  await expect(page.getByRole("alert")).toContainText("Your local edits are saved on this device.");

  await page.getByRole("button", { name: "Keep my edits" }).click();
  await expect.poll(() => drive.content).toBe("# Shared notes\n\nLocal offline edit.");
});

test("shows both sides of a conflict and syncs a manual merge", async ({ page, context }) => {
  const drive: FakeDrive = { content: "# Shared notes\n\nOriginal version.", version: 1 };
  await installGoogleMocks(page, drive);
  await page.goto("/");
  await page.getByRole("button", { name: "Connect Drive" }).click();

  await context.setOffline(true);
  await page.getByRole("textbox", { name: "Markdown source" }).fill("# Shared notes\n\nLocal offline edit.");
  drive.content = "# Shared notes\n\nEdited on another device.";
  drive.version = 2;
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));

  await expect(page.getByRole("alert")).toContainText("Drive changed on another device");
  await page.getByRole("button", { name: "Review differences" }).click();
  const conflictReview = page.getByRole("dialog", { name: "Review changes" });
  await expect(conflictReview).toBeVisible();
  await expect(page.locator("#conflict-local-diff")).toContainText("Local offline edit.");
  await expect(page.locator("#conflict-drive-diff")).toContainText("Edited on another device.");

  const merged = "# Shared notes\n\nLocal offline edit.\n\nEdited on another device.";
  await page.getByRole("textbox", { name: "Resolved document source" }).fill(merged);
  drive.content = "# Shared notes\n\nEdited on another device.\n\nA newer remote edit.";
  drive.version = 3;
  await page.getByRole("button", { name: "Save merged version" }).click();

  await expect(page.getByRole("alert")).toContainText("Drive changed again");
  await expect(page.locator("#conflict-drive-diff")).toContainText("A newer remote edit.");
  await expect(page.getByRole("textbox", { name: "Resolved document source" })).toHaveValue(merged);
  expect(drive.content).toContain("A newer remote edit.");

  const finalMerge = `${merged}\n\nA newer remote edit.`;
  await context.setOffline(true);
  await page.getByRole("textbox", { name: "Resolved document source" }).fill(finalMerge);
  await page.getByRole("button", { name: "Save merged version" }).click();
  await expect(conflictReview).toBeHidden();
  expect(drive.content).toContain("A newer remote edit.");
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));

  await expect.poll(() => drive.content).toBe(finalMerge);
  await expect(page.getByRole("alert")).toBeHidden();
  await expect(conflictReview).toBeHidden();
});
