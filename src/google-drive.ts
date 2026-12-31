import { LATEX_PROPERTY_VALUE, MARKDOWN_PROPERTY_VALUE, type DocumentDefinition, type DriveFile } from "./document-model";

export type GoogleDriveConfig = {
  appFolderName: string;
  folderMimeType: string;
  workspacePropertyKey: string;
  workspacePropertyValue: string;
  folderIdProperty: string;
  appPropertyKey: string;
  documentKeyProperty: string;
};

export class DriveAuthExpiredError extends Error {
  constructor() {
    super("Drive access expired. Connect Drive again to continue syncing.");
    this.name = "DriveAuthExpiredError";
  }
}

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const FILE_FIELDS = "id,name,mimeType,modifiedTime,version,webViewLink,parents,appProperties";

export class GoogleDriveClient {
  constructor(
    private readonly getAccessToken: () => string | null,
    private readonly onAuthExpired: () => void,
    private readonly config: GoogleDriveConfig,
  ) {}

  async findWorkspaceFolder(): Promise<DriveFile | null> {
    const { appFolderName, folderMimeType, workspacePropertyKey, workspacePropertyValue } = this.config;
    const query = `name='${appFolderName}' and mimeType='${folderMimeType}' and appProperties has { key='${workspacePropertyKey}' and value='${workspacePropertyValue}' } and trashed=false`;
    const params = new URLSearchParams({
      q: query,
      pageSize: "5",
      orderBy: "modifiedTime desc",
      fields: `files(${FILE_FIELDS})`,
    });
    const result = await this.request<{ files?: DriveFile[] }>(`/files?${params}`);
    return result.files?.[0] ?? null;
  }

