import { detectEngine, SiglumCompiler, resolveRuntime } from "@siglum/engine";
import type { CompileResult } from "@siglum/engine/compiler";
import type { LatexProjectFiles } from "./document-model";

export type LatexCompileOutput = {
  result: CompileResult;
  messages: string[];
};

type ProgressHandler = (stage: string, detail: string) => void;

function prepareProject(source: string, projectFiles: LatexProjectFiles) {
  const additionalFiles: Record<string, string> = {};
  const files: Record<string, string | Uint8Array> = Object.fromEntries(
    Object.entries(projectFiles).map(([path, file]) => [path, file.data]),
  );
  const mainSource = source.replace(
    /\\begin\{filecontents\*?\}\{([^}]+\.bib)\}([\s\S]*?)\\end\{filecontents\*?\}/gi,
    (_environment, fileName: string, content: string) => {
      if (!(fileName in files)) additionalFiles[fileName] = content.replace(/^\r?\n/, "");
      return "";
    },
  );
  return { mainSource, additionalFiles: { ...additionalFiles, ...files } };
}

function addCachedPackageAliases(engine: SiglumCompiler, projectFiles: Record<string, string | Uint8Array>) {
  const aliases = { ...projectFiles };
  const cachedFiles = engine.ctanFetcher.getCachedFiles();
  const packageFilePattern = /\.(?:sty|cls|bst|cfg|def|fd|tex|bib)$/i;
  for (const [path, content] of Object.entries(cachedFiles)) {
    const fileName = path.split(/[\\/]/).at(-1);
    if (fileName && packageFilePattern.test(fileName) && !(fileName in aliases)) aliases[fileName] = content;
  }
  return aliases;
}

export class LatexWorkspace {
  private compiler: SiglumCompiler | null = null;
  private compilerPromise: Promise<SiglumCompiler> | null = null;
  private readonly workerUrl: string;
  private compilerMessages: string[] = [];
  private progressHandler: ProgressHandler | null = null;

  constructor(workerUrl: string) {
    this.workerUrl = workerUrl;
  }

  async compile(source: string, mainFile: string, projectFiles: LatexProjectFiles, onProgress: ProgressHandler): Promise<LatexCompileOutput> {
    this.compilerMessages = [];
    this.progressHandler = onProgress;
    try {
      const engine = await this.getCompiler();
      const project = prepareProject(source, projectFiles);
      const compileOptions = {
        engine: detectEngine(source),
        mainFile,
        additionalFiles: project.additionalFiles,
      };
      const retryMessages: string[] = [];
      let result = await engine.compile(project.mainSource, compileOptions);
      for (let attempt = 0; !result.success && attempt < 2; attempt += 1) {
        const missingPackage = /(?:LaTeX Error: File .* not found|File .* not found|I can't find file)/i.test(`${result.error}\n${result.log ?? ""}`);
        if (!missingPackage) break;
        const additionalFiles = addCachedPackageAliases(engine, project.additionalFiles);
        if (Object.keys(additionalFiles).length === Object.keys(project.additionalFiles).length) break;
        retryMessages.push(`Retrying with ${Object.keys(additionalFiles).length - Object.keys(project.additionalFiles).length} cached package files available to the document.`);
        result = await engine.compile(project.mainSource, { ...compileOptions, additionalFiles });
      }
      return { result, messages: [...this.compilerMessages, ...retryMessages] };
    } finally {
      this.progressHandler = null;
    }
  }

  private async getCompiler(): Promise<SiglumCompiler> {
    if (this.compiler) return this.compiler;
    if (this.compilerPromise) return this.compilerPromise;

    this.compilerPromise = (async () => {
      const runtime = await resolveRuntime();
      const compiler = new SiglumCompiler({
        ...runtime,
        workerUrl: this.workerUrl,
        verbose: false,
        onLog: (message) => {
          this.compilerMessages.push(message);
          if (this.compilerMessages.length > 200) this.compilerMessages.shift();
        },
        onProgress: (stage, detail) => this.progressHandler?.(stage, detail),
      });
      try {
        await compiler.init();
        this.compiler = compiler;
        return compiler;
      } catch (error) {
        compiler.terminate();
        throw error;
      }
    })().catch((error: unknown) => {
      this.compilerPromise = null;
      throw error;
    });
    return this.compilerPromise;
  }
}
