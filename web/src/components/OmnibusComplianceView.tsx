import { useMemo, useState } from 'react';
import { formatDateTime, useLocale } from '../lib/i18n';
import { downloadAuditCsv } from '../lib/omnibus';
import { formatMoney } from '../lib/priceEngine';
import type {
  OmnibusComplianceStatus,
  OmnibusLedgerResponse,
  OmnibusLedgerViewRecord,
  OmnibusMetafieldSyncResult,
  PlanKey,
  ProductVariant,
} from '../types';
import { ConfirmModal } from './ConfirmModal';
import { PolarisBanner, PolarisSearchField, ProductThumb } from './PolarisPrimitives';

interface Props {
  ledger: OmnibusLedgerResponse;
  variants: ProductVariant[];
  currencyCode: string;
  mode: 'live' | 'sandbox';
  plan: PlanKey;
  busy: boolean;
  onCaptureBaseline: () => Promise<void>;
  onSyncMetafields: () => Promise<OmnibusMetafieldSyncResult | null>;
  onOpenPlans: () => void;
}

type StatusFilter = 'all' | OmnibusComplianceStatus;

const PAGE_SIZE = 100;

export function OmnibusComplianceView({
  ledger,
  variants,
  currencyCode,
  mode,
  plan,
  busy,
  onCaptureBaseline,
  onSyncMetafields,
  onOpenPlans,
}: Props) {
  const { lang, t } = useLocale();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [syncConfirmOpen, setSyncConfirmOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<OmnibusMetafieldSyncResult | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const effectiveCurrency =
    ledger.currency && ledger.currency !== 'DEFAULT' ? ledger.currency : currencyCode;

  const isMetafieldLocked = mode === 'live' && plan === 'free';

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

  const eligibleForSyncCount = useMemo(
    () => ledger.records.filter((r) => r.lowestPrice30d !== null).length,
    [ledger.records],
  );

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ledger.records.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (q) {
        const hay = `${r.title} ${r.variantTitle} ${r.sku} ${r.variantId}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [ledger.records, statusFilter, search]);

  const visibleRecords = filteredRecords.slice(0, visibleCount);
  const remainingCount = Math.max(0, filteredRecords.length - visibleRecords.length);

  function formatShortDate(iso: string | null): string {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(lang === 'ko' ? 'ko-KR' : 'en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  }

  function statusLabel(status: OmnibusComplianceStatus): string {
    switch (status) {
      case 'violation':
        return t('Violation', '위반');
      case 'compliant':
        return t('Compliant', '준수');
      case 'insufficient_history':
        return t('Insufficient History', '이력 부족');
      case 'no_sale':
        return t('No Sale', '할인 없음');
    }
  }

  function statusBadgeTone(
    status: OmnibusComplianceStatus,
  ): 'critical' | 'success' | 'warning' | 'neutral' {
    switch (status) {
      case 'violation':
        return 'critical';
      case 'compliant':
        return 'success';
      case 'insufficient_history':
        return 'warning';
      case 'no_sale':
        return 'neutral';
    }
  }

  function recordCurrency(record: OmnibusLedgerViewRecord): string {
    return record.currency && record.currency !== 'DEFAULT' ? record.currency : effectiveCurrency;
  }

  function handleExportAuditCsv() {
    const today = new Date().toISOString().slice(0, 10);
    downloadAuditCsv(
      `inkbevel-eu-omnibus-audit-${today}.csv`,
      [
        'Variant ID',
        'Product',
        'Variant',
        'SKU',
        'Currency',
        'Current Price',
        'Compare-At Price',
        '30-Day Lowest Price',
        'Lowest Price Recorded At',
        '30d Observations',
        'Omnibus Status',
        'Compliant Compare-At Price',
        'Explanation',
      ],
      filteredRecords.map((r) => [
        r.variantId,
        r.title,
        r.variantTitle,
        r.sku,
        recordCurrency(r),
        r.latestPrice,
        r.latestCompareAtPrice ?? '',
        r.lowestPrice30d ?? '',
        r.lowestRecordedAt ?? '',
        r.observationCount,
        r.status,
        r.compliantCompareAtPrice ?? '',
        r.explanation,
      ]),
    );
  }

  async function handleConfirmSync() {
    setSyncing(true);
    setSyncError(null);
    setSyncResult(null);
    try {
      const result = await onSyncMetafields();
      if (result) {
        setSyncResult(result);
      }
      setSyncConfirmOpen(false);
    } catch (err) {
      setSyncError((err as Error).message);
    } finally {
      setSyncing(false);
    }
  }

  const filterPills: Array<{ id: StatusFilter; label: string; count: number }> = [
    {
      id: 'violation',
      label: t('Violations', '위반'),
      count: ledger.summary.violationCount,
    },
    {
      id: 'compliant',
      label: t('Compliant', '준수'),
      count: ledger.summary.compliantCount,
    },
    {
      id: 'no_sale',
      label: t('No Sale', '할인 없음'),
      count: ledger.summary.noSaleCount,
    },
    {
      id: 'insufficient_history',
      label: t('Insufficient History', '이력 부족'),
      count: ledger.summary.insufficientHistoryCount,
    },
    {
      id: 'all',
      label: t('All', '전체'),
      count: ledger.summary.totalTracked,
    },
  ];

  return (
    <s-stack direction="block" gap="base">
      <div
        className="omnibus-summary-grid"
        role="region"
        aria-label={t('EU Omnibus 30-day compliance summary', 'EU Omnibus 30일 준수 요약')}
      >
        <div className="omnibus-metric-cell">
          <span className="omnibus-metric-label">{t('Compliant SKUs', '준수 SKU')}</span>
          <span className="omnibus-metric-figure omnibus-metric-figure--success tabular">
            {ledger.summary.compliantCount.toLocaleString()}
          </span>
          <span className="omnibus-metric-sub">
            {t('Active sales matching 30d low', '30일 최저가 기준 충족 할인')}
          </span>
        </div>

        <div className="omnibus-metric-cell">
          <span className="omnibus-metric-label">{t('Omnibus Violations', 'Omnibus 위반')}</span>
          <span
            className={
              ledger.summary.violationCount > 0
                ? 'omnibus-metric-figure omnibus-metric-figure--critical tabular'
                : 'omnibus-metric-figure tabular'
            }
          >
            {ledger.summary.violationCount.toLocaleString()}
          </span>
          <span className="omnibus-metric-sub">
            {t('Compare-at exceeds 30d lowest', '비교가가 30일 최저가 초과')}
          </span>
        </div>

        <div className="omnibus-metric-cell">
          <span className="omnibus-metric-label">{t('30d Tracked SKUs', '30일 추적 SKU')}</span>
          <span className="omnibus-metric-figure tabular">
            {ledger.summary.totalTracked.toLocaleString()}
          </span>
          <span className="omnibus-metric-sub tabular">
            {t(
              `${ledger.summary.noSaleCount} no sale · ${ledger.summary.insufficientHistoryCount} need history`,
              `할인 없음 ${ledger.summary.noSaleCount} · 이력 부족 ${ledger.summary.insufficientHistoryCount}`,
            )}
          </span>
        </div>

        <div className="omnibus-metric-cell">
          <span className="omnibus-metric-label">
            {t('Last Baseline Capture', '최근 기준가 스냅샷')}
          </span>
          <span className="omnibus-metric-date tabular">
            {ledger.lastBaselineAt
              ? formatDateTime(ledger.lastBaselineAt, lang)
              : t('Not captured yet', '아직 캡처 안 됨')}
          </span>
          <span className="omnibus-metric-sub">
            {t('Article 6a · 30d window (45d log)', '제6a조 · 30일 산정 (45일 보관)')}
          </span>
        </div>
      </div>

      {syncResult && (
        <PolarisBanner
          tone={syncResult.userErrors.length > 0 ? 'warning' : 'success'}
          onDismiss={() => setSyncResult(null)}
        >
          <s-paragraph>
            {syncResult.simulated
              ? t(
                  `Sandbox sync complete: wrote inkbevel.omnibus_30d_lowest_price metafield payload for ${syncResult.syncedCount.toLocaleString()} variants across ${syncResult.batchCount} batch(es) of 25.`,
                  `샌드박스 동기화 완료: ${syncResult.syncedCount.toLocaleString()}개 옵션에 inkbevel.omnibus_30d_lowest_price 메타필드를 25개 단위 ${syncResult.batchCount}개 배치로 기록했습니다.`,
                )
              : t(
                  `Synced inkbevel.omnibus_30d_lowest_price to ${syncResult.syncedCount.toLocaleString()} Shopify product variants (${syncResult.batchCount} batch(es) of 25).`,
                  `${syncResult.syncedCount.toLocaleString()}개 Shopify 상품 옵션에 inkbevel.omnibus_30d_lowest_price 메타필드를 동기화했습니다 (25개 단위 ${syncResult.batchCount}개 배치).`,
                )}
            {syncResult.userErrors.length > 0
              ? ` ${t('Shopify warnings:', 'Shopify 경고:')} ${syncResult.userErrors
                  .slice(0, 3)
                  .map((e) => e.message)
                  .join('; ')}`
              : ''}
          </s-paragraph>
        </PolarisBanner>
      )}

      {isMetafieldLocked && (
        <PolarisBanner
          tone="info"
          action={{ content: t('Upgrade Plan', '플랜 업그레이드'), onAction: onOpenPlans }}
        >
          <s-paragraph>
            {t(
              'Baseline capture, 30-day ledger auditing, and EU audit CSV export are included on Free. Upgrade to Growth, Pro, or Scale to sync 30-day lowest prices directly to Shopify variant metafields (inkbevel.omnibus_30d_lowest_price).',
              '기준가 캡처, 30일 최저가 원장 진단 및 EU 감사 CSV 내보내기는 무료 플랜에서 이용할 수 있습니다. Shopify 옵션 메타필드(inkbevel.omnibus_30d_lowest_price) 자동 동기화는 유료 플랜(Growth·Pro·Scale)에서 지원됩니다.',
            )}
          </s-paragraph>
        </PolarisBanner>
      )}

      <s-section
        padding="none"
        accessibilityLabel={t('EU Omnibus 30-day price ledger', 'EU Omnibus 30일 최저가 원장')}
      >
        <div className="table-meta-bar">
          <div className="table-toolbar-group">
            <s-heading>{t('EU Omnibus Article 6a Ledger', 'EU Omnibus 제6a조 최저가 원장')}</s-heading>
            <s-badge tone={ledger.summary.violationCount > 0 ? 'critical' : 'success'}>
              {ledger.summary.violationCount > 0
                ? t(
                    `${ledger.summary.violationCount} violation(s)`,
                    `위반 ${ledger.summary.violationCount}건`,
                  )
                : t('Compliant', '준수')}
            </s-badge>
          </div>

          <div className="table-toolbar-group">
            <s-button
              variant="secondary"
              icon="reset"
              loading={busy || undefined}
              disabled={busy || undefined}
              onClick={() => {
                void onCaptureBaseline();
              }}
            >
              {t('Capture Baseline', '기준가 스냅샷 캡처')}
            </s-button>

            <s-button
              variant="primary"
              icon={isMetafieldLocked ? 'shield-check-mark' : 'check'}
              disabled={busy || syncing || (!isMetafieldLocked && eligibleForSyncCount === 0) || undefined}
              onClick={() => {
                if (isMetafieldLocked) {
                  onOpenPlans();
                  return;
                }
                setSyncError(null);
                setSyncConfirmOpen(true);
              }}
            >
              {isMetafieldLocked
                ? t('Unlock Metafield Sync', '메타필드 동기화 잠금 해제')
                : t('Sync to Shopify Metafields', 'Shopify 메타필드 동기화')}
            </s-button>

            <s-button
              variant="secondary"
              icon="export"
              disabled={filteredRecords.length === 0 || undefined}
              onClick={handleExportAuditCsv}
            >
              {t('Export EU Legal Audit CSV', 'EU 법적 감사 CSV')}
            </s-button>
          </div>
        </div>

        <s-table variant="auto">
          <div slot="filters" className="table-filters-bar">
            <div className="table-toolbar-row">
              <div className="table-toolbar-group" role="group" aria-label={t('Filter by Omnibus status', '준수 상태 필터')}>
                {filterPills.map((pill) => (
                  <s-press-button
                    key={pill.id}
                    variant="secondary"
                    pressed={statusFilter === pill.id || undefined}
                    onClick={() => {
                      setStatusFilter(pill.id);
                      setVisibleCount(PAGE_SIZE);
                    }}
                  >
                    {`${pill.label} (${pill.count.toLocaleString()})`}
                  </s-press-button>
                ))}
              </div>

              <div className="omnibus-search-slot">
                <PolarisSearchField
                  id="omnibus-ledger-search"
                  label={t('Search variants or SKU', '상품·옵션·SKU 검색')}
                  labelHidden
                  placeholder={t('Search product, variant, or SKU...', '상품명, 옵션명, SKU 검색...')}
                  value={search}
                  onChange={(val) => {
                    setSearch(val);
                    setVisibleCount(PAGE_SIZE);
                  }}
                />
              </div>
            </div>
          </div>

          {ledger.records.length === 0 ? (
            <s-table-body>
              <s-table-row>
                <s-table-cell>
                  <s-box padding="large">
                    <s-stack direction="block" gap="small" alignItems="center">
                      <s-heading>
                        {t('No 30-day price history recorded yet', '아직 기록된 30일 가격 이력이 없습니다')}
                      </s-heading>
                      <s-paragraph color="subdued">
                        {t(
                          'Capture a catalog baseline now to start tracking your rolling 30-day lowest price per variant under EU Omnibus Directive Article 6a.',
                          'EU Omnibus 지침 제6a조 준수를 위해 지금 카탈로그 기준가 스냅샷을 캡처하면 옵션별 30일 최저가 추적이 시작됩니다.',
                        )}
                      </s-paragraph>
                      <s-button
                        variant="primary"
                        loading={busy || undefined}
                        onClick={() => {
                          void onCaptureBaseline();
                        }}
                      >
                        {t('Capture Baseline', '기준가 스냅샷 캡처')}
                      </s-button>
                    </s-stack>
                  </s-box>
                </s-table-cell>
              </s-table-row>
            </s-table-body>
          ) : filteredRecords.length === 0 ? (
            <s-table-body>
              <s-table-row>
                <s-table-cell>
                  <s-box padding="large">
                    <s-stack direction="block" gap="small-200" alignItems="center">
                      <s-heading>
                        {t('No variants match this compliance filter', '선택한 조건에 해당하는 옵션이 없습니다')}
                      </s-heading>
                      <s-paragraph color="subdued">
                        {t(
                          'Switch to All or clear the search query to inspect the full 30-day ledger.',
                          '전체 탭으로 전환하거나 검색어를 지워 전체 30일 원장을 확인하세요.',
                        )}
                      </s-paragraph>
                    </s-stack>
                  </s-box>
                </s-table-cell>
              </s-table-row>
            </s-table-body>
          ) : (
            <>
              <s-table-header-row>
                <s-table-header listSlot="primary">
                  {t('Variant / SKU', '상품 옵션 / SKU')}
                </s-table-header>
                <s-table-header format="currency">{t('Current Price', '현재가')}</s-table-header>
                <s-table-header format="currency">
                  {t('Compare-At Price', '비교 가격')}
                </s-table-header>
                <s-table-header format="currency">
                  {t('30-Day Lowest Price', '30일 최저가')}
                </s-table-header>
                <s-table-header>{t('Status', '상태')}</s-table-header>
                <s-table-header format="currency">
                  {t('Auto-Fixed Reference Price', '자동 보정 기준가')}
                </s-table-header>
              </s-table-header-row>

              <s-table-body>
                {visibleRecords.map((record) => {
                  const cur = recordCurrency(record);
                  const thumb =
                    imageByVariantId.get(record.variantId) ??
                    imageByProductId.get(record.productId) ??
                    null;

                  return (
                    <s-table-row key={`${record.variantId}::${record.currency}`}>
                      <s-table-cell>
                        <div className="product-cell">
                          <ProductThumb src={thumb} alt={record.title} />
                          <div className="product-cell-text">
                            <s-text type="strong">{record.title}</s-text>
                            <s-text color="subdued">
                              {record.variantTitle}
                              {record.sku ? ` · ${record.sku}` : ''}
                            </s-text>
                          </div>
                        </div>
                      </s-table-cell>

                      <s-table-cell>
                        <s-text type="strong" fontVariantNumeric="tabular-nums">
                          {formatMoney(record.latestPrice, cur)}
                        </s-text>
                      </s-table-cell>

                      <s-table-cell>
                        {record.latestCompareAtPrice !== null ? (
                          <s-text
                            tone={record.status === 'violation' ? 'critical' : 'neutral'}
                            fontVariantNumeric="tabular-nums"
                          >
                            <span className="strike">
                              {formatMoney(record.latestCompareAtPrice, cur)}
                            </span>
                          </s-text>
                        ) : (
                          <s-text color="subdued">—</s-text>
                        )}
                      </s-table-cell>

                      <s-table-cell>
                        {record.lowestPrice30d !== null ? (
                          <div className="product-cell-text">
                            <s-text type="strong" fontVariantNumeric="tabular-nums">
                              {formatMoney(record.lowestPrice30d, cur)}
                            </s-text>
                            <s-text color="subdued" fontVariantNumeric="tabular-nums">
                              {formatShortDate(record.lowestRecordedAt)} ·{' '}
                              {t(
                                `${record.observationCount} obs`,
                                `${record.observationCount}회 기록`,
                              )}
                            </s-text>
                          </div>
                        ) : (
                          <s-text color="subdued">{t('No 30d data', '30일 기록 없음')}</s-text>
                        )}
                      </s-table-cell>

                      <s-table-cell>
                        <s-badge
                          tone={statusBadgeTone(record.status)}
                          icon={
                            record.status === 'violation'
                              ? 'alert-triangle'
                              : record.status === 'compliant'
                                ? 'shield-check-mark'
                                : undefined
                          }
                        >
                          {statusLabel(record.status)}
                        </s-badge>
                      </s-table-cell>

                      <s-table-cell>
                        {record.status === 'violation' && record.compliantCompareAtPrice !== null ? (
                          <div className="product-cell-text">
                            <s-text type="strong" tone="critical" fontVariantNumeric="tabular-nums">
                              {formatMoney(record.compliantCompareAtPrice, cur)}
                            </s-text>
                            <s-text color="subdued">
                              {t('Max legal compare-at', '법정 최대 비교가')}
                            </s-text>
                          </div>
                        ) : record.status === 'compliant' &&
                          record.compliantCompareAtPrice !== null ? (
                          <s-text tone="success" fontVariantNumeric="tabular-nums">
                            {formatMoney(record.compliantCompareAtPrice, cur)}
                          </s-text>
                        ) : record.status === 'insufficient_history' ? (
                          <s-text color="subdued">
                            {t('Capture baseline first', '기준가 먼저 캡처')}
                          </s-text>
                        ) : (
                          <s-text color="subdued">—</s-text>
                        )}
                      </s-table-cell>
                    </s-table-row>
                  );
                })}
              </s-table-body>
            </>
          )}
        </s-table>

        {remainingCount > 0 && (
          <div className="table-footer-bar">
            <s-text color="subdued" fontVariantNumeric="tabular-nums">
              {t(
                `Showing ${visibleRecords.length} of ${filteredRecords.length} variants`,
                `${filteredRecords.length}개 중 ${visibleRecords.length}개 표시`,
              )}
            </s-text>
            <s-button
              variant="secondary"
              onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
            >
              {t(
                `Show more (+${Math.min(PAGE_SIZE, remainingCount)})`,
                `더 보기 (+${Math.min(PAGE_SIZE, remainingCount)})`,
              )}
            </s-button>
          </div>
        )}
      </s-section>

      <ConfirmModal
        id="omnibus-sync-metafields-modal"
        open={syncConfirmOpen}
        title={t('Sync 30-Day Lowest Prices to Shopify Metafields', 'Shopify 메타필드에 30일 최저가 동기화')}
        confirmLabel={t(
          `Sync ${eligibleForSyncCount.toLocaleString()} variants`,
          `${eligibleForSyncCount.toLocaleString()}개 옵션 동기화`,
        )}
        loading={syncing}
        errorText={syncError ?? undefined}
        warningText={
          ledger.summary.violationCount > 0
            ? t(
                `${ledger.summary.violationCount} variant(s) currently have a compare-at price above their 30-day lowest price. Their metafields will be marked compliant: false.`,
                `${ledger.summary.violationCount}개 옵션의 비교가가 30일 최저가를 초과했습니다. 해당 메타필드는 compliant: false로 기록됩니다.`,
              )
            : undefined
        }
        summaryLines={[
          t(
            `Writes JSON metafield inkbevel.omnibus_30d_lowest_price onto ${eligibleForSyncCount.toLocaleString()} ProductVariant record(s) in Shopify batches of 25.`,
            `Shopify ProductVariant ${eligibleForSyncCount.toLocaleString()}개에 inkbevel.omnibus_30d_lowest_price JSON 메타필드를 25개 단위 배치로 기록합니다.`,
          ),
          t(
            'Payload fields: lowestPrice30d, currency, recordedAt, compliant, windowDays (30).',
            '저장 필드: lowestPrice30d, currency, recordedAt, compliant, windowDays (30).',
          ),
        ]}
        onCancel={() => {
          setSyncConfirmOpen(false);
          setSyncError(null);
        }}
        onConfirm={handleConfirmSync}
      />
    </s-stack>
  );
}
