<?php
declare(strict_types=1);

namespace BlackMusic\Controllers;

use BlackMusic\Http\HttpException;
use BlackMusic\Http\Request;
use BlackMusic\Http\Response;
use BlackMusic\Services\LibraryService;

final class HistoryController
{
    public function __construct(
        private readonly LibraryService $library,
    ) {}

    public function list(Request $request): Response
    {
        $limitParam = $request->queryParam('limit');
        $limit = 50;
        if ($limitParam !== null && trim($limitParam) !== '') {
            if (!is_numeric($limitParam) || (int) $limitParam < 1) {
                throw new HttpException(400, 'INVALID_QUERY', 'limit must be a positive integer');
            }
            $limit = (int) $limitParam;
        }

        $dedupeParam = $request->queryParam('dedupe') ?? 'true';
        $dedupe = $dedupeParam !== 'false' && $dedupeParam !== '0';

        $items = $this->library->getHistory($limit, $dedupe);
        return Response::json(['items' => $items]);
    }
}
