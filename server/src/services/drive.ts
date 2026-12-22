import { AppError } from '../middleware/error.js';
import { safeLog } from '../middleware/security.js';
import { DRIVE_ID_REGEX, type DriveFolder } from '../types.js';
import type { OAuthService } from './oauth.js';

const GOOGLE_DRIVE_FILES_ENDPOINT = 'https://www.googleapis.com/drive/v3/files';
const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';

export interface DriveFileEntry {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  md5Checksum?: string;
  parents?: string[];
}

interface DriveFilesListResponse {
  nextPageToken?: string;
  files?: DriveFileEntry[];
}

export function isValidDriveId(id: string): boolean {
  return DRIVE_ID_REGEX.test(id);
}

export function isValidFolderId(id: string): boolean {
  return id === 'root' || DRIVE_ID_REGEX.test(id);
}

/**
 * Defense-in-depth escaping for values placed inside single-quoted Google Drive API q clauses.
 */
export function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export class DriveService {
  private readonly oauth: OAuthService;

  constructor(oauth: OAuthService) {
    this.oauth = oauth;
  }

  private async fetchDriveJson<T>(url: URL, signal?: AbortSignal): Promise<T> {
    let token = await this.oauth.getValidAccessToken(false);
    let res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      signal,
    });

    if (res.status === 401) {
      token = await this.oauth.getValidAccessToken(true);
      res = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
        signal,
      });
    }

    if (res.status === 401) {
      throw new AppError(401, 'DRIVE_UNAUTHORIZED', 'Google Drive authentication expired');
    }
    if (res.status === 403) {
      throw new AppError(403, 'DRIVE_FORBIDDEN', 'Google Drive denied access to this resource');
    }
    if (res.status === 404) {
      throw new AppError(404, 'DRIVE_NOT_FOUND', 'Requested Google Drive folder or file not found');
    }
    if (!res.ok) {
      safeLog('warn', 'Google Drive API request failed', { status: res.status });
      throw new AppError(502, 'DRIVE_API_ERROR', 'Google Drive API returned an error');
    }

    return (await res.json()) as T;
  }

  public async listFolders(options: {
    parentId?: string;
    q?: string;
    pageToken?: string;
  }): Promise<{ folders: DriveFolder[]; nextPageToken: string | null }> {
    const search = options.q?.trim() ?? '';
    if (search.length > 100) {
      throw new AppError(400, 'INVALID_QUERY', 'Folder search query must be <= 100 characters');
    }

    const rawParentId = options.parentId?.trim() ?? '';
    const effectiveParentId = rawParentId !== '' ? rawParentId : search === '' ? 'root' : null;

    if (effectiveParentId !== null && !isValidFolderId(effectiveParentId)) {
      throw new AppError(400, 'INVALID_FOLDER_ID', 'Invalid Google Drive folder ID');
    }

    const clauses = [
      `mimeType = '${FOLDER_MIME_TYPE}'`,
      'trashed = false',
    ];

    if (effectiveParentId !== null) {
      clauses.unshift(`'${escapeDriveQueryValue(effectiveParentId)}' in parents`);
    }

    if (search.length > 0) {
      clauses.push(`name contains '${escapeDriveQueryValue(search)}'`);
    }

    const url = new URL(GOOGLE_DRIVE_FILES_ENDPOINT);
    url.searchParams.set('q', clauses.join(' and '));
    url.searchParams.set('fields', 'nextPageToken,files(id,name,parents,modifiedTime)');
    url.searchParams.set('orderBy', 'name');
    url.searchParams.set('pageSize', '100');
    url.searchParams.set('supportsAllDrives', 'true');
    url.searchParams.set('includeItemsFromAllDrives', 'true');

    if (options.pageToken) {
      if (options.pageToken.length > 512) {
        throw new AppError(400, 'INVALID_PAGE_TOKEN', 'Invalid pageToken');
      }
      url.searchParams.set('pageToken', options.pageToken);
    }

    const data = await this.fetchDriveJson<DriveFilesListResponse>(url);
    const folders: DriveFolder[] = (data.files ?? [])
      .filter((f) => isValidDriveId(f.id))
      .map((f) => ({
        id: f.id,
        name: f.name,
        parentId: f.parents?.[0] ?? effectiveParentId ?? null,
        modifiedTime: f.modifiedTime ?? null,
      }));

    return {
      folders,
      nextPageToken: data.nextPageToken ?? null,
    };
  }

  public async listFolderChildren(
    folderId: string,
    pageToken?: string
  ): Promise<{ files: DriveFileEntry[]; nextPageToken: string | null }> {
    if (!isValidFolderId(folderId)) {
      throw new AppError(400, 'INVALID_FOLDER_ID', 'Invalid Google Drive folder ID');
    }

    const escapedId = escapeDriveQueryValue(folderId);
    const url = new URL(GOOGLE_DRIVE_FILES_ENDPOINT);
    url.searchParams.set('q', `'${escapedId}' in parents and trashed = false`);
    url.searchParams.set(
      'fields',
      'nextPageToken,files(id,name,mimeType,size,modifiedTime,md5Checksum,parents)'
    );
    url.searchParams.set('pageSize', '200');
    url.searchParams.set('supportsAllDrives', 'true');
    url.searchParams.set('includeItemsFromAllDrives', 'true');

    if (pageToken) {
      url.searchParams.set('pageToken', pageToken);
    }

    const data = await this.fetchDriveJson<DriveFilesListResponse>(url);
    return {
      files: data.files ?? [],
      nextPageToken: data.nextPageToken ?? null,
    };
  }

  /**
   * Hardcoded Google Drive v3 media URL stream fetch with AbortController support.
   */
  public async fetchAudioStream(
    fileId: string,
    rangeHeader: string | undefined,
    signal: AbortSignal,
    forceRefresh = false
  ): Promise<Response> {
    if (!isValidDriveId(fileId)) {
      throw new AppError(400, 'INVALID_TRACK_ID', 'Invalid Google Drive file ID');
    }

    const accessToken = await this.oauth.getValidAccessToken(forceRefresh);
    const upstreamUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;

    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
    };
    if (rangeHeader) {
      headers.Range = rangeHeader;
    }

    return fetch(upstreamUrl, {
      method: 'GET',
      headers,
      signal,
    });
  }
}
