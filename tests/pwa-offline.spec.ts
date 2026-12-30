import { expect, test } from "@playwright/test";

test("keeps the editor available after the production PWA shell is cached", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    if (!("serviceWorker" in navigator)) throw new Error("Service workers are unavailable.");
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Markdown source" })).toBeVisible();

  await context.setOffline(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  const editor = page.getByRole("textbox", { name: "Markdown source" });
  await expect(editor).toBeVisible();
  await editor.fill("# Offline draft\n\nStill editable without a network.");
  await expect(page.getByText("Offline · edits stay on this device")).toBeVisible();
});
