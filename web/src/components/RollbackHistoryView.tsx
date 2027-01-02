import { useEffect, useMemo, useState } from 'react';
import { formatDateTime, formatTime, useLocale } from '../lib/i18n';
import { downloadCsv, formatMoney } from '../lib/priceEngine';
import { fetchProductHistory } from '../lib/storeClient';
import type {
  JobRuleConfig,
  PlanLimits,
  PriceJob,
  ProductHistoryEntry,
  ProductVariant,
} from '../types';
import { ConfirmModal } from './ConfirmModal';
import { PolarisBanner, PolarisSearchField, ProductThumb } from './PolarisPrimitives';

interface Props {
  jobs: PriceJob[];
  variants: ProductVariant[];
  currencyCode: string;
  limits: PlanLimits;
  monthlyRevertCount: number;
  busy: boolean;
  onRevert: (jobId: string) => Promise<void>;
  onLoadJobDetail: (
    jobId: string,
    opts?: number | { limit?: number; offset?: number; all?: boolean },
  ) => Promise<PriceJob | null>;
  onLoadJobConfig?: (source: {
    kind: PriceJob['kind'];
    title?: string;
    config?: JobRuleConfig;
  }) => void;
  onOpenPlans: () => void;
}

interface GroupedProductHistory {
  productId: string;
  productTitle: string;
  imageUrl: string | null;
  entries: ProductHistoryEntry[];
}

