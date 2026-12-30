import { expect, test, type Page } from "@playwright/test";

type FakeDrive = { content: string; version: number; format?: "markdown" | "latex"; exists?: boolean; folderExists?: boolean; fileInFolder?: boolean; folderId?: string; fileName?: string; mimeType?: string };

async function installGoogleMocks(page: Page, drive: FakeDrive) {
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
      const files = isFolderQuery
        ? drive.folderExists === false ? [] : [folder]
        : isParentQuery
          ? drive.exists === false || drive.fileInFolder === false ? [] : [file]
          : drive.exists === false ? [] : [file];
      await route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify({ files }) });
      return;
    }
    if (path === "/files" && request.method() === "POST") {
      if (request.headers()["content-type"]?.startsWith("application/json")) {
        drive.folderExists = true;
        await route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(folder) });
        return;
      }
      const body = request.postData() ?? "";
      const boundary = request.headers()["content-type"]?.match(/boundary=([^;]+)/)?.[1] ?? "";
      const mediaMarker = `Content-Type: ${document.mediaType}; charset=UTF-8\r\n\r\n`;
      const contentStart = body.indexOf(mediaMarker) + mediaMarker.length;
      const contentEnd = body.lastIndexOf(`\r\n--${boundary}--`);
      drive.content = body.slice(contentStart, contentEnd);
      drive.version = Math.max(1, drive.version + 1);
      drive.exists = true;
      drive.fileInFolder = true;
      drive.folderId = "paper-anywhere-folder";
      drive.fileName = document.name;
      drive.mimeType = document.mimeType;
      await route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify({ ...file, version: String(drive.version) }) });
      return;
    }
    if (path === `/files/${document.id}` && request.method() === "PATCH" && request.headers()["content-type"]?.startsWith("application/json")) {
      const metadata = JSON.parse(request.postData() ?? "{}") as { appProperties?: { paperAnywhereFolderId?: string } };
      if ("name" in metadata) {
        drive.fileName = (metadata as { name: string }).name;
        drive.version += 1;
        await route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify({ ...file, name: drive.fileName, version: String(drive.version) }) });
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
