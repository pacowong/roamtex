import { expect, test } from "@playwright/test";

test("renders a Markdown preview and restores the local draft after reload", async ({ page }) => {
  await page.goto("/");
  const editor = page.getByRole("textbox", { name: "Markdown source" });
  await expect(editor).toHaveValue(/^# Research notes/);

  await editor.fill("# Offline writing\n\nA saved draft with **formatting**.");
  await page.getByRole("tab", { name: "Preview" }).click();
  await expect(page.locator("#preview h1")).toHaveText("Offline writing");
  await expect(page.locator("#preview strong")).toHaveText("formatting");

  await page.reload();
  await expect(page.getByRole("textbox", { name: "Markdown source" })).toHaveValue(
    "# Offline writing\n\nA saved draft with **formatting**.",
  );
});

test("keeps Drive as the next workspace setup step", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Connect Drive" })).toBeEnabled();
  await expect(page.getByText("Connect to sync this file between your devices.")).toBeVisible();
});

test("fits a phone-sized viewport without horizontal scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByRole("textbox", { name: "Markdown source" })).toBeVisible();
  await expect(page.getByRole("button", { name: "New document" })).toBeVisible();
  await page.getByRole("button", { name: "New document" }).click();
  await expect(page.getByRole("dialog", { name: "Create a document" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  const overflows = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflows).toBe(false);
});
