export type DocumentKey = string;
export type DocumentFormat = "markdown" | "latex";
type BuiltinDocumentKey = "markdown-sync-test" | "research-paper";

export const MARKDOWN_PROPERTY_VALUE = "markdown-sync-pilot-v1";
export const LATEX_PROPERTY_VALUE = "latex-paper-v1";
export const DEFAULT_CONTENT = `# Research notes

This is the first Paper Anywhere sync test. Edit this Markdown file on one device, then open the same workspace on another device to check Drive sync.

## Ideas

- Add an introduction here
- Collect references and questions

## References

Add links or notes here. Use the Research paper file in the sidebar for LaTeX.
`;

export const IEEE_TEMPLATE = String.raw`\begin{filecontents*}{references.bib}
% Paste BibTeX entries copied from Google Scholar into this file.
@inproceedings{sample2024,
  author    = {Sample, Alex and Researcher, Riley},
  title     = {A Sample Research Paper},
  booktitle = {Proceedings of the Sample Conference},
  publisher = {Sample Publisher},
  address   = {Sample City},
  year      = {2024},
  pages     = {1--8}
}
\end{filecontents*}

\documentclass[conference]{IEEEtran}
\usepackage{cite}
\usepackage{amsmath,amssymb}

\title{A Sample Research Paper}
\author{\IEEEauthorblockN{Alex Sample}
\IEEEauthorblockA{Example University\\
Email: alex@example.edu}}

\begin{document}
\maketitle

\begin{abstract}
Replace this text with a short summary of your research question, method, and findings.
\end{abstract}

\section{Introduction}
Start writing here. This template uses IEEE conference formatting and BibTeX.
For example, cite a reference with \verb|\cite{sample2024}| \cite{sample2024}.

\section{Method}
Describe your method here. Inline math: $E = mc^2$.

\section{Conclusion}
Summarize the paper's contributions and limitations.

\bibliographystyle{IEEEtran}
\bibliography{references}
\end{document}
`;

export const ACM_TEMPLATE = String.raw`\begin{filecontents*}{references.bib}
% Paste BibTeX entries copied from Google Scholar into this file.
@inproceedings{sample2024,
  author    = {Sample, Alex and Researcher, Riley},
  title     = {A Sample Research Paper},
  booktitle = {Proceedings of the Sample Conference},
  publisher = {Sample Publisher},
  address   = {Sample City},
  year      = {2024},
  pages     = {1--8}
}
\end{filecontents*}

\documentclass[sigconf,review,anonymous]{acmart}

\begin{document}
\title{A Sample Research Paper}

\begin{abstract}
Replace this text with a short summary of your research question, method, and findings.
\end{abstract}

\maketitle

\section{Introduction}
Start writing here. This template uses the ACM conference format and BibTeX.
For example, cite a reference with \verb|\cite{sample2024}| \cite{sample2024}.

\section{Method}
Describe your method here. Inline math: $E = mc^2$.

\section{Conclusion}
Summarize the paper's contributions and limitations.

\bibliographystyle{ACM-Reference-Format}
\bibliography{references}
\end{document}
`;

export type DocumentDefinition = {
  key: DocumentKey;
  title: string;
  fileName: string;
  mimeType: string;
  propertyValue: string;
  format: DocumentFormat;
  defaultContent: string;
};

export const DOCUMENTS: Record<BuiltinDocumentKey, DocumentDefinition> = {
  "markdown-sync-test": {
    key: "markdown-sync-test",
    title: "Markdown sync test",
    fileName: "Paper Anywhere - Markdown Sync Test.md",
    mimeType: "text/markdown",
    propertyValue: MARKDOWN_PROPERTY_VALUE,
    format: "markdown",
    defaultContent: DEFAULT_CONTENT,
  },
  "research-paper": {
    key: "research-paper",
    title: "Research paper",
    fileName: "Research Paper.tex",
    mimeType: "text/plain",
    propertyValue: LATEX_PROPERTY_VALUE,
    format: "latex",
    defaultContent: IEEE_TEMPLATE,
  },
};

export function isBuiltinDocumentKey(key: DocumentKey): key is BuiltinDocumentKey {
  return Object.hasOwn(DOCUMENTS, key);
}

export const DEFAULT_SIDEBAR_TITLES: Record<string, string> = {
  "markdown-sync-test": "Markdown",
  "research-paper": "Research paper",
};

export type LatexTemplateId = "ieee" | "acm";

export type LatexProjectFile = {
  data: Uint8Array;
  mimeType?: string;
};

export type LatexProjectFiles = Record<string, LatexProjectFile>;

export const LATEX_TEMPLATES: Record<LatexTemplateId, { label: string; content: string }> = {
  ieee: { label: "IEEE Conference", content: IEEE_TEMPLATE },
  acm: { label: "ACM Conference", content: ACM_TEMPLATE },
};

