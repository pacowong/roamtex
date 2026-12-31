import { gunzipSync, unzipSync, zipSync } from "fflate";
import type { LatexProjectFile, LatexProjectFiles } from "./document-model";

export type ImportedLatexProject = {
  source: string;
  mainFilePath: string;
  files: LatexProjectFiles;
  arxivId?: string;
};

export const MAX_PROJECT_FILES = 500;
export const MAX_PROJECT_BYTES = 100 * 1024 * 1024;
export const MAX_PROJECT_FILE_BYTES = 40 * 1024 * 1024;

const utf8 = new TextDecoder();
const textExtensions = new Set([".tex", ".bib", ".sty", ".cls", ".bst", ".cfg", ".def", ".txt", ".csv", ".dat", ".json", ".xml", ".yaml", ".yml", ".tikz", ".pgf", ".md"]);
const ignoredExtensions = new Set([".aux", ".log", ".out", ".toc", ".bbl", ".blg", ".synctex", ".fdb_latexmk", ".fls", ".nav", ".snm", ".vrb", ".lof", ".lot", ".xdv", ".bcf", ".run.xml", ".idx", ".ilg"]);

function extensionOf(path: string): string {
  const fileName = path.split("/").at(-1) ?? path;
  const dot = fileName.lastIndexOf(".");
  return dot < 0 ? "" : fileName.slice(dot).toLowerCase();
}

export function mimeTypeForPath(path: string): string {
  const known: Record<string, string> = {
    ".tex": "text/x-tex", ".bib": "application/x-bibtex", ".sty": "text/x-tex", ".cls": "text/x-tex", ".bst": "text/plain",
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml",
    ".pdf": "application/pdf", ".eps": "application/postscript", ".csv": "text/csv", ".json": "application/json", ".txt": "text/plain",
  };
  return known[extensionOf(path)] ?? "application/octet-stream";
}

export function safeProjectPath(pathInput: string): string {
  const path = pathInput.replaceAll("\\", "/").replace(/^\/+/, "").replace(/^(?:\.\/)+/, "");
  const parts = path.split("/").filter(Boolean);
  if (!parts.length || parts.some((part) => part === "." || part === "..") || /^[A-Za-z]:/.test(parts[0]!)) {
    throw new Error(`The project file path is unsafe: ${pathInput}`);
  }
  return parts.join("/");
}

export function createProjectFile(pathInput: string, data: Uint8Array, mimeType?: string): [string, LatexProjectFile] {
  const path = safeProjectPath(pathInput);
  if (data.byteLength > MAX_PROJECT_FILE_BYTES) throw new Error(`${path} is larger than the 40 MB per-file limit.`);
  return [path, { data: data.slice(), mimeType: mimeType || mimeTypeForPath(path) }];
}

export function cloneProjectFiles(files: LatexProjectFiles | undefined): LatexProjectFiles {
  return Object.fromEntries(Object.entries(files ?? {}).map(([path, file]) => [path, { ...file, data: file.data.slice() }]));
}

export function projectFilesEqual(left: LatexProjectFiles | undefined, right: LatexProjectFiles | undefined): boolean {
  const leftFiles = left ?? {};
  const rightFiles = right ?? {};
  const leftPaths = Object.keys(leftFiles).sort();
  const rightPaths = Object.keys(rightFiles).sort();
  if (leftPaths.length !== rightPaths.length || leftPaths.some((path, index) => path !== rightPaths[index])) return false;
  return leftPaths.every((path) => {
    const a = leftFiles[path]!.data;
    const b = rightFiles[path]!.data;
    return a.byteLength === b.byteLength && a.every((byte, index) => byte === b[index]);
  });
}

export function projectFileText(file: LatexProjectFile | undefined): string {
  return file ? utf8.decode(file.data) : "";
}

export function isEditableProjectFile(path: string): boolean {
  return textExtensions.has(extensionOf(path));
}

function validateFileSet(files: LatexProjectFiles): LatexProjectFiles {
  const entries = Object.entries(files);
  if (entries.length > MAX_PROJECT_FILES) throw new Error(`A project can contain up to ${MAX_PROJECT_FILES} files.`);
  let total = 0;
  const normalized: LatexProjectFiles = {};
  for (const [rawPath, file] of entries) {
    const [path, safeFile] = createProjectFile(rawPath, file.data, file.mimeType);
    total += safeFile.data.byteLength;
    if (total > MAX_PROJECT_BYTES) throw new Error("A project can use up to 100 MB of source files and assets.");
    normalized[path] = safeFile;
  }
  return normalized;
}

