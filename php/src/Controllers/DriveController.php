<?php
declare(strict_types=1);

namespace BlackMusic\Controllers;

use BlackMusic\Http\HttpException;
use BlackMusic\Http\Request;
use BlackMusic\Http\Response;
use BlackMusic\Services\DriveService;
use BlackMusic\Services\OwnerAuthService;
use BlackMusic\Services\SettingsService;
use BlackMusic\Services\SyncService;

final class DriveController
{
    public function __construct(
        private readonly DriveService $drive,
        private readonly SettingsService $settings,
        private readonly SyncService $sync,
        private readonly OwnerAuthService $ownerAuth,
    ) {}

    public function folders(Request $request): Response
    {
        $this->ownerAuth->releaseSessionLock();

        $rawParentId = $request->queryParam('parentId');
        $parentId = ($rawParentId !== null && trim($rawParentId) !== '') ? trim($rawParentId) : null;
        $q = $request->queryParam('q');
        $pageToken = $request->queryParam('pageToken');

        $result = $this->drive->listFolders($parentId, $q, $pageToken);
        return Response::json($result);
    }

    public function selectFolder(Request $request): Response
    {
        $body = $request->json();
        $folderIdRaw = $body['folderId'] ?? null;
        $folderNameRaw = $body['folderName'] ?? null;

        if (!is_string($folderIdRaw) || !DriveService::isValidFolderId(trim($folderIdRaw))) {
            throw new HttpException(400, 'INVALID_FOLDER_ID', 'Invalid Google Drive folderId');
        }
        if (!is_string($folderNameRaw)) {
            throw new HttpException(400, 'INVALID_FOLDER_NAME', 'folderName must be a string');
        }

        $folderId = trim($folderIdRaw);
        $folderName = trim($folderNameRaw);
        if ($folderName === '' || mb_strlen($folderName, 'UTF-8') > 255) {
            throw new HttpException(400, 'INVALID_FOLDER_NAME', 'folderName must be between 1 and 255 characters');
        }

        $this->settings->set('selected_folder_id', $folderId);
        $this->settings->set('selected_folder_name', $folderName);

        return Response::json([
            'selectedFolder' => [
                'id' => $folderId,
                'name' => $folderName,
            ],
        ]);
    }

    public function sync(Request $request): Response
    {
        // Release exclusive session lock immediately before long-running synchronous Drive sync (T6)
        $this->ownerAuth->releaseSessionLock();

        $status = $this->sync->runSync();
        return Response::json($status, ($status['status'] ?? '') === 'syncing' ? 202 : 200);
    }

    public function syncStatus(Request $request): Response
    {
        return Response::json($this->sync->getStatus());
    }

    public function cancelSync(Request $request): Response
    {
        $this->ownerAuth->releaseSessionLock();
        return Response::json($this->sync->requestCancel());
    }
}