export type StoredDraft = {
  key: DocumentKey;
  content: string;
  baselineContent: string;
  fileId: string | null;
  version: string | null;
  title?: string;
  fileName?: string;
  baselineFileName?: string | null;
  folderId?: string | null;
  folderName?: string | null;
  templateId?: LatexTemplateId;
  mainFilePath?: string;
  projectFiles?: LatexProjectFiles;
  baselineProjectFiles?: LatexProjectFiles;
  projectArchiveId?: string | null;
  projectArchiveVersion?: string | null;
  format?: DocumentFormat;
  propertyValue?: string;
  createdAt?: number;
  updatedAt: number;
};

export type DriveFile = {
  id: string;
  name: string;
  mimeType?: string;
  modifiedTime?: string;
  version?: string;
  webViewLink?: string;
  parents?: string[];
  appProperties?: Record<string, string>;
};

export type PendingConflict = {
  content: string;
  version: string;
  projectFiles?: LatexProjectFiles;
  projectArchiveId?: string | null;
  projectArchiveVersion?: string | null;
};

export function createDraft(document: DocumentDefinition): StoredDraft {
  return {
    key: document.key,
    content: document.defaultContent,
    baselineContent: document.defaultContent,
    fileId: null,
    version: null,
    title: document.title,
    fileName: document.fileName,
    baselineFileName: document.fileName,
    folderId: null,
    folderName: null,
    templateId: document.format === "latex" ? "ieee" : undefined,
    format: document.format,
    propertyValue: document.propertyValue,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

export function sidebarTitleFor(key: DocumentKey, draft: StoredDraft | null): string {
  const definition = isBuiltinDocumentKey(key) ? DOCUMENTS[key] : undefined;
  if (!definition) return draft?.title ?? draft?.fileName?.replace(/\.(?:tex|md)$/i, "") ?? "Untitled document";
  if (!draft?.fileName || draft.fileName === definition.fileName) return DEFAULT_SIDEBAR_TITLES[key] ?? definition.title;
  return draft.title ?? draft.fileName.replace(/\.(?:tex|md)$/i, "");
}

export function normalizeDocumentTitle(input: string): string {
  return input.trim()
    .replace(/\.(?:tex|md)$/i, "")
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, " ")
    .replace(/\s+/g, " ")
    .slice(0, 100)
    .trim();
}

export function createDocumentDefinition(titleInput: string, format: DocumentFormat, key: DocumentKey): DocumentDefinition {
  const title = normalizeDocumentTitle(titleInput) || (format === "latex" ? "Research paper" : "Notes");
  const templateId: LatexTemplateId = "ieee";
  const extension = format === "latex" ? ".tex" : ".md";
  const defaultContent = format === "latex"
    ? LATEX_TEMPLATES[templateId].content.replaceAll("A Sample Research Paper", title)
    : `# ${title}\n\nStart writing here.\n`;
  return {
    key,
    title,
    fileName: `${title}${extension}`,
    mimeType: format === "latex" ? "text/plain" : "text/markdown",
    propertyValue: format === "latex" ? LATEX_PROPERTY_VALUE : MARKDOWN_PROPERTY_VALUE,
    format,
    defaultContent,
  };
}

export function documentDefinitionFromDraft(draft: StoredDraft): DocumentDefinition {
  const existing = isBuiltinDocumentKey(draft.key) ? DOCUMENTS[draft.key] : undefined;
  if (existing) return existing;
  const format = draft.format ?? (draft.fileName?.toLowerCase().endsWith(".md") ? "markdown" : "latex");
  return {
    key: draft.key,
    title: draft.title ?? draft.fileName?.replace(/\.(?:tex|md)$/i, "") ?? "Untitled document",
    fileName: draft.fileName ?? (format === "latex" ? "Research paper.tex" : "Notes.md"),
    mimeType: format === "latex" ? "text/plain" : "text/markdown",
    propertyValue: draft.propertyValue ?? (format === "latex" ? LATEX_PROPERTY_VALUE : MARKDOWN_PROPERTY_VALUE),
    format,
    defaultContent: draft.templateId === "acm" ? ACM_TEMPLATE : format === "latex" ? IEEE_TEMPLATE : DEFAULT_CONTENT,
  };
}

const EMBEDDED_BIBLIOGRAPHY = /(\\begin\{filecontents\*?\}\{([^}]+\.bib)\})([\s\S]*?)(\\end\{filecontents\*?\})/i;

export function extractEmbeddedBibliography(source: string): string {
  const match = EMBEDDED_BIBLIOGRAPHY.exec(source);
  return match ? match[3].replace(/^\r?\n/, "").replace(/\r?\n$/, "") : "";
}

export function replaceEmbeddedBibliography(source: string, content: string): string {
  const match = EMBEDDED_BIBLIOGRAPHY.exec(source);
  const normalizedContent = content.replace(/^\r?\n/, "").replace(/\r?\n+$/, "");
  if (!match) {
    return `\\begin{filecontents*}{references.bib}\n${normalizedContent}\n\\end{filecontents*}\n\n${source}`;
  }
  const replacement = `${match[1]}\n${normalizedContent}\n${match[4]}`;
  return `${source.slice(0, match.index)}${replacement}${source.slice(match.index + match[0].length)}`;
}

export function titleFromFileName(fileName: string, document: DocumentDefinition): string {
  if (fileName === document.fileName) return document.title;
  return fileName.replace(/\.(?:tex|md)$/i, "");
}