export function createProjectArchive(files: LatexProjectFiles | undefined): Uint8Array {
  const normalized = validateFileSet(files ?? {});
  const entries: Record<string, Uint8Array> = {};
  for (const [path, file] of Object.entries(normalized)) entries[path] = file.data;
  return zipSync(entries, { level: 6 });
}

export function openProjectArchive(data: Uint8Array): LatexProjectFiles {
  const unzipped = unzipSync(data);
  const files: LatexProjectFiles = {};
  for (const [rawPath, bytes] of Object.entries(unzipped)) {
    if (rawPath.endsWith("/")) continue;
    const path = safeProjectPath(rawPath);
    if (ignoredExtensions.has(extensionOf(path))) continue;
    files[path] = { data: bytes.slice(), mimeType: mimeTypeForPath(path) };
  }
  return validateFileSet(files);
}

function readTarString(bytes: Uint8Array, start: number, length: number): string {
  let end = start;
  const limit = Math.min(bytes.length, start + length);
  while (end < limit && bytes[end] !== 0) end += 1;
  return utf8.decode(bytes.subarray(start, end));
}

function readTarSize(bytes: Uint8Array, start: number, length: number): number {
  const raw = readTarString(bytes, start, length).trim();
  if (!raw) return 0;
  const size = Number.parseInt(raw.replace(/[^0-7].*$/, ""), 8);
  return Number.isSafeInteger(size) && size >= 0 ? size : -1;
}

function parsePaxPath(payload: Uint8Array): string | undefined {
  const text = utf8.decode(payload);
  for (const record of text.split("\n")) {
    const split = record.indexOf(" path=");
    if (split >= 0) return record.slice(split + 6).replace(/\0+$/, "");
  }
  return undefined;
}

function readTar(data: Uint8Array): LatexProjectFiles {
  const files: LatexProjectFiles = {};
  let offset = 0;
  let total = 0;
  let longName: string | undefined;
  let paxPath: string | undefined;
  while (offset + 512 <= data.length) {
    const header = data.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const size = readTarSize(header, 124, 12);
    if (size < 0) throw new Error("The arXiv source archive contains an invalid tar entry.");
    const bodyStart = offset + 512;
    const bodyEnd = bodyStart + size;
    if (bodyEnd > data.length) throw new Error("The arXiv source archive is incomplete.");
    const type = header[156] ?? 0;
    if (type === 76) {
      longName = readTarString(data, bodyStart, size).replace(/\0+$/, "");
    } else if (type === 120 || type === 103) {
      paxPath = parsePaxPath(data.subarray(bodyStart, bodyEnd)) ?? paxPath;
    } else if (type === 0 || type === 48 || type === 55) {
      const baseName = readTarString(header, 0, 100);
      const prefix = readTarString(header, 345, 155);
      const path = paxPath ?? longName ?? [prefix, baseName].filter(Boolean).join("/");
      paxPath = undefined;
      longName = undefined;
      if (path && !path.endsWith("/") && !ignoredExtensions.has(extensionOf(path))) {
        const normalizedPath = safeProjectPath(path);
        if (size > MAX_PROJECT_FILE_BYTES) throw new Error(`${normalizedPath} is larger than the 40 MB per-file limit.`);
        total += size;
        if (total > MAX_PROJECT_BYTES) throw new Error("An arXiv project can use up to 100 MB of source files and assets.");
        files[normalizedPath] = { data: data.slice(bodyStart, bodyEnd), mimeType: mimeTypeForPath(normalizedPath) };
        if (Object.keys(files).length > MAX_PROJECT_FILES) throw new Error(`An arXiv project can contain up to ${MAX_PROJECT_FILES} files.`);
      }
    }
    offset = bodyStart + Math.ceil(size / 512) * 512;
  }
  return validateFileSet(files);
}

function findMainFile(files: LatexProjectFiles): { path: string; source: string } {
  const candidates = Object.entries(files)
    .filter(([path]) => extensionOf(path) === ".tex")
    .map(([path, file]) => ({ path, source: utf8.decode(file.data) }));
  const main = candidates.sort((left, right) => {
    const score = (candidate: typeof left) =>
      (candidate.path.split("/").at(-1)?.toLowerCase() === "main.tex" ? 4 : 0)
      + (/\\documentclass\b/.test(candidate.source) ? 2 : 0)
      - candidate.path.split("/").length / 100;
    return score(right) - score(left) || left.path.localeCompare(right.path);
  })[0];
  if (!main) throw new Error("No .tex source file was found in the archive.");
  delete files[main.path];
  return main;
}

