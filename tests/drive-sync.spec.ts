import { expect, test, type Page } from "@playwright/test";

type FakeDrive = { content: string; version: number; exists?: boolean; folderExists?: boolean; fileInFolder?: boolean };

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
      },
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
    const file = {
      id: "markdown-test-file",
      name: "Paper Anywhere - Markdown Sync Test.md",
      mimeType: "text/markdown",
      version: String(drive.version),
      modifiedTime: "2026-12-30T00:00:00Z",
      webViewLink: "https://drive.google.test/file/d/markdown-test-file",
      parents: drive.fileInFolder === false ? ["root"] : ["paper-anywhere-folder"],
    };
    const folder = {
      id: "paper-anywhere-folder",
      name: "Paper Anywhere",
      mimeType: "application/vnd.google-apps.folder",
      version: "1",
      webViewLink: "https://drive.google.test/drive/folders/paper-anywhere-folder",
    };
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
      const mediaMarker = "Content-Type: text/markdown; charset=UTF-8\r\n\r\n";
      const contentStart = body.indexOf(mediaMarker) + mediaMarker.length;
      const contentEnd = body.lastIndexOf(`\r\n--${boundary}--`);
      drive.content = body.slice(contentStart, contentEnd);
      drive.version = Math.max(1, drive.version + 1);
      drive.exists = true;
      drive.fileInFolder = true;
      await route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify({ ...file, version: String(drive.version) }) });
      return;
    }
    if (path === "/files/markdown-test-file" && request.method() === "PATCH" && url.searchParams.has("addParents")) {
      drive.fileInFolder = true;
      await route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(file) });
      return;
    }
    if (path === "/files/markdown-test-file" && url.searchParams.get("alt") === "media") {
      await route.fulfill({ status: 200, headers: cors, contentType: "text/markdown; charset=utf-8", body: drive.content });
      return;
    }
    if (path === "/files/markdown-test-file" && request.method() === "GET") {
      await route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify(file) });
      return;
    }
    if (path === "/files/markdown-test-file" && request.method() === "PATCH") {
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

test("moves the earlier root test file into the dedicated workspace folder", async ({ page }) => {
  const drive: FakeDrive = { content: "# Earlier test\n\nKeep this file.", version: 1, folderExists: false, fileInFolder: false };
  await installGoogleMocks(page, drive);
  await page.goto("/");
  await page.getByRole("button", { name: "Connect Drive" }).click();

  await expect(page.getByRole("textbox", { name: "Markdown source" })).toHaveValue("# Earlier test\n\nKeep this file.");
  expect(drive.folderExists).toBe(true);
  expect(drive.fileInFolder).toBe(true);
});

test("detects a remote edit while this device has offline changes", async ({ page, context }) => {
  const drive: FakeDrive = { content: "# Shared notes\n\nOriginal version.", version: 1 };
  await installGoogleMocks(page, drive);
  await page.goto("/");
  await page.getByRole("button", { name: "Connect Drive" }).click();

  const editor = page.getByRole("textbox", { name: "Markdown source" });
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
