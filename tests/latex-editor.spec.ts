import { expect, test } from "@playwright/test";
import { gzipSync, strToU8, zipSync } from "fflate";

function tarGzip(files: Record<string, string>) {
  const chunks: Buffer[] = [];
  for (const [path, content] of Object.entries(files)) {
    const data = Buffer.from(content, "utf8");
    const header = Buffer.alloc(512);
    header.write(path, 0, 100, "utf8");
    header.write("0000644\0", 100, 8, "ascii");
    header.write("0000000\0", 108, 8, "ascii");
    header.write("0000000\0", 116, 8, "ascii");
    header.write(`${data.byteLength.toString(8).padStart(11, "0")}\0`, 124, 12, "ascii");
    header.write("00000000000\0", 136, 12, "ascii");
    header.fill(32, 148, 156);
    header[156] = 48;
    header.write("ustar\0", 257, 6, "ascii");
    header.write("00", 263, 2, "ascii");
    const checksum = header.reduce((sum, byte) => sum + byte, 0);
    header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, 8, "ascii");
    chunks.push(header, data, Buffer.alloc((512 - data.byteLength % 512) % 512));
  }
  chunks.push(Buffer.alloc(1024));
  return gzipSync(new Uint8Array(Buffer.concat(chunks)));
}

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

test("imports a multi-file LaTeX project and edits its source files and bibliography", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Research paper/ }).click();

  const source = String.raw`\documentclass{article}
\title{Project Archive Test}
\begin{document}
\maketitle
\input{sections/method}
\includegraphics{figures/diagram}
\bibliographystyle{plain}
\bibliography{references}
\end{document}`;
  const archive = zipSync({
    "paper/main.tex": strToU8(source),
    "paper/sections/method.tex": strToU8("\\section{Method}\nImported section text.\n"),
    "paper/references.bib": strToU8("@article{imported2026, title={Imported citation}, year={2026}}\n"),
    "paper/figures/diagram.svg": strToU8("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1 1\"><circle r=\"1\"/></svg>"),
  });
  await page.locator("#project-archive-input").setInputFiles({
    name: "project.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(archive),
  });

  await expect(page.locator("#document-title")).toHaveText("Project Archive Test");
  const editor = page.getByRole("textbox", { name: "LaTeX source" });
  await expect(editor).toHaveValue(/\\input\{sections\/method\}/);
  await expect(page.getByRole("tab", { name: "paper/sections/method.tex" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "paper/references.bib" })).toBeVisible();
  await expect(page.getByText("paper/figures/diagram.svg", { exact: false })).toBeVisible();

  await page.getByRole("tab", { name: "paper/sections/method.tex" }).click();
  const sectionEditor = page.getByRole("textbox", { name: "Project file paper/sections/method.tex" });
  await sectionEditor.fill("\\section{Changed method}\nThis file stays with the project.\n");
  await page.reload();
  await page.getByRole("button", { name: /Project Archive Test/ }).click();
  await page.getByRole("tab", { name: "paper/sections/method.tex" }).click();
  await expect(page.getByRole("textbox", { name: "Project file paper/sections/method.tex" })).toHaveValue(/Changed method/);
});

test("imports LaTeX and assets from an arXiv HTML link", async ({ page }) => {
  const archive = tarGzip({
    "main.tex": "\\documentclass{article}\n\\title{arXiv Import Test}\n\\begin{document}\\maketitle\\input{methods}\\end{document}",
    "methods.tex": "\\section{Method} Imported from arXiv.",
    "figures/chart.svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1 1\"><circle r=\"1\"/></svg>",
  });
  await page.route("https://arxiv.org/src/1706.03762v2", (route) => route.fulfill({
    status: 200,
    headers: { "access-control-allow-origin": "*", "content-type": "application/gzip", "content-disposition": "attachment; filename=arXiv-1706.03762v2.tar.gz" },
    body: Buffer.from(archive),
  }));
  await page.goto("/");
  await page.getByRole("button", { name: /Research paper/ }).click();
  await page.getByRole("button", { name: "Import arXiv" }).click();
  await page.getByRole("textbox", { name: "arXiv link" }).fill("https://arxiv.org/html/1706.03762v2");
  await page.getByRole("button", { name: "Import paper" }).click();

  await expect(page.locator("#document-title")).toHaveText("arXiv Import Test");
  await expect(page.getByRole("textbox", { name: "LaTeX source" })).toHaveValue(/\\input\{methods\}/);
  await expect(page.getByRole("tab", { name: "methods.tex" })).toBeVisible();
  await expect(page.getByText("figures/chart.svg", { exact: false })).toBeVisible();
});