export function importLatexArchive(data: Uint8Array, fileName = "project.tar.gz"): ImportedLatexProject {
  let payload = data;
  if (payload.length >= 2 && payload[0] === 0x1f && payload[1] === 0x8b) payload = gunzipSync(payload);
  let files: LatexProjectFiles;
  if (payload.length >= 4 && payload[0] === 0x50 && payload[1] === 0x4b) {
    files = openProjectArchive(payload);
  } else if (payload.length >= 512 && readTarString(payload, 257, 5) === "ustar") {
    files = readTar(payload);
  } else {
    const source = utf8.decode(payload);
    if (!/\\documentclass\b/.test(source)) throw new Error(`Could not recognize ${fileName} as a LaTeX source archive.`);
    const metadataFileName = fileName.match(/filename\*?=(?:UTF-8''|"?)([^";]+)/i)?.[1] ?? fileName;
    const baseName = metadataFileName.split(/[\\/]/).at(-1) ?? "main.tex";
    const path = safeProjectPath(baseName.replace(/\.gz$/i, "").replace(/\.(?:tar|zip)$/i, ""));
    const sourcePath = extensionOf(path) === ".tex" ? path : `${path.replace(/\.[^.]+$/, "") || "main"}.tex`;
    return { source, mainFilePath: sourcePath, files: {} };
  }
  const main = findMainFile(files);
  return { source: main.source, mainFilePath: main.path, files };
}

export function parseArxivId(input: string): string {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error("Enter a valid arXiv link, such as https://arxiv.org/abs/1706.03762.");
  }
  if (!new Set(["arxiv.org", "www.arxiv.org", "export.arxiv.org"]).has(url.hostname.toLowerCase())) {
    throw new Error("Use a link from arxiv.org.");
  }
  const match = url.pathname.match(/^\/(?:abs|html|src|e-print)\/([^?#]+)\/?$/i);
  const id = match?.[1]?.replace(/\.pdf$/i, "");
  if (!id || !/^(?:(?:\d{4}\.\d{4,5})|(?:[A-Za-z][A-Za-z0-9.-]*(?:\.[A-Za-z]{2})?\/\d{7}))(?:v\d+)?$/.test(id)) {
    throw new Error("That link does not contain a supported arXiv paper ID.");
  }
  return id;
}

export async function fetchArxivProject(input: string): Promise<ImportedLatexProject> {
  const arxivId = parseArxivId(input);
  const encodedId = arxivId.split("/").map(encodeURIComponent).join("/");
  let response: Response;
  try {
    response = await fetch(`https://arxiv.org/src/${encodedId}`, { headers: { Accept: "application/gzip, application/zip, application/x-gzip, */*" } });
  } catch {
    throw new Error("Could not reach arXiv. Check your connection and try again.");
  }
  if (!response.ok) throw new Error(`arXiv could not provide the source for ${arxivId} (HTTP ${response.status}).`);
  const data = new Uint8Array(await response.arrayBuffer());
  if (data.byteLength > MAX_PROJECT_BYTES) throw new Error("This arXiv source archive is larger than the 100 MB project limit.");
  const imported = importLatexArchive(data, response.headers.get("content-disposition") ?? "arxiv-source.tar.gz");
  return { ...imported, arxivId };
}

export function titleFromLatexSource(source: string, fallback: string): string {
  const clean = source.replace(/(?<!\\)%[^\n]*/g, "");
  const command = /\\title\*?(?:\s*\[[^\]]*\])?\s*\{/g;
  const startMatch = command.exec(clean);
  if (!startMatch) return fallback;
  let depth = 1;
  let value = "";
  for (let index = command.lastIndex; index < clean.length; index += 1) {
    const character = clean[index]!;
    if (character === "\\") {
      value += character;
      if (index + 1 < clean.length) value += clean[++index]!;
      continue;
    }
    if (character === "{") depth += 1;
    if (character === "}" && --depth === 0) break;
    value += character;
  }
  const title = value
    .replace(/\\(?:textbf|textit|emph|textrm|textsf|textsc)\s*\{([^{}]*)\}/g, "$1")
    .replace(/\\[A-Za-z@]+\*?(?:\[[^\]]*\])?/g, " ")
    .replace(/[{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return title || fallback;
}
