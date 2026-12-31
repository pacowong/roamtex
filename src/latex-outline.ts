export type LatexOutlineHeading = {
  command: string;
  depth: number;
  offset: number;
  title: string;
};

const SECTION_LEVELS: Record<string, number> = {
  part: 0,
  chapter: 1,
  section: 2,
  subsection: 3,
  subsubsection: 4,
  paragraph: 5,
  subparagraph: 6,
};

const SECTION_COMMAND = /\\(subparagraph|subsubsection|paragraph|subsection|section|chapter|part)\*?(?![A-Za-z@])/g;

function isEscaped(source: string, offset: number): boolean {
  let backslashes = 0;
  for (let index = offset - 1; index >= 0 && source[index] === "\\"; index -= 1) backslashes += 1;
  return backslashes % 2 === 1;
}

function maskComments(source: string): string {
  const characters = source.split("");
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] !== "%" || isEscaped(source, index)) continue;
    while (index < source.length && source[index] !== "\n") {
      characters[index] = " ";
      index += 1;
    }
  }
  return characters.join("");
}

function maskVerbatim(source: string): string {
  const characters = source.split("");
  const environments = /\\begin\{(verbatim\*?|Verbatim\*?|lstlisting|minted)\}(?:\s*(?:\[[^\]]*\])?\s*\{[^}]*\})?[\s\S]*?\\end\{\1\}/g;
  for (const match of source.matchAll(environments)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    for (let index = start; index < end; index += 1) {
      if (characters[index] !== "\n" && characters[index] !== "\r") characters[index] = " ";
    }
  }

  const inlineVerbatim = /\\verb\*?(.)/g;
  let match: RegExpExecArray | null;
  while ((match = inlineVerbatim.exec(source))) {
    const delimiter = match[1];
    const end = source.indexOf(delimiter, inlineVerbatim.lastIndex);
    if (end < 0) continue;
    for (let index = match.index; index <= end; index += 1) {
      if (characters[index] !== "\n" && characters[index] !== "\r") characters[index] = " ";
    }
    inlineVerbatim.lastIndex = end + 1;
  }
  return characters.join("");
}

function skipWhitespace(source: string, offset: number): number {
  let index = offset;
  while (index < source.length && /\s/.test(source[index])) index += 1;
  return index;
}

function readBraceGroup(source: string, offset: number): { content: string; end: number } | null {
  if (source[offset] !== "{") return null;
  let depth = 1;
  for (let index = offset + 1; index < source.length; index += 1) {
    if (source[index] === "\\") {
      index += 1;
      continue;
    }
    if (source[index] === "{") depth += 1;
    else if (source[index] === "}") {
      depth -= 1;
      if (depth === 0) return { content: source.slice(offset + 1, index), end: index + 1 };
    }
  }
  return null;
}

function readShortTitle(source: string, offset: number): { content: string; end: number } | null {
  if (source[offset] !== "[") return null;
  let bracketDepth = 1;
  let braceDepth = 0;
  for (let index = offset + 1; index < source.length; index += 1) {
    if (source[index] === "\\") {
      index += 1;
      continue;
    }
    if (source[index] === "{") braceDepth += 1;
    else if (source[index] === "}") braceDepth = Math.max(0, braceDepth - 1);
    else if (braceDepth === 0 && source[index] === "[") bracketDepth += 1;
    else if (braceDepth === 0 && source[index] === "]") {
      bracketDepth -= 1;
      if (bracketDepth === 0) return { content: source.slice(offset + 1, index), end: index + 1 };
    }
  }
  return null;
}

function plainTitle(source: string): string {
  return source
    .replace(/\\(LaTeX|TeX)\b/g, "$1")
    .replace(/\\(?:textit|textbf|textsf|textrm|texttt|textsc|emph|underline|MakeUppercase|MakeLowercase|mathrm|mathbf|operatorname)\*?(?=\s*\{)/g, "")
    .replace(/\\([%&#_$])/g, "$1")
    .replace(/\\[A-Za-z@]+\*?/g, " ")
    .replace(/\\(.)/g, "$1")
    .replace(/[{}$]/g, "")
    .replace(/~/g, " ")
    .replace(/--/g, "–")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseLatexOutline(source: string): LatexOutlineHeading[] {
  const visibleSource = maskVerbatim(maskComments(source));
  const rawHeadings: Array<Omit<LatexOutlineHeading, "depth"> & { level: number }> = [];
  let match: RegExpExecArray | null;

  while ((match = SECTION_COMMAND.exec(visibleSource))) {
    const offset = match.index;
    if (isEscaped(visibleSource, offset)) continue;

    let cursor = skipWhitespace(visibleSource, SECTION_COMMAND.lastIndex);
    let shortTitle: { content: string; end: number } | null = null;
    if (visibleSource[cursor] === "[") {
      shortTitle = readShortTitle(visibleSource, cursor);
      if (!shortTitle) continue;
      cursor = skipWhitespace(visibleSource, shortTitle.end);
    }

    const longTitle = readBraceGroup(visibleSource, cursor);
    if (!longTitle) continue;
    const title = plainTitle(shortTitle?.content ?? longTitle.content);
    if (!title) continue;

    rawHeadings.push({
      command: match[1],
      level: SECTION_LEVELS[match[1]],
      offset,
      title,
    });
  }

  if (rawHeadings.length === 0) return [];
  const firstLevel = Math.min(...rawHeadings.map((heading) => heading.level));
  return rawHeadings.map(({ level, ...heading }) => ({ ...heading, depth: level - firstLevel }));
}