  async ensureWorkspaceFolder(): Promise<DriveFile> {
    const found = await this.findWorkspaceFolder();
    if (found) return found;
    const metadata = {
      name: this.config.appFolderName,
      mimeType: this.config.folderMimeType,
      appProperties: { [this.config.workspacePropertyKey]: this.config.workspacePropertyValue },
    };
    const params = new URLSearchParams({ fields: FILE_FIELDS });
    return this.request<DriveFile>(`/files?${params}`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify(metadata),
    });
  }

  async findDocument(document: DocumentDefinition): Promise<DriveFile | null> {
    const query = `appProperties has { key='${this.config.documentKeyProperty}' and value='${document.key}' } and trashed=false`;
    const params = new URLSearchParams({
      q: query,
      pageSize: "5",
      orderBy: "modifiedTime desc",
      fields: `files(${FILE_FIELDS})`,
    });
    const exactMatch = await this.request<{ files?: DriveFile[] }>(`/files?${params}`);
    if (exactMatch.files?.[0]) return exactMatch.files[0];

    if (document.key !== "markdown-sync-test" && document.key !== "research-paper") return null;
    const legacyQuery = `name='${document.fileName}' and mimeType='${document.mimeType}' and appProperties has { key='${this.config.appPropertyKey}' and value='${document.propertyValue}' } and trashed=false`;
    const legacyParams = new URLSearchParams({
      q: legacyQuery,
      pageSize: "5",
      orderBy: "modifiedTime desc",
      fields: `files(${FILE_FIELDS})`,
    });
    const legacyMatch = await this.request<{ files?: DriveFile[] }>(`/files?${legacyParams}`);
    return legacyMatch.files?.[0] ?? null;
  }

  async listDocuments(): Promise<DriveFile[]> {
    const files = new Map<string, DriveFile>();
    for (const propertyValue of [MARKDOWN_PROPERTY_VALUE, LATEX_PROPERTY_VALUE]) {
      let pageToken: string | undefined;
      do {
        const params = new URLSearchParams({
          q: `appProperties has { key='${this.config.appPropertyKey}' and value='${propertyValue}' } and trashed=false`,
          pageSize: "1000",
          orderBy: "modifiedTime desc",
          fields: `nextPageToken,files(${FILE_FIELDS})`,
        });
        if (pageToken) params.set("pageToken", pageToken);
        const result = await this.request<{ files?: DriveFile[]; nextPageToken?: string }>(`/files?${params}`);
        for (const file of result.files ?? []) files.set(file.id, file);
        pageToken = result.nextPageToken;
      } while (pageToken);
    }
    return [...files.values()];
  }

  async assignToFolder(file: DriveFile, folder: DriveFile): Promise<DriveFile> {
    const params = new URLSearchParams({ fields: FILE_FIELDS });
    if (!file.parents?.includes(folder.id)) {
      params.set("addParents", folder.id);
      if (file.parents?.length) params.set("removeParents", file.parents.join(","));
    }
    const appProperties = { ...file.appProperties, [this.config.folderIdProperty]: folder.id };
    return this.request<DriveFile>(`/files/${encodeURIComponent(file.id)}?${params}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify({ appProperties }),
    });
  }

  async getFile(fileId: string): Promise<DriveFile> {
    const params = new URLSearchParams({ fields: FILE_FIELDS });
    return this.request<DriveFile>(`/files/${encodeURIComponent(fileId)}?${params}`);
  }

  async renameFile(fileId: string, name: string): Promise<DriveFile> {
    const params = new URLSearchParams({ fields: FILE_FIELDS });
    return this.request<DriveFile>(`/files/${encodeURIComponent(fileId)}?${params}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify({ name }),
    });
  }

  async getFolder(folderId: string): Promise<DriveFile> {
    const folder = await this.getFile(folderId);
    if (folder.mimeType !== this.config.folderMimeType) {
      throw new Error("The selected Google Drive folder is no longer available.");
    }
    return folder;
  }

  async readContent(fileId: string): Promise<string> {
    const response = await this.fetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`);
    if (!response.ok) throw new Error(`Could not download the Drive file (${response.status}).`);
    return response.text();
  }

  async createDocument(document: DocumentDefinition, fileName: string, content: string, folder: DriveFile): Promise<DriveFile> {
    const boundary = `paper_anywhere_${crypto.randomUUID().replaceAll("-", "")}`;
    const metadata = {
      name: fileName,
      mimeType: document.mimeType,
      parents: [folder.id],
      description: `${document.title} created by Paper Anywhere.`,
      appProperties: {
        [this.config.appPropertyKey]: document.propertyValue,
        [this.config.folderIdProperty]: folder.id,
        [this.config.documentKeyProperty]: document.key,
      },
    };
    const body = [
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
      `--${boundary}\r\nContent-Type: ${document.mimeType}; charset=UTF-8\r\n\r\n${content}\r\n`,
      `--${boundary}--`,
    ].join("");
    const params = new URLSearchParams({
      uploadType: "multipart",
      fields: "id,name,mimeType,modifiedTime,version,webViewLink",
    });
    return this.request<DriveFile>(`/files?${params}`, {
      method: "POST",
      upload: true,
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body,
    });
  }

  async updateDocument(fileId: string, content: string, mimeType: string): Promise<DriveFile> {
    await this.request<DriveFile>(`/files/${encodeURIComponent(fileId)}?uploadType=media`, {
      method: "PATCH",
      upload: true,
      headers: { "Content-Type": `${mimeType}; charset=UTF-8` },
      body: content,
    });
    return this.getFile(fileId);
  }

  private async fetch(url: string, init: RequestInit = {}): Promise<Response> {
    const token = this.getAccessToken();
    if (!token) throw new Error("Connect Google Drive to sync this file.");
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    const response = await window.fetch(url, { ...init, headers });
    if (response.status === 401) {
      this.onAuthExpired();
      throw new DriveAuthExpiredError();
    }
    return response;
  }

  private async request<T>(path: string, init: RequestInit & { upload?: boolean } = {}): Promise<T> {
    const url = `${init.upload ? DRIVE_UPLOAD_API : DRIVE_API}${path}`;
    const { upload: _upload, ...requestInit } = init;
    const response = await this.fetch(url, requestInit);
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { error?: { message?: string } } | null;
      throw new Error(body?.error?.message ?? `Google Drive returned ${response.status}.`);
    }
    return response.json() as Promise<T>;
  }
}
