import { expect, test } from "@playwright/test";

test("switches between IEEE and ACM templates and restores the LaTeX draft", async ({ page }) => {
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto("/");
  await page.getByRole("button", { name: /Research paper/ }).click();

  const editor = page.getByRole("textbox", { name: "LaTeX source" });
  await expect(editor).toHaveValue(/IEEEtran/);
  await expect(page.getByRole("button", { name: "Compile PDF" })).toBeVisible();
  await expect(page.getByLabel("LaTeX template")).toHaveValue("ieee");

  await page.getByLabel("LaTeX template").selectOption("acm");
  await expect(editor).toHaveValue(/acmart/);
  await editor.fill(`${await editor.inputValue()}\n% My draft change`);

  await page.reload();
  await page.getByRole("button", { name: /Research paper/ }).click();
  await expect(page.getByRole("textbox", { name: "LaTeX source" })).toHaveValue(/acmart/);
  await expect(page.getByRole("textbox", { name: "LaTeX source" })).toHaveValue(/My draft change/);
  await expect(page.getByLabel("LaTeX template")).toHaveValue("acm");
});
