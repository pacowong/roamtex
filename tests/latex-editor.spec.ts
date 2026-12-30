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

test("edits and restores references.bib from its own project tab", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Research paper/ }).click();
  await page.getByRole("tab", { name: "references.bib" }).click();

  const bibliography = page.getByRole("textbox", { name: "BibTeX source" });
  await expect(bibliography).toHaveValue(/sample2024/);
  await bibliography.fill("@article{scholar2025,\n  author = {Scholar, Sam},\n  title = {A Copied Citation},\n  journal = {Example Journal},\n  year = {2025}\n}");
  await page.getByRole("tab", { name: "Research Paper.tex" }).click();
  await expect(page.getByRole("textbox", { name: "LaTeX source" })).toHaveValue(/scholar2025/);

  await page.reload();
  await page.getByRole("button", { name: /Research paper/ }).click();
  await page.getByRole("tab", { name: "references.bib" }).click();
  await expect(page.getByRole("textbox", { name: "BibTeX source" })).toHaveValue(/scholar2025/);
});