export function RollbackHistoryView({
  jobs,
  variants,
  currencyCode,
  limits,
  monthlyRevertCount,
  busy,
  onRevert,
  onLoadJobDetail,
  onLoadJobConfig,
  onOpenPlans,
}: Props) {
  const revertLimit = limits.maxMonthlyReverts;
  const revertQuotaExhausted = revertLimit !== null && monthlyRevertCount >= revertLimit;
  const { lang, intlLocale, t } = useLocale();
  const SNAPSHOT_PAGE_SIZE = 50;

  const [viewMode, setViewMode] = useState<'by_job' | 'by_product'>('by_job');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detailsById, setDetailsById] = useState<Record<string, PriceJob>>({});
  const [visibleRowsById, setVisibleRowsById] = useState<Record<string, number>>({});
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [loadingMoreId, setLoadingMoreId] = useState<string | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [errorById, setErrorById] = useState<Record<string, string>>({});
  const [pendingRevertJob, setPendingRevertJob] = useState<PriceJob | null>(null);

  // Product-level history state
  const [productQuery, setProductQuery] = useState('');
  const [productEntries, setProductEntries] = useState<ProductHistoryEntry[]>([]);
  const [productLoading, setProductLoading] = useState(false);
  const [productError, setProductError] = useState<string | null>(null);
  const [productReloadTick, setProductReloadTick] = useState(0);

  const { imageByVariantId, imageByProductId } = useMemo(() => {
    const byVariant = new Map<string, string | null>();
    const byProduct = new Map<string, string | null>();
    for (const v of variants) {
      byVariant.set(v.id, v.imageUrl ?? null);
      if (!byProduct.has(v.productId) || v.imageUrl) {
        byProduct.set(v.productId, v.imageUrl ?? null);
      }
    }
    return { imageByVariantId: byVariant, imageByProductId: byProduct };
  }, [variants]);

  useEffect(() => {
    if (viewMode !== 'by_product') return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setProductLoading(true);
      setProductError(null);
      void fetchProductHistory({ q: productQuery.trim() || undefined, limit: 80 })
        .then((res) => {
          if (!cancelled) setProductEntries(res.entries);
        })
        .catch((err: Error) => {
          if (!cancelled) setProductError(err.message);
        })
        .finally(() => {
          if (!cancelled) setProductLoading(false);
        });
    }, productQuery.trim() ? 150 : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [viewMode, productQuery, jobs, productReloadTick]);

  const groupedProducts = useMemo<GroupedProductHistory[]>(() => {
    const map = new Map<string, GroupedProductHistory>();
    for (const entry of productEntries) {
      let group = map.get(entry.productId);
      if (!group) {
        group = {
          productId: entry.productId,
          productTitle: entry.productTitle,
          imageUrl:
            imageByVariantId.get(entry.variantId) ??
            imageByProductId.get(entry.productId) ??
            null,
          entries: [],
        };
        map.set(entry.productId, group);
      }
      group.entries.push(entry);
    }
    return Array.from(map.values());
  }, [productEntries, imageByVariantId, imageByProductId]);

  async function handleExportSnapshotCsv(
    job: PriceJob,
    previewSnapshots: PriceJob['snapshots'],
    currency: string,
  ) {
    let snapshots = previewSnapshots;
    if (job.snapshotCount > previewSnapshots.length) {
      setExportingId(job.id);
      setErrorById((prev) => {
        const next = { ...prev };
        delete next[job.id];
        return next;
      });
      try {
        const fullDetail = await onLoadJobDetail(job.id, { all: true });
        if (!fullDetail || fullDetail.snapshots.length === 0) {
          setErrorById((prev) => ({
            ...prev,
            [job.id]: t(
              'Unable to load full snapshot rows for CSV export.',
              'CSV 내보내기용 전체 스냅샷을 불러올 수 없습니다.',
            ),
          }));
          return;
        }
        setDetailsById((prev) => ({ ...prev, [job.id]: fullDetail }));
        snapshots = fullDetail.snapshots;
      } catch (err) {
        setErrorById((prev) => ({
          ...prev,
          [job.id]: t(
            `Unable to export full snapshot CSV: ${(err as Error).message}`,
            `전체 스냅샷 CSV를 내보낼 수 없습니다: ${(err as Error).message}`,
          ),
        }));
        return;
      } finally {
        setExportingId((current) => (current === job.id ? null : current));
      }
    }
    const safeSlug = job.id.replace(/[^a-zA-Z0-9_-]/g, '');
    if (job.kind === 'catalog') {
      downloadCsv(
        `inkbevel-snapshot-${safeSlug}.csv`,
        [
          'Product',
          'Prev Title',
          'Applied Title',
          'Prev Status',
          'Applied Status',
          'Prev Vendor',
          'Applied Vendor',
          'Prev Product Type',
          'Applied Product Type',
        ],
        snapshots.map((s) => [
          s.productTitle,
          s.prevTitle ?? s.productTitle,
          s.newTitle ?? s.productTitle,
          s.prevStatus ?? '',
          s.newStatus ?? '',
          s.prevVendor ?? '',
          s.newVendor ?? '',
          s.prevProductType ?? '',
          s.newProductType ?? '',
        ]),
      );
      return;
    }
    if (job.kind === 'inventory') {
      downloadCsv(
        `inkbevel-snapshot-${safeSlug}.csv`,
        ['Product', 'Variant', 'Location', 'Prev Quantity', 'Applied Quantity'],
        snapshots.map((s) => [
          s.productTitle,
          s.variantTitle,
          s.locationName ?? s.locationId ?? '',
          s.prevInventory ?? '',
          s.newInventory ?? '',
        ]),
      );
      return;
    }
    if (job.kind === 'tags') {
      downloadCsv(
        `inkbevel-snapshot-${safeSlug}.csv`,
        ['Product', 'Variant', 'Previous Tags', 'Applied Tags'],
        snapshots.map((s) => [
          s.productTitle,
          s.variantTitle,
          s.prevTags.join('; '),
          s.newTags.join('; '),
        ]),
      );
      return;
    }
    if (job.kind === 'market_price') {
      downloadCsv(
        `inkbevel-snapshot-${safeSlug}.csv`,
        [
          'Product',
          'Variant',
          'Currency',
          'Prev Price',
          'Applied Price',
          'Prev Compare-At',
          'Applied Compare-At',
          'Prev Mode',
          'Applied Mode',
        ],
        snapshots.map((s) => [
          s.productTitle,
          s.variantTitle,
          currency,
          s.prevPrice,
          s.newPrice,
          s.prevCompareAt ?? '',
          s.newCompareAt ?? '',
          s.prevMarketFixed ? 'FIXED' : 'AUTO',
          s.newMarketFixed ? 'FIXED' : 'AUTO',
        ]),
      );
      return;
    }
    downloadCsv(
      `inkbevel-snapshot-${safeSlug}.csv`,
      [
        'Product',
        'Variant',
        'Currency',
        'Prev Price',
        'Applied Price',
        'Prev Compare-At',
        'Applied Compare-At',
        'Prev Cost',
        'Applied Cost',
        'Guardrail',
      ],
      snapshots.map((s) => [
        s.productTitle,
        s.variantTitle,
        currency,
        s.prevPrice,
        s.newPrice,
        s.prevCompareAt ?? '',
        s.newCompareAt ?? '',
        s.prevCost ?? '',
        s.newCost ?? '',
        s.guardrail ?? '',
      ]),
    );
  }

  async function loadDetail(job: PriceJob) {
    setLoadingId(job.id);
    setErrorById((prev) => {
      const next = { ...prev };
      delete next[job.id];
      return next;
    });
    try {
      const detail = await onLoadJobDetail(job.id, { limit: SNAPSHOT_PAGE_SIZE, offset: 0 });
      if (detail) {
        setDetailsById((prev) => ({ ...prev, [job.id]: detail }));
      } else {
        setErrorById((prev) => ({
          ...prev,
          [job.id]: t(
            'Snapshot details could not be found for this job.',
            '이 작업의 스냅샷 상세 내역을 찾을 수 없습니다.',
          ),
        }));
      }
    } catch (err) {
      setErrorById((prev) => ({
        ...prev,
        [job.id]: t(
          `Unable to load snapshot preview: ${(err as Error).message}`,
          `스냅샷 미리보기를 불러올 수 없습니다: ${(err as Error).message}`,
        ),
      }));
    } finally {
      setLoadingId((current) => (current === job.id ? null : current));
    }
  }

  async function handleShowMoreRows(
    job: PriceJob,
    currentLoadedCount: number,
    currentVisibleLimit: number,
  ) {
    const nextLimit = currentVisibleLimit + SNAPSHOT_PAGE_SIZE;
    if (currentLoadedCount >= nextLimit || currentLoadedCount >= job.snapshotCount) {
      setVisibleRowsById((prev) => ({ ...prev, [job.id]: nextLimit }));
      return;
    }
    setLoadingMoreId(job.id);
    try {
      const existing = detailsById[job.id] ?? job;
      const page = await onLoadJobDetail(job.id, {
        limit: SNAPSHOT_PAGE_SIZE,
        offset: currentLoadedCount,
      });
      if (page) {
        const serverIgnoredOffset =
          currentLoadedCount > 0 &&
          page.snapshots.length > 0 &&
          existing.snapshots[0]?.variantId === page.snapshots[0]?.variantId;
        if (serverIgnoredOffset) {
          const full = await onLoadJobDetail(job.id, { all: true });
          if (full) setDetailsById((prev) => ({ ...prev, [job.id]: full }));
        } else {
          setDetailsById((prev) => ({
            ...prev,
            [job.id]: {
              ...page,
              snapshots: [...existing.snapshots, ...page.snapshots],
            },
          }));
        }
      }
      setVisibleRowsById((prev) => ({ ...prev, [job.id]: nextLimit }));
    } catch (err) {
      setErrorById((prev) => ({
        ...prev,
        [job.id]: t(
          `Unable to load snapshot preview: ${(err as Error).message}`,
          `스냅샷 미리보기를 불러올 수 없습니다: ${(err as Error).message}`,
        ),
      }));
    } finally {
      setLoadingMoreId((current) => (current === job.id ? null : current));
    }
  }

  function handleToggleInspect(job: PriceJob) {
    if (expandedId === job.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(job.id);
    if (!job.hasSnapshot) return;
    if (detailsById[job.id]) return;
    if (job.snapshots.length > 0) {
      setDetailsById((prev) => ({ ...prev, [job.id]: job }));
      return;
    }
    void loadDetail(job);
  }

  return (
    <s-section accessibilityLabel={t('Rollback and job history', '복원 및 작업 이력')}>
      <s-stack direction="block" gap="base">
        <div className="table-toolbar-row">
          <s-stack direction="inline" gap="small" alignItems="center">
            <s-stack direction="inline" gap="small-200" alignItems="center">
              <s-press-button
                data-history-view="by_job"
                variant="secondary"
                pressed={viewMode === 'by_job' || undefined}
                onClick={() => setViewMode('by_job')}
              >
                {t('By job', '작업별')}
              </s-press-button>
              <s-press-button
                data-history-view="by_product"
                variant="secondary"
                pressed={viewMode === 'by_product' || undefined}
                onClick={() => setViewMode('by_product')}
              >
                {t('By product', '상품별')}
              </s-press-button>
            </s-stack>

            <s-text color="subdued">
              {viewMode === 'by_job'
                ? t(
                    'Every price change, flash sale, and tag edit writes a pre-change snapshot',
                    '모든 가격 변경, 타임세일, 태그 수정 전 원본 스냅샷이 자동 기록됩니다',
                  )
                : t(
                    'Inspect reverse-chronological price & tag changes per product',
                    '상품별 가격·태그 변경 이력을 최신순으로 조회합니다',
                  )}
            </s-text>
          </s-stack>

          <s-stack direction="inline" gap="small-200" alignItems="center">
            {revertLimit !== null && (
              <s-badge tone={revertQuotaExhausted ? 'warning' : 'success'}>
                {t(
                  `Free rollbacks: ${Math.min(monthlyRevertCount, revertLimit)}/${revertLimit} this month`,
                  `무료 복원: 이번 달 ${Math.min(monthlyRevertCount, revertLimit)}/${revertLimit}회`,
                )}
              </s-badge>
            )}
            <s-badge tone="info">{t(`${jobs.length} jobs`, `총 ${jobs.length}건`)}</s-badge>
          </s-stack>
        </div>

        <s-divider />

        {revertQuotaExhausted && (
          <div className="ink-rollback-lock-banner">
            <PolarisBanner
              tone="warning"
              action={{
                content: t('Upgrade to Growth', 'Growth로 업그레이드'),
                onAction: onOpenPlans,
              }}
            >
              <s-paragraph>
                {t(
                  `Monthly free rollback used (${monthlyRevertCount}/${revertLimit}) — Upgrade to Growth ($9.99/mo) for unlimited rollbacks & 30-day retention`,
                  `월간 무료 복원 한도 사용 완료 (${monthlyRevertCount}/${revertLimit}) — Growth ($9.99/월) 업그레이드 시 무제한 복원 및 30일 보관`,
                )}
              </s-paragraph>
            </PolarisBanner>
          </div>
        )}

        {viewMode === 'by_product' ? (
          <s-stack direction="block" gap="base">
            <div style={{ maxWidth: 360 }}>
              <PolarisSearchField
                id="history-product-search"
                label={t('Search product history', '상품 변경 이력 검색')}
                labelHidden
                placeholder={t(
                  'Search product, variant, or job title…',
                  '상품명, 옵션명, 작업 이름 검색…',
                )}
                value={productQuery}
                onChange={setProductQuery}
              />
            </div>

            {productLoading ? (
              <s-stack direction="inline" gap="small" alignItems="center">
                <s-spinner
                  size="base"
                  accessibilityLabel={t('Loading product history', '상품 이력 불러오는 중')}
                />
                <s-text color="subdued">
                  {t('Loading product-level history…', '상품별 변경 이력을 불러오는 중…')}
                </s-text>
              </s-stack>
            ) : productError ? (
              <PolarisBanner
                tone="critical"
                action={{
                  content: t('Retry', '다시 시도'),
                  onAction: () => setProductReloadTick((n) => n + 1),
                }}
              >
                <s-paragraph>{productError}</s-paragraph>
              </PolarisBanner>
            ) : groupedProducts.length === 0 ? (
              <s-box padding="large" background="subdued" borderRadius="base">
                <s-stack direction="block" gap="small-200" alignItems="center">
                  <s-heading>
                    {t('No matching product history', '일치하는 상품 변경 이력이 없습니다')}
                  </s-heading>
                  <s-paragraph color="subdued">
                    {t(
                      'Apply a price or tag edit, or clear your search query to see recorded product changes.',
                      '가격·태그 편집을 실행하거나 검색어를 지워 기록된 상품 이력을 확인하세요.',
                    )}
                  </s-paragraph>
                </s-stack>
              </s-box>
            ) : (
              <div className="entity-list">
                {groupedProducts.map((group) => (
                  <div
                    key={group.productId}
                    className="entity-row"
                    data-product-history-group={group.productId}
                  >
                    <div className="entity-row-head">
                      <div className="product-cell">
                        <ProductThumb src={group.imageUrl} alt={group.productTitle} />
                        <div className="product-cell-text">
                          <s-text type="strong">{group.productTitle}</s-text>
                          <s-text color="subdued" fontVariantNumeric="tabular-nums">
                            {t(
                              `${group.entries.length} recorded edits`,
                              `기록된 변경 ${group.entries.length}건`,
                            )}
                          </s-text>
                        </div>
                      </div>
                    </div>

                    <s-table variant="auto">
                      <s-table-header-row>
                        <s-table-header>{t('When', '시각')}</s-table-header>
                        <s-table-header listSlot="primary">{t('Job / Variant', '작업 / 옵션')}</s-table-header>
                        <s-table-header>{t('Change', '변경 내역')}</s-table-header>
                        <s-table-header>{t('Status', '상태')}</s-table-header>
                        <s-table-header>{t('Action', '동작')}</s-table-header>
                      </s-table-header-row>

                      <s-table-body>
                        {group.entries.map((entry, idx) => {
                          const curr = entry.currencyCode || currencyCode;
                          return (
                            <s-table-row key={`${entry.jobId}:${entry.variantId}:${idx}`}>
                              <s-table-cell>
                                <s-text color="subdued" fontVariantNumeric="tabular-nums">
                                  {formatDateTime(entry.createdAt, lang)}
                                </s-text>
                              </s-table-cell>

                              <s-table-cell>
                                <s-stack direction="block" gap="small-300">
                                  <s-text type="strong">{entry.jobTitle}</s-text>
                                  <s-text color="subdued">{entry.variantTitle}</s-text>
                                </s-stack>
                              </s-table-cell>

                              <s-table-cell>
                                {entry.jobKind === 'tags' ? (
                                  <s-text>
                                    {entry.prevTags.join(', ') || '—'} →{' '}
                                    <strong>{entry.newTags.join(', ') || '—'}</strong>
                                  </s-text>
                                ) : entry.jobKind === 'inventory' ? (
                                  <s-text fontVariantNumeric="tabular-nums">
                                    {entry.locationName ? `${entry.locationName}: ` : ''}
                                    {entry.prevInventory ?? 0} →{' '}
                                    <strong>{entry.newInventory ?? 0}</strong>
                                  </s-text>
                                ) : entry.jobKind === 'catalog' ? (
                                  <s-text>
                                    {[
                                      entry.newTitle && entry.newTitle !== entry.prevTitle
                                        ? `${t('Title', '제목')}: ${entry.newTitle}`
                                        : '',
                                      entry.newStatus && entry.newStatus !== entry.prevStatus
                                        ? `${entry.prevStatus} → ${entry.newStatus}`
                                        : '',
                                      entry.newVendor !== undefined && entry.newVendor !== entry.prevVendor
                                        ? `${t('Vendor', '공급업체')}: ${entry.newVendor}`
                                        : '',
                                      entry.newProductType !== undefined &&
                                      entry.newProductType !== entry.prevProductType
                                        ? `${t('Type', '유형')}: ${entry.newProductType}`
                                        : '',
                                    ]
                                      .filter(Boolean)
                                      .join(' · ') || '—'}
                                  </s-text>
                                ) : (
                                  <s-text fontVariantNumeric="tabular-nums">
                                    {formatMoney(entry.prevPrice, curr)} →{' '}
                                    <strong>{formatMoney(entry.newPrice, curr)}</strong>
                                  </s-text>
                                )}
                              </s-table-cell>

                              <s-table-cell>
                                <s-badge
                                  tone={entry.jobStatus === 'applied' ? 'success' : 'neutral'}
                                >
                                  {entry.jobStatus === 'applied'
                                    ? t('Applied', '적용됨')
                                    : t('Reverted', '복원됨')}
                                </s-badge>
                              </s-table-cell>

                              <s-table-cell>
                                {entry.hasConfig && entry.config && onLoadJobConfig ? (
                                  <s-button
                                    variant="secondary"
                                    icon="edit"
                                    onClick={() =>
                                      onLoadJobConfig({
                                        kind: entry.jobKind,
                                        title: entry.jobTitle,
                                        config: entry.config,
                                      })
                                    }
                                  >
                                    {t('Load rule', '규칙 불러오기')}
                                  </s-button>
                                ) : (
                                  <s-text color="subdued">—</s-text>
                                )}
                              </s-table-cell>
                            </s-table-row>
                          );
                        })}
                      </s-table-body>
                    </s-table>
                  </div>
                ))}
              </div>
            )}
          </s-stack>
        ) : jobs.length === 0 ? (
          <s-box padding="large" background="subdued" borderRadius="base">
            <s-stack direction="block" gap="small-200" alignItems="center">
              <s-heading>{t('No jobs applied yet', '아직 실행된 작업이 없습니다')}</s-heading>
              <s-paragraph color="subdued">
                {t(
                  'Apply a bulk price edit, start a flash sale, or edit product tags to create a reversible snapshot.',
                  '대량 가격 수정, 타임세일 시작, 태그 편집을 실행하면 복원 가능한 스냅샷이 생성됩니다.',
                )}
              </s-paragraph>
            </s-stack>
          </s-box>
        ) : (
          <div className="entity-list">
            {jobs.map((job) => {
              const isOpen = expandedId === job.id;
              const detail = detailsById[job.id];
              const previewSnapshots = detail?.snapshots ?? job.snapshots;
              const isLoading = loadingId === job.id;
              const loadError = errorById[job.id];
              const snapshotAvailable = job.hasSnapshot && (detail ? detail.hasSnapshot : true);
              const currency = job.marketMeta?.currencyCode ?? currencyCode;
              const visibleRowLimit = visibleRowsById[job.id] ?? SNAPSHOT_PAGE_SIZE;
              const shownSnapshots = previewSnapshots.slice(0, visibleRowLimit);
              const totalSnapshotCount = Math.max(job.snapshotCount, previewSnapshots.length);
              const remainingRows = Math.max(0, totalSnapshotCount - shownSnapshots.length);

              const revertDisabled = busy || !snapshotAvailable || revertQuotaExhausted;
              const revertTooltipId = `revert-tip-${job.id.replace(/[^a-zA-Z0-9_-]/g, '')}`;
              const revertTooltip = !snapshotAvailable
                ? t(
                    'Snapshot expired and can no longer be reverted',
                    '스냅샷이 만료되어 복원할 수 없습니다',
                  )
                : revertQuotaExhausted
                  ? t(
                      `Monthly free rollback used (${monthlyRevertCount}/${revertLimit}) — Upgrade to Growth ($9.99/mo) for unlimited rollbacks`,
                      `월간 무료 복원 한도 사용 완료 (${monthlyRevertCount}/${revertLimit}) — Growth($9.99/월) 업그레이드 시 무제한 복원`,
                    )
                  : t('Restore all variants to pre-job values', '모든 옵션을 작업 전 값으로 복원');

              return (
                <div key={job.id} className="entity-row" data-history-job={job.id}>
                  <div className="entity-row-head">
                    <s-stack direction="block" gap="small-200">
                      <s-stack direction="inline" gap="small-200" alignItems="center">
                        <s-heading>{job.title}</s-heading>
                        <s-badge tone="neutral">
                          {job.kind === 'flash_sale'
                            ? t('Flash sale', '타임세일')
                            : job.kind === 'tags'
                              ? t('Bulk tags', '대량 태그')
                              : job.kind === 'market_price'
                                ? t('Market prices', '마켓 가격')
                                : job.kind === 'csv_import'
                                  ? t('CSV import', 'CSV 가져오기')
                                  : job.kind === 'catalog'
                                    ? t('Catalog edit', '카탈로그 편집')
                                    : job.kind === 'inventory'
                                      ? t('Inventory', '재고 수량')
                                      : t('Bulk price', '대량 가격')}
                        </s-badge>
                        <s-badge tone={job.status === 'applied' ? 'success' : 'neutral'}>
                          {job.status === 'applied' ? t('Applied', '적용됨') : t('Reverted', '복원됨')}
                        </s-badge>
                        {!snapshotAvailable && (
                          <s-badge tone="warning">
                            {t('Snapshot expired', '스냅샷 만료')}
                          </s-badge>
                        )}
                      </s-stack>

                      <s-text color="subdued" fontVariantNumeric="tabular-nums">
                        {t(`${job.affectedCount} variants`, `${job.affectedCount}개 옵션`)} ·{' '}
                        {job.ruleSummary} · {formatDateTime(job.createdAt, lang)}
                        {job.revertedAt
                          ? ` · ${t('Reverted', '복원됨')} ${formatTime(job.revertedAt, lang)}`
                          : ''}
                      </s-text>
                    </s-stack>

                    <div className="ink-rollback-actions">
                      <s-stack direction="inline" gap="small-200" alignItems="center">
                        {job.config && onLoadJobConfig && (
                          <s-button
                            variant="secondary"
                            icon="edit"
                            data-load-job-config={job.id}
                            onClick={() =>
                              onLoadJobConfig({
                                kind: job.kind,
                                title: job.title,
                                config: job.config,
                              })
                            }
                          >
                            {t('Load in editor', '규칙 불러오기')}
                          </s-button>
                        )}

                        <s-button
                          variant="secondary"
                          icon={isOpen ? 'chevron-down' : 'chevron-right'}
                          disabled={!snapshotAvailable || undefined}
                          onClick={() => handleToggleInspect(job)}
                        >
                          {t(`Inspect (${job.snapshotCount})`, `상세 보기 (${job.snapshotCount})`)}
                        </s-button>

                        {job.status === 'applied' && (
                          <>
                            <s-tooltip id={revertTooltipId}>{revertTooltip}</s-tooltip>
                            <s-button
                              variant="secondary"
                              tone="critical"
                              icon="undo"
                              interestFor={revertTooltipId}
                              disabled={revertDisabled || undefined}
                              onClick={() => setPendingRevertJob(job)}
                            >
                              {t('1-Click Revert', '1-클릭 복원')}
                            </s-button>
                          </>
                        )}
                      </s-stack>
                    </div>
                  </div>

                  {isOpen && snapshotAvailable && (
                    <s-stack direction="block" gap="small">
                      <s-divider />
                      {isLoading ? (
                        <s-stack direction="inline" gap="small" alignItems="center">
                          <s-spinner
                            size="base"
                            accessibilityLabel={t('Loading snapshot', '스냅샷 불러오는 중')}
                          />
                          <s-text color="subdued">
                            {t('Loading snapshot preview…', '스냅샷 미리보기를 불러오는 중…')}
                          </s-text>
                        </s-stack>
                      ) : loadError ? (
                        <PolarisBanner
                          tone="critical"
                          action={{
                            content: t('Retry', '다시 시도'),
                            onAction: () => void loadDetail(job),
                          }}
                        >
                          <s-paragraph>{loadError}</s-paragraph>
                        </PolarisBanner>
                      ) : previewSnapshots.length > 0 ? (
                        <>
                          <div className="table-toolbar-row">
                            <s-text color="subdued" fontVariantNumeric="tabular-nums">
                              {t(
                                `Showing ${shownSnapshots.length} of ${job.snapshotCount.toLocaleString(intlLocale)} variants`,
                                `총 ${job.snapshotCount.toLocaleString(intlLocale)}개 중 ${shownSnapshots.length}개 옵션 표시`,
                              )}
                            </s-text>
                            <s-button
                              variant="secondary"
                              icon="export"
                              loading={exportingId === job.id || undefined}
                              onClick={() =>
                                void handleExportSnapshotCsv(job, previewSnapshots, currency)
                              }
                            >
                              {t('Export CSV', 'CSV 내보내기')}
                            </s-button>
                          </div>

                          <s-table variant="auto">
                            <s-table-header-row>
                              <s-table-header listSlot="primary">
                                {t('Product / Variant', '상품 / 옵션')}
                              </s-table-header>
                              {job.kind === 'tags' ? (
                                <>
                                  <s-table-header>{t('Previous Tags', '이전 태그')}</s-table-header>
                                  <s-table-header>{t('Applied Tags', '적용된 태그')}</s-table-header>
                                </>
                              ) : job.kind === 'catalog' ? (
                                <>
                                  <s-table-header>{t('Title', '제목')}</s-table-header>
                                  <s-table-header>{t('Status', '상태')}</s-table-header>
                                  <s-table-header>{t('Vendor', '공급업체')}</s-table-header>
                                  <s-table-header>{t('Product Type', '상품 유형')}</s-table-header>
                                </>
                              ) : job.kind === 'inventory' ? (
                                <>
                                  <s-table-header>{t('Location', '위치')}</s-table-header>
                                  <s-table-header format="numeric">
                                    {t('Prev Qty', '이전 재고')}
                                  </s-table-header>
                                  <s-table-header format="numeric">
                                    {t('Applied Qty', '적용 재고')}
                                  </s-table-header>
                                </>
                              ) : (
                                <>
                                  <s-table-header format="currency">
                                    {t('Prev Price', '이전 가격')}
                                  </s-table-header>
                                  <s-table-header format="currency">
                                    {t('Applied Price', '적용 가격')}
                                  </s-table-header>
                                  <s-table-header format="currency">
                                    {t('Prev Compare-At', '이전 비교가')}
                                  </s-table-header>
                                  <s-table-header format="currency">
                                    {t('Applied Compare-At', '적용 비교가')}
                                  </s-table-header>
                                  {job.kind === 'market_price' && (
                                    <s-table-header>{t('Mode', '모드')}</s-table-header>
                                  )}
                                </>
                              )}
                            </s-table-header-row>

                            <s-table-body>
                              {shownSnapshots.map((s) => {
                                const thumb =
                                  imageByVariantId.get(s.variantId) ??
                                  imageByProductId.get(s.productId) ??
                                  null;
                                return (
                                  <s-table-row key={`${job.id}:${s.variantId}`}>
                                    <s-table-cell>
                                      <div className="product-cell">
                                        <ProductThumb src={thumb} alt={s.productTitle} />
                                        <div className="product-cell-text">
                                          <s-text type="strong">{s.productTitle}</s-text>
                                          <s-text color="subdued">{s.variantTitle}</s-text>
                                        </div>
                                      </div>
                                    </s-table-cell>

                                    {job.kind === 'tags' ? (
                                      <>
                                        <s-table-cell>
                                          <s-stack direction="inline" gap="small-300">
                                            {s.prevTags.length > 0 ? (
                                              s.prevTags.map((tag) => (
                                                <s-badge key={tag} tone="neutral">
                                                  {tag}
                                                </s-badge>
                                              ))
                                            ) : (
                                              <s-text color="subdued">—</s-text>
                                            )}
                                          </s-stack>
                                        </s-table-cell>
                                        <s-table-cell>
                                          <s-stack direction="inline" gap="small-300">
                                            {s.newTags.length > 0 ? (
                                              s.newTags.map((tag) => (
                                                <s-badge key={tag} tone="success">
                                                  {tag}
                                                </s-badge>
                                              ))
                                            ) : (
                                              <s-text color="subdued">—</s-text>
                                            )}
                                          </s-stack>
                                        </s-table-cell>
                                      </>
                                    ) : job.kind === 'catalog' ? (
                                      <>
                                        <s-table-cell>
                                          <s-text>
                                            {s.prevTitle !== s.newTitle
                                              ? `${s.prevTitle ?? s.productTitle} → ${s.newTitle ?? s.productTitle}`
                                              : s.productTitle}
                                          </s-text>
                                        </s-table-cell>
                                        <s-table-cell>
                                          <s-text>
                                            {s.prevStatus !== s.newStatus
                                              ? `${s.prevStatus ?? '—'} → ${s.newStatus ?? '—'}`
                                              : (s.prevStatus ?? '—')}
                                          </s-text>
                                        </s-table-cell>
                                        <s-table-cell>
                                          <s-text>
                                            {s.prevVendor !== s.newVendor
                                              ? `${s.prevVendor ?? '—'} → ${s.newVendor ?? '—'}`
                                              : (s.prevVendor ?? '—')}
                                          </s-text>
                                        </s-table-cell>
                                        <s-table-cell>
                                          <s-text>
                                            {s.prevProductType !== s.newProductType
                                              ? `${s.prevProductType ?? '—'} → ${s.newProductType ?? '—'}`
                                              : (s.prevProductType ?? '—')}
                                          </s-text>
                                        </s-table-cell>
                                      </>
                                    ) : job.kind === 'inventory' ? (
                                      <>
                                        <s-table-cell>
                                          <s-text color="subdued">
                                            {s.locationName ?? s.locationId ?? '—'}
                                          </s-text>
                                        </s-table-cell>
                                        <s-table-cell>
                                          <s-text fontVariantNumeric="tabular-nums">
                                            {s.prevInventory ?? 0}
                                          </s-text>
                                        </s-table-cell>
                                        <s-table-cell>
                                          <s-text type="strong" fontVariantNumeric="tabular-nums">
                                            {s.newInventory ?? 0}
                                          </s-text>
                                        </s-table-cell>
                                      </>
                                    ) : (
                                      <>
                                        <s-table-cell>
                                          <s-text fontVariantNumeric="tabular-nums">
                                            {formatMoney(s.prevPrice, currency)}
                                          </s-text>
                                        </s-table-cell>
                                        <s-table-cell>
                                          <s-text type="strong" fontVariantNumeric="tabular-nums">
                                            {formatMoney(s.newPrice, currency)}
                                          </s-text>
                                        </s-table-cell>
                                        <s-table-cell>
                                          <s-text color="subdued" fontVariantNumeric="tabular-nums">
                                            {s.prevCompareAt !== null
                                              ? formatMoney(s.prevCompareAt, currency)
                                              : '—'}
                                          </s-text>
                                        </s-table-cell>
                                        <s-table-cell>
                                          <s-text color="subdued" fontVariantNumeric="tabular-nums">
                                            {s.newCompareAt !== null
                                              ? formatMoney(s.newCompareAt, currency)
                                              : '—'}
                                          </s-text>
                                        </s-table-cell>
                                        {job.kind === 'market_price' && (
                                          <s-table-cell>
                                            <s-badge tone={s.newMarketFixed ? 'success' : 'neutral'}>
                                              {`${s.prevMarketFixed ? t('Fixed', '고정가') : t('Auto rate', '자동 환율')} → ${s.newMarketFixed ? t('Fixed', '고정가') : t('Auto rate', '자동 환율')}`}
                                            </s-badge>
                                          </s-table-cell>
                                        )}
                                      </>
                                    )}
                                  </s-table-row>
                                );
                              })}
                            </s-table-body>
                          </s-table>

                          {remainingRows > 0 && (
                            <div className="table-footer-bar">
                              <s-text color="subdued" fontVariantNumeric="tabular-nums">
                                {t(
                                  `Showing ${shownSnapshots.length} of ${totalSnapshotCount.toLocaleString(intlLocale)} variants`,
                                  `총 ${totalSnapshotCount.toLocaleString(intlLocale)}개 중 ${shownSnapshots.length}개 옵션 표시`,
                                )}
                              </s-text>
                              <s-button
                                variant="secondary"
                                loading={loadingMoreId === job.id || undefined}
                                disabled={loadingMoreId === job.id || undefined}
                                onClick={() =>
                                  void handleShowMoreRows(
                                    job,
                                    previewSnapshots.length,
                                    visibleRowLimit,
                                  )
                                }
                              >
                                {t(
                                  `Show more (+${Math.min(SNAPSHOT_PAGE_SIZE, remainingRows)})`,
                                  `더 보기 (+${Math.min(SNAPSHOT_PAGE_SIZE, remainingRows)})`,
                                )}
                              </s-button>
                            </div>
                          )}
                        </>
                      ) : (
                        <s-text color="subdued">
                          {t('No snapshot rows available.', '스냅샷 행 데이터가 없습니다.')}
                        </s-text>
                      )}
                    </s-stack>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </s-stack>

      <ConfirmModal
        open={pendingRevertJob !== null}
        title={t('Confirm 1-Click Rollback', '1-클릭 복원 확인')}
        confirmLabel={t('Revert to pre-job snapshot', '작업 전 스냅샷으로 복원')}
        destructive
        loading={busy}
        warningText={t(
          'This will overwrite current Shopify prices or tags for all variants in this job with their pre-job snapshot values.',
          '이 작업에 포함된 모든 옵션의 현재 Shopify 가격 또는 태그를 작업 전 스냅샷 값으로 덮어씁니다.',
        )}
        summaryLines={
          pendingRevertJob
            ? [
                `${t('Job', '작업')}: ${pendingRevertJob.title}`,
                `${t('Affected variants', '복원 대상 옵션')}: ${pendingRevertJob.affectedCount.toLocaleString(intlLocale)}`,
                `${t('Rule', '규칙')}: ${pendingRevertJob.ruleSummary}`,
              ]
            : []
        }
        onCancel={() => setPendingRevertJob(null)}
        onConfirm={async () => {
          if (!pendingRevertJob) return;
          const id = pendingRevertJob.id;
          setPendingRevertJob(null);
          await onRevert(id);
        }}
      />
    </s-section>
  );
}
