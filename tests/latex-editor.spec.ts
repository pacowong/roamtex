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

test("builds a LaTeX section outline that jumps to the source heading", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Research paper/ }).click();

  const editor = page.getByRole("textbox", { name: "LaTeX source" });
  const methodLink = page.getByRole("button", { name: "Jump to Method" });
  await expect(page.getByRole("navigation", { name: "LaTeX section outline" })).toBeVisible();
  await expect(methodLink).toBeVisible();

  const source = await editor.inputValue();
  await methodLink.click();
  await expect(editor).toBeFocused();
  expect(await editor.evaluate((element: HTMLTextAreaElement) => element.selectionStart)).toBe(source.indexOf("\\section{Method}"));

  await editor.fill(`${source}\n\\subsection[Detailed results]{Results with {nested} text}\n`);
  await expect(page.getByRole("button", { name: "Jump to Detailed results" })).toBeVisible();
  await page.getByRole("tab", { name: "references.bib" }).click();
  await expect(page.getByRole("navigation", { name: "LaTeX section outline" })).toBeHidden();
  await page.getByRole("tab", { name: "Research Paper.tex" }).click();
  await expect(page.getByRole("navigation", { name: "LaTeX section outline" })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("navigation", { name: "LaTeX section outline" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
});

test("focus mode expands the LaTeX editor and can hide its outline", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Research paper/ }).click();
  await expect(page.getByRole("navigation", { name: "LaTeX section outline" })).toBeVisible();

  await page.getByRole("button", { name: "Enter focus mode" }).click();
  await expect(page.getByRole("button", { name: "Exit focus mode" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".sidebar")).toBeHidden();
  await expect(page.locator(".main-panel")).toBeVisible();

  await page.getByRole("button", { name: "Hide section outline" }).click();
  await expect(page.getByRole("navigation", { name: "LaTeX section outline" })).toBeHidden();
  await page.getByRole("button", { name: "Show section outline" }).click();
  await expect(page.getByRole("navigation", { name: "LaTeX section outline" })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  await page.keyboard.press("Escape");
  await expect(page.locator(".sidebar")).toBeVisible();
  await expect(page.getByRole("button", { name: "Enter focus mode" })).toHaveAttribute("aria-pressed", "false");
});
