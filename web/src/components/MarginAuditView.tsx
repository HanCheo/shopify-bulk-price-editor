import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocale } from '../lib/i18n';
import {
  canDiscountsCombine,
  downloadAuditCsv,
  type MarginAuditScanOptions,
} from '../lib/marginAuditEngine';
import { formatMoney, isZeroDecimalCurrency } from '../lib/priceEngine';
import { scanMarginAudit, type WorkspaceSnapshot } from '../lib/storeClient';
import type {
  MarginAuditItem,
  MarginAuditRounding,
  MarginAuditScanResult,
  PlanKey,
  PlanLimits,
  ProductVariant,
  StoreDiscount,
} from '../types';
import { ConfirmModal } from './ConfirmModal';
import {
  PolarisBanner,
  PolarisCheckbox,
  PolarisNumberField,
  PolarisSearchField,
  PolarisSelect,
  ProductThumb,
} from './PolarisPrimitives';

interface Props {
  workspace: WorkspaceSnapshot;
  variants: ProductVariant[];
  currencyCode: string;
  plan: PlanKey;
  limits: PlanLimits;
  mode: 'live' | 'sandbox';
  busy: boolean;
  onApplySafePrices: (params: {
    variantIds: string[];
    options: MarginAuditScanOptions;
  }) => Promise<void>;
  onOpenPlans: () => void;
  onScanSummary?: (summary: {
    riskCount: number;
    lossCount: number;
    belowFloorCount: number;
  }) => void;
}

type RiskFilter = 'at_risk' | 'loss' | 'below_floor' | 'missing_cost' | 'all';

const PAGE_SIZE = 100;

function discountKindLabel(
  kind: StoreDiscount['kind'],
  t: (en: string, ko: string) => string,
): string {
  if (kind === 'product') return t('Product', '상품');
  if (kind === 'order') return t('Order', '주문');
  if (kind === 'shipping') return t('Shipping', '배송');
  return 'BXGY';
}

function discountKindTone(
  kind: StoreDiscount['kind'],
): JSX.IntrinsicElements['s-badge']['tone'] {
  if (kind === 'product') return 'info';
  if (kind === 'order') return 'caution';
  if (kind === 'shipping') return 'success';
  return 'warning';
}

function canRaiseItem(item: MarginAuditItem): boolean {
  return item.recommendedSafePrice !== null && item.recommendedSafePrice > item.price + 1e-6;
}

export function MarginAuditView({
  workspace,
  variants,
  currencyCode,
  plan,
  limits,
  mode,
  busy,
  onApplySafePrices,
  onOpenPlans,
  onScanSummary,
}: Props) {
  const { t } = useLocale();
  const isZeroDecimal = isZeroDecimalCurrency(currencyCode);
  const amountStep = isZeroDecimal ? 1 : 0.01;
  const amountPlaceholder = isZeroDecimal ? '0' : '0.00';

  const [feePct, setFeePct] = useState('2.9');
  const [fixedFee, setFixedFee] = useState(isZeroDecimal ? '0' : '0.30');
  const [shippingCost, setShippingCost] = useState('0');
  const [minMarginPct, setMinMarginPct] = useState('20');
  const [includeScheduled, setIncludeScheduled] = useState(false);
  const [rounding, setRounding] = useState<MarginAuditRounding>('99');

  const [riskFilter, setRiskFilter] = useState<RiskFilter>('at_risk');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const [scanResult, setScanResult] = useState<MarginAuditScanResult | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanNonce, setScanNonce] = useState(0);
  const requestIdRef = useRef(0);

  const parsedFeePct = feePct === '' ? 0 : Number(feePct);
  const parsedFixedFee = fixedFee === '' ? 0 : Number(fixedFee);
  const parsedShippingCost = shippingCost === '' ? 0 : Number(shippingCost);
  const parsedMinMarginPct = minMarginPct === '' ? 0 : Number(minMarginPct);

  const invalidAssumptions =
    !Number.isFinite(parsedFeePct) ||
    parsedFeePct < 0 ||
    parsedFeePct >= 99 ||
    !Number.isFinite(parsedFixedFee) ||
    parsedFixedFee < 0 ||
    !Number.isFinite(parsedShippingCost) ||
    parsedShippingCost < 0 ||
    !Number.isFinite(parsedMinMarginPct) ||
    parsedMinMarginPct < 0 ||
    parsedMinMarginPct >= 99 ||
    parsedFeePct + parsedMinMarginPct >= 99;

  const scanOptions = useMemo<MarginAuditScanOptions>(
    () => ({
      feePct: parsedFeePct,
      fixedFee: parsedFixedFee,
      shippingCost: parsedShippingCost,
      minMarginPct: parsedMinMarginPct,
      includeScheduled,
      rounding,
    }),
    [
      parsedFeePct,
      parsedFixedFee,
      parsedShippingCost,
      parsedMinMarginPct,
      includeScheduled,
      rounding,
    ],
  );

  // Auto-scan on mount, assumption edits, and after catalog updates
  useEffect(() => {
    if (invalidAssumptions) return;
    const reqId = ++requestIdRef.current;
    const timer = window.setTimeout(() => {
      setScanning(true);
      setScanError(null);
      void scanMarginAudit(scanOptions, workspace)
        .then((res) => {
          if (reqId !== requestIdRef.current) return;
          setScanResult(res);
          const riskCount = res.summary.lossCount + res.summary.belowFloorCount;
          onScanSummary?.({
            riskCount,
            lossCount: res.summary.lossCount,
            belowFloorCount: res.summary.belowFloorCount,
          });
          // Keep selection restricted to still-actionable variant IDs
          const actionableIds = new Set(res.items.filter(canRaiseItem).map((i) => i.variantId));
          setSelectedIds((prev) => {
            if (prev.size === 0) return prev;
            const next = new Set<string>();
            for (const id of prev) {
              if (actionableIds.has(id)) next.add(id);
            }
            return next;
          });
        })
        .catch((err: Error) => {
          if (reqId !== requestIdRef.current) return;
          setScanError(err.message);
        })
        .finally(() => {
          if (reqId === requestIdRef.current) setScanning(false);
        });
    }, scanResult === null ? 0 : 180);

    return () => window.clearTimeout(timer);
  }, [scanOptions, variants, workspace.discounts, scanNonce, invalidAssumptions]);

  const imageByVariantId = useMemo(
    () => new Map(variants.map((v) => [v.id, v.imageUrl ?? null])),
    [variants],
  );

  const combinableDiscountIds = useMemo(() => {
    const out = new Set<string>();
    const list = scanResult?.discounts ?? [];
    for (let i = 0; i < list.length; i++) {
      for (let j = 0; j < list.length; j++) {
        if (i !== j && canDiscountsCombine(list[i], list[j])) {
          out.add(list[i].id);
          break;
        }
      }
    }
    return out;
  }, [scanResult?.discounts]);

  const filteredItems = useMemo(() => {
    const items = scanResult?.items ?? [];
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (riskFilter === 'at_risk' && item.riskStatus !== 'loss' && item.riskStatus !== 'below_floor') {
        return false;
      }
      if (riskFilter === 'loss' && item.riskStatus !== 'loss') return false;
      if (riskFilter === 'below_floor' && item.riskStatus !== 'below_floor') return false;
      if (riskFilter === 'missing_cost' && item.riskStatus !== 'missing_cost') return false;
      if (q) {
        const stackHay = item.worstCaseStack
          .map((s) => `${s.title} ${s.code ?? ''}`)
          .join(' ');
        const hay = `${item.title} ${item.variantTitle} ${item.sku} ${stackHay}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [scanResult?.items, riskFilter, search]);

  const visibleItems = filteredItems.slice(0, visibleCount);
  const remainingCount = Math.max(0, filteredItems.length - visibleItems.length);

  const actionableItems = useMemo(
    () => (scanResult?.items ?? []).filter(canRaiseItem),
    [scanResult?.items],
  );
  const actionableVisibleItems = useMemo(
    () => visibleItems.filter(canRaiseItem),
    [visibleItems],
  );
  const selectedActionableItems = useMemo(
    () => actionableItems.filter((item) => selectedIds.has(item.variantId)),
    [actionableItems, selectedIds],
  );

  const selectedVisibleCount = actionableVisibleItems.filter((i) =>
    selectedIds.has(i.variantId),
  ).length;
  const allVisibleSelected =
    actionableVisibleItems.length > 0 && selectedVisibleCount === actionableVisibleItems.length;
  const someVisibleSelected = selectedVisibleCount > 0 && !allVisibleSelected;

  // Live Free plan sees complete diagnostic report; 1-click apply & CSV prompt upgrade.
  // Interactive Sandbox executes end-to-end so merchants can test full workflow + rollback.
  const isLiveFreePlan = mode === 'live' && plan === 'free';
  const exceedsJobCap =
    mode === 'live' && selectedActionableItems.length > limits.maxVariantsPerJob;

  function handleExportCsv() {
    if (isLiveFreePlan) {
      onOpenPlans();
      return;
    }
    const rowsToExport =
      selectedActionableItems.length > 0 ? selectedActionableItems : filteredItems;
    downloadAuditCsv(
      `inkbevel-margin-risk-audit-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Product',
        'Variant',
        'SKU',
        'Risk Status',
        'Live Price',
        'Unit Cost',
        'Worst-Case Stack',
        'Stacked Discount Total',
        'Shipping Absorbed',
        'Effective Checkout Price',
        'Payment Fee',
        'Net Profit',
        'Net Margin %',
        'Recommended Safe Price',
        'BXGY Warnings',
      ],
      rowsToExport.map((item) => [
        item.title,
        item.variantTitle,
        item.sku,
        item.riskStatus,
        item.price,
        item.unitCost ?? '',
        item.worstCaseStack
          .map((s) => (s.code ? `${s.code} (${s.valueLabel})` : `${s.title} (${s.valueLabel})`))
          .join(' + '),
        item.stackedDiscountTotal,
        item.shippingAbsorbed,
        item.effectiveCheckoutPrice,
        item.paymentFee,
        item.netProfit ?? '',
        item.netMarginPct ?? '',
        item.recommendedSafePrice ?? '',
        item.bxgyWarnings.join('; '),
      ]),
    );
  }

  function handleClickApply() {
    if (isLiveFreePlan) {
      onOpenPlans();
      return;
    }
    if (selectedActionableItems.length === 0 || exceedsJobCap) return;
    setConfirmOpen(true);
  }

  async function handleConfirmApply() {
    setConfirmOpen(false);
    await onApplySafePrices({
      variantIds: selectedActionableItems.map((i) => i.variantId),
      options: scanOptions,
    });
    setSelectedIds(new Set());
    setScanNonce((n) => n + 1);
  }

  const summary = scanResult?.summary;
  const atRiskTotal = (summary?.lossCount ?? 0) + (summary?.belowFloorCount ?? 0);

  return (
    <s-stack direction="block" gap="base">
      {isLiveFreePlan && (
        <PolarisBanner
          tone="info"
          action={{ content: t('Upgrade Plan', '플랜 업그레이드'), onAction: onOpenPlans }}
        >
          <s-paragraph>
            {t(
              'Full discount-stacking margin diagnostics are included free. Upgrade to a paid plan to apply 1-click Safe Floor Prices (with automatic rollback snapshots) and export Risk Audit CSVs.',
              '할인 중첩 마진 진단은 무료 플랜에서도 전체 확인할 수 있습니다. 1-클릭 안전 하한가 일괄 적용(자동 복원 스냅샷 포함)과 CSV 내보내기는 유료 플랜에서 지원됩니다.',
            )}
          </s-paragraph>
        </PolarisBanner>
      )}

      {mode === 'sandbox' && plan === 'free' && (
        <PolarisBanner tone="info">
          <s-paragraph>
            {t(
              'Interactive Sandbox: 1-click Safe Floor Price updates, 1-Click Rollback snapshots, and Risk Audit CSV export are unlocked here to test end-to-end (live Shopify stores require a paid plan).',
              '인터랙티브 샌드박스: 실제 스토어에서는 유료 플랜 기능인 1-클릭 안전 하한가 적용, 복원 스냅샷 생성, CSV 내보내기를 여기서 바로 테스트할 수 있습니다.',
            )}
          </s-paragraph>
        </PolarisBanner>
      )}

      {scanError && (
        <PolarisBanner tone="critical">
          <s-paragraph>{scanError}</s-paragraph>
        </PolarisBanner>
      )}

      {/* Executive Risk Summary Strip */}
      <div className="audit-kpi-grid" aria-label={t('Margin risk summary', '마진 위험 요약')}>
        <div className="audit-kpi-card">
          <span className="audit-kpi-label">{t('Loss SKUs', '적자 위험')}</span>
          <span
            className={`audit-kpi-value tabular ${
              (summary?.lossCount ?? 0) > 0 ? 'audit-tone-critical' : ''
            }`}
          >
            {summary ? summary.lossCount.toLocaleString() : '—'}
          </span>
          <span className="audit-kpi-meta">
            {t('Net profit below $0 under stack', '중첩 할인 시 순이익 0 미만')}
          </span>
        </div>

        <div className="audit-kpi-card">
          <span className="audit-kpi-label">{t('Below Floor', '하한 미달')}</span>
          <span
            className={`audit-kpi-value tabular ${
              (summary?.belowFloorCount ?? 0) > 0 ? 'audit-tone-warning' : ''
            }`}
          >
            {summary ? summary.belowFloorCount.toLocaleString() : '—'}
          </span>
          <span className="audit-kpi-meta">
            {t(
              `Below ${parsedMinMarginPct}% target net margin`,
              `목표 순마진 ${parsedMinMarginPct}% 미만`,
            )}
          </span>
        </div>

        <div className="audit-kpi-card">
          <span className="audit-kpi-label">{t('Combinable Discounts', '중첩 가능 할인')}</span>
          <span className="audit-kpi-value tabular">
            {summary
              ? `${summary.combinableDiscountCount} / ${summary.activeDiscountCount}`
              : '—'}
          </span>
          <span className="audit-kpi-meta">
            {t('Discounts that stack at checkout', '체크아웃에서 중첩되는 규칙')}
          </span>
        </div>

        <div className="audit-kpi-card">
          <span className="audit-kpi-label">{t('Worst Unit Loss', '최대 건당 손실')}</span>
          <span
            className={`audit-kpi-value tabular ${
              (summary?.worstUnitLoss ?? 0) > 0
                ? 'audit-tone-critical'
                : summary
                  ? 'audit-tone-success'
                  : ''
            }`}
          >
            {summary
              ? summary.worstUnitLoss > 0
                ? `-${formatMoney(summary.worstUnitLoss, currencyCode)}`
                : formatMoney(0, currencyCode)
              : '—'}
          </span>
          <span className="audit-kpi-meta">
            {summary && summary.worstUnitLoss > 0
              ? t('Per unit on worst-case SKU', '최악 SKU 기준 개당 손실')
              : t('No unit losses detected', '적자 SKU 없음')}
          </span>
        </div>
      </div>

      <div className="ink-split">
        <div className="ink-split-panel">
          <s-stack direction="block" gap="base">
            <s-section accessibilityLabel={t('Simulation assumptions', '시뮬레이션 가정')}>
              <div className="form-stack">
                <div className="table-toolbar-row">
                  <s-heading>{t('Simulation Assumptions', '시뮬레이션 가정')}</s-heading>
                  <s-button
                    variant="secondary"
                    icon="refresh"
                    loading={scanning || undefined}
                    disabled={invalidAssumptions || undefined}
                    onClick={() => setScanNonce((n) => n + 1)}
                  >
                    {t('Rescan', '재진단')}
                  </s-button>
                </div>

                <div className="form-grid-2">
                  <PolarisNumberField
                    id="audit-fee-pct"
                    label={t('Payment fee %', '결제 수수료 %')}
                    min={0}
                    max={95}
                    step={0.1}
                    placeholder="2.9"
                    value={feePct}
                    onChange={setFeePct}
                  />
                  <PolarisNumberField
                    id="audit-fixed-fee"
                    label={t(`Fixed fee (${currencyCode})`, `고정 수수료 (${currencyCode})`)}
                    min={0}
                    step={amountStep}
                    placeholder={amountPlaceholder}
                    value={fixedFee}
                    onChange={setFixedFee}
                  />
                </div>

                <div className="form-grid-2">
                  <PolarisNumberField
                    id="audit-ship-cost"
                    label={t(`Shipping subsidy (${currencyCode})`, `무료배송 부담비 (${currencyCode})`)}
                    min={0}
                    step={amountStep}
                    placeholder={amountPlaceholder}
                    value={shippingCost}
                    onChange={setShippingCost}
                  />
                  <PolarisNumberField
                    id="audit-min-margin"
                    label={t('Target floor margin %', '목표 하한 마진 %')}
                    min={0}
                    max={95}
                    step={0.5}
                    placeholder="20"
                    value={minMarginPct}
                    onChange={setMinMarginPct}
                  />
                </div>

                <s-text color="subdued">
                  {t(
                    'Shipping subsidy is deducted when a Free Shipping discount stacks with the promotion; otherwise customers pay shipping.',
                    '무료배송 할인이 중첩될 때만 판매자 부담 배송비가 순이익에서 차감됩니다. 미중첩 시 고객 부담으로 계산됩니다.',
                  )}
                </s-text>

                <PolarisSelect
                  id="audit-rounding"
                  label={t('Safe price rounding', '안전가 끝자리 반올림')}
                  value={rounding}
                  options={[
                    {
                      value: 'none',
                      label: isZeroDecimal
                        ? t('Exact whole unit', '정확한 정수 단위')
                        : t('Exact cent', '정확한 소수점 단위'),
                    },
                    {
                      value: '99',
                      label: isZeroDecimal
                        ? t('Charm 900 / 90', '끝자리 900 / 90')
                        : t('End in .99', '.99 끝자리'),
                    },
                  ]}
                  onChange={(val) => setRounding(val === '99' ? '99' : 'none')}
                />

                <PolarisCheckbox
                  label={t('Include scheduled discounts', '예약된 할인 포함')}
                  checked={includeScheduled}
                  onChange={setIncludeScheduled}
                />

                {invalidAssumptions && (
                  <s-text tone="critical">
                    {t(
                      'Payment fee % + target floor margin % must stay under 99%, and costs cannot be negative.',
                      '결제 수수료 %와 목표 하한 마진 %의 합은 99% 미만이어야 하며, 비용은 0 이상이어야 합니다.',
                    )}
                  </s-text>
                )}
              </div>
            </s-section>

            <s-section accessibilityLabel={t('Detected store discounts', '감지된 스토어 할인')}>
              <div className="form-stack">
                <div className="table-toolbar-row">
                  <s-heading>{t('Store Discounts', '감지된 스토어 할인')}</s-heading>
                  <s-badge tone="info">
                    {t(
                      `${scanResult?.discounts.length ?? 0} scanned`,
                      `${scanResult?.discounts.length ?? 0}개 분석`,
                    )}
                  </s-badge>
                </div>

                {!scanResult ? (
                  <div className="form-stack">
                    <div className="skeleton-bar" style={{ width: '90%', height: 42 }} />
                    <div className="skeleton-bar" style={{ width: '100%', height: 42 }} />
                    <div className="skeleton-bar" style={{ width: '85%', height: 42 }} />
                  </div>
                ) : scanResult.discounts.length === 0 ? (
                  <s-paragraph color="subdued">
                    {t(
                      'No active store discounts found. Margins reflect list price minus payment fees.',
                      '활성화된 스토어 할인이 없습니다. 판매가에서 수수료만 차감해 계산합니다.',
                    )}
                  </s-paragraph>
                ) : (
                  <div className="audit-discount-list">
                    {scanResult.discounts.map((d) => {
                      const stacks = combinableDiscountIds.has(d.id);
                      return (
                        <div key={d.id} className="audit-discount-item">
                          <div className="table-toolbar-row">
                            <s-stack direction="inline" gap="small-200" alignItems="center">
                              <s-text type="strong">{d.title}</s-text>
                              {d.code && (
                                <span className="audit-code-tag mono">{d.code}</span>
                              )}
                            </s-stack>
                            <s-text type="strong" fontVariantNumeric="tabular-nums">
                              {d.valueLabel}
                            </s-text>
                          </div>
                          <div className="audit-badge-row">
                            <s-badge tone={discountKindTone(d.kind)}>
                              {discountKindLabel(d.kind, t)}
                            </s-badge>
                            <s-badge tone="neutral">
                              {d.type === 'automatic'
                                ? t('Auto', '자동')
                                : t('Code', '코드')}
                            </s-badge>
                            {d.status === 'SCHEDULED' && (
                              <s-badge tone="info">{t('Scheduled', '예약')}</s-badge>
                            )}
                            <s-badge tone={stacks ? 'warning' : 'neutral'}>
                              {stacks ? t('Stacks', '중첩 가능') : t('Standalone', '단독 적용')}
                            </s-badge>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </s-section>
          </s-stack>
        </div>

        <div className="ink-split-main">
          <s-section
            padding="none"
            accessibilityLabel={t('SKU margin risk table', 'SKU 마진 위험 테이블')}
          >
            <s-table variant="auto">
              <div slot="filters">
                <div className="table-filters-bar">
                  <div className="table-toolbar-row">
                    <div className="audit-filter-pills" role="group" aria-label={t('Risk filter', '위험 필터')}>
                      <s-press-button
                        variant="secondary"
                        pressed={riskFilter === 'at_risk' || undefined}
                        onClick={() => {
                          setRiskFilter('at_risk');
                          setVisibleCount(PAGE_SIZE);
                        }}
                      >
                        {t(`At Risk (${atRiskTotal})`, `위험 전체 (${atRiskTotal})`)}
                      </s-press-button>
                      <s-press-button
                        variant="secondary"
                        pressed={riskFilter === 'loss' || undefined}
                        onClick={() => {
                          setRiskFilter('loss');
                          setVisibleCount(PAGE_SIZE);
                        }}
                      >
                        {t(
                          `Loss Only (${summary?.lossCount ?? 0})`,
                          `적자만 (${summary?.lossCount ?? 0})`,
                        )}
                      </s-press-button>
                      <s-press-button
                        variant="secondary"
                        pressed={riskFilter === 'below_floor' || undefined}
                        onClick={() => {
                          setRiskFilter('below_floor');
                          setVisibleCount(PAGE_SIZE);
                        }}
                      >
                        {t(
                          `Below Floor (${summary?.belowFloorCount ?? 0})`,
                          `하한 미달 (${summary?.belowFloorCount ?? 0})`,
                        )}
                      </s-press-button>
                      <s-press-button
                        variant="secondary"
                        pressed={riskFilter === 'missing_cost' || undefined}
                        onClick={() => {
                          setRiskFilter('missing_cost');
                          setVisibleCount(PAGE_SIZE);
                        }}
                      >
                        {t(
                          `Missing Cost (${summary?.missingCostCount ?? 0})`,
                          `원가 누락 (${summary?.missingCostCount ?? 0})`,
                        )}
                      </s-press-button>
                      <s-press-button
                        variant="secondary"
                        pressed={riskFilter === 'all' || undefined}
                        onClick={() => {
                          setRiskFilter('all');
                          setVisibleCount(PAGE_SIZE);
                        }}
                      >
                        {t(
                          `All (${summary?.totalVariants ?? variants.length})`,
                          `전체 (${summary?.totalVariants ?? variants.length})`,
                        )}
                      </s-press-button>
                    </div>

                    <div className="audit-search-box">
                      <PolarisSearchField
                        id="audit-search"
                        label={t('Search SKUs or discount codes', 'SKU 또는 할인 코드 검색')}
                        labelHidden
                        placeholder={t('Search SKU, product, or discount…', 'SKU, 상품, 할인 코드 검색…')}
                        value={search}
                        onChange={(val) => {
                          setSearch(val);
                          setVisibleCount(PAGE_SIZE);
                        }}
                      />
                    </div>
                  </div>
                </div>

                <div className="table-meta-bar">
                  <s-stack direction="inline" gap="small" alignItems="center">
                    <s-text color="subdued" fontVariantNumeric="tabular-nums">
                      {t(
                        `${filteredItems.length} shown · ${selectedActionableItems.length} selected for safe floor`,
                        `${filteredItems.length}개 표시 · 안전 하한가 적용 선택 ${selectedActionableItems.length}개`,
                      )}
                    </s-text>
                    {actionableItems.length > 0 && (
                      <s-button
                        variant="tertiary"
                        onClick={() =>
                          setSelectedIds(
                            selectedActionableItems.length === actionableItems.length
                              ? new Set()
                              : new Set(actionableItems.map((i) => i.variantId)),
                          )
                        }
                      >
                        {selectedActionableItems.length === actionableItems.length
                          ? t('Clear selection', '선택 해제')
                          : t(
                              `Select all ${actionableItems.length} risky SKUs`,
                              `위험 SKU ${actionableItems.length}개 전체 선택`,
                            )}
                      </s-button>
                    )}
                  </s-stack>

                  <s-stack direction="inline" gap="small" alignItems="center">
                    <s-button
                      variant="secondary"
                      icon="export"
                      disabled={!scanResult || filteredItems.length === 0 || undefined}
                      onClick={handleExportCsv}
                    >
                      {isLiveFreePlan
                        ? t('Export CSV (Paid)', 'CSV 내보내기 (유료)')
                        : t('Export Risk Audit CSV', '위험 진단 CSV')}
                    </s-button>
                    <s-button
                      variant="primary"
                      icon="shield-check-mark"
                      loading={busy || undefined}
                      disabled={
                        !isLiveFreePlan &&
                        (busy || selectedActionableItems.length === 0 || exceedsJobCap)
                          ? true
                          : undefined
                      }
                      onClick={handleClickApply}
                    >
                      {isLiveFreePlan
                        ? t('Apply Safe Floor Prices (Paid)', '안전 하한가 적용 (유료)')
                        : selectedActionableItems.length > 0
                          ? t(
                              `Apply Safe Floor Prices (${selectedActionableItems.length})`,
                              `안전 하한가 적용 (${selectedActionableItems.length}개)`,
                            )
                          : t('Apply Safe Floor Prices', '안전 하한가 적용')}
                    </s-button>
                  </s-stack>
                </div>

                {exceedsJobCap && (
                  <s-box padding="small">
                    <PolarisBanner
                      tone="warning"
                      action={{ content: t('View Plans', '플랜 보기'), onAction: onOpenPlans }}
                    >
                      <s-paragraph>
                        {t(
                          `Your ${limits.name} plan allows up to ${limits.maxVariantsPerJob.toLocaleString()} variants per job (${selectedActionableItems.length.toLocaleString()} selected).`,
                          `현재 ${limits.name} 플랜은 작업당 최대 ${limits.maxVariantsPerJob.toLocaleString()}개 옵션까지 적용할 수 있습니다 (${selectedActionableItems.length.toLocaleString()}개 선택됨).`,
                        )}
                      </s-paragraph>
                    </PolarisBanner>
                  </s-box>
                )}
              </div>

              {!scanResult ? (
                <s-table-body>
                  {Array.from({ length: 6 }).map((_, idx) => (
                    <s-table-row key={idx}>
                      <s-table-cell>
                        <div className="skeleton-table-row" style={{ borderBottom: 'none', padding: 0 }}>
                          <div className="skeleton-thumb" />
                          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <div className="skeleton-bar" style={{ width: '44%' }} />
                            <div className="skeleton-bar" style={{ width: '28%', height: 10 }} />
                          </div>
                          <div className="skeleton-bar" style={{ width: 90 }} />
                          <div className="skeleton-bar" style={{ width: 72 }} />
                        </div>
                      </s-table-cell>
                    </s-table-row>
                  ))}
                </s-table-body>
              ) : filteredItems.length === 0 ? (
                <s-table-body>
                  <s-table-row>
                    <s-table-cell>
                      <s-box padding="large">
                        <s-stack direction="block" gap="small-200" alignItems="center">
                          <s-heading>
                            {riskFilter === 'at_risk' && atRiskTotal === 0
                              ? t(
                                  'All priced SKUs clear your margin floor',
                                  '모든 원가 입력 SKU가 목표 마진 하한을 충족합니다',
                                )
                              : t('No SKUs match this filter', '조건에 맞는 SKU가 없습니다')}
                          </s-heading>
                          <s-paragraph color="subdued">
                            {riskFilter === 'at_risk' && atRiskTotal === 0
                              ? t(
                                  'Switch to All to inspect healthy buffers or toggle scheduled discounts to stress-test upcoming promos.',
                                  '전체 보기로 전환해 여유 마진을 확인하거나, 예약된 할인 포함을 켜서 예정 프로모션을 점검하세요.',
                                )
                              : t(
                                  'Clear search or select another risk bucket above.',
                                  '검색어를 지우거나 위에서 다른 위험 필터를 선택하세요.',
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
                    <s-table-header>
                      <PolarisCheckbox
                        label={t('Select all visible risky SKUs', '표시된 위험 SKU 전체 선택')}
                        labelHidden
                        disabled={actionableVisibleItems.length === 0}
                        checked={allVisibleSelected}
                        indeterminate={someVisibleSelected}
                        onChange={(checked) => {
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            for (const item of actionableVisibleItems) {
                              if (checked) next.add(item.variantId);
                              else next.delete(item.variantId);
                            }
                            return next;
                          });
                        }}
                      />
                    </s-table-header>
                    <s-table-header listSlot="primary">
                      {t('Variant', '상품 / 옵션')}
                    </s-table-header>
                    <s-table-header format="currency">{t('Live Price', '현재가')}</s-table-header>
                    <s-table-header format="currency">{t('Unit Cost', '원가')}</s-table-header>
                    <s-table-header>{t('Worst-Case Stacked Discounts', '최악 할인 중첩')}</s-table-header>
                    <s-table-header format="currency">{t('Checkout', '결제가')}</s-table-header>
                    <s-table-header format="numeric">{t('Net Profit / Margin', '순이익 · 마진')}</s-table-header>
                    <s-table-header format="currency">{t('Safe Floor Price', '권장 안전가')}</s-table-header>
                  </s-table-header-row>

                  <s-table-body>
                    {visibleItems.map((item) => {
                      const raisable = canRaiseItem(item);
                      const raiseDelta =
                        raisable && item.recommendedSafePrice !== null
                          ? item.recommendedSafePrice - item.price
                          : 0;
                      const profitTone =
                        item.riskStatus === 'loss'
                          ? 'critical'
                          : item.riskStatus === 'below_floor'
                            ? 'warning'
                            : item.riskStatus === 'healthy'
                              ? 'success'
                              : 'neutral';

                      return (
                        <s-table-row key={item.variantId}>
                          <s-table-cell>
                            <PolarisCheckbox
                              label={t(
                                `Select ${item.title} ${item.variantTitle}`,
                                `${item.title} ${item.variantTitle} 선택`,
                              )}
                              labelHidden
                              disabled={!raisable}
                              checked={raisable && selectedIds.has(item.variantId)}
                              onChange={(checked) => {
                                setSelectedIds((prev) => {
                                  const next = new Set(prev);
                                  if (checked) next.add(item.variantId);
                                  else next.delete(item.variantId);
                                  return next;
                                });
                              }}
                            />
                          </s-table-cell>

                          <s-table-cell>
                            <div className="product-cell">
                              <ProductThumb
                                src={imageByVariantId.get(item.variantId)}
                                alt={item.title}
                              />
                              <div className="product-cell-text">
                                <s-text type="strong">{item.title}</s-text>
                                <s-text color="subdued">
                                  {item.variantTitle}
                                  {item.sku ? ` · ${item.sku}` : ''}
                                </s-text>
                              </div>
                            </div>
                          </s-table-cell>

                          <s-table-cell>
                            <s-text fontVariantNumeric="tabular-nums">
                              {formatMoney(item.price, currencyCode)}
                            </s-text>
                          </s-table-cell>

                          <s-table-cell>
                            <s-text
                              color={item.unitCost === null ? 'subdued' : 'base'}
                              fontVariantNumeric="tabular-nums"
                            >
                              {item.unitCost !== null
                                ? formatMoney(item.unitCost, currencyCode)
                                : t('Missing', '없음')}
                            </s-text>
                          </s-table-cell>

                          <s-table-cell>
                            <div className="audit-stack-cell">
                              {item.worstCaseStack.length === 0 ? (
                                <s-text color="subdued">{t('No discount', '할인 없음')}</s-text>
                              ) : (
                                <>
                                  <div className="audit-badge-row">
                                    {item.worstCaseStack.map((entry) => (
                                      <s-badge key={entry.id} tone={discountKindTone(entry.kind)}>
                                        {entry.code ? entry.code : entry.title}
                                        {entry.discountAmount > 0
                                          ? ` (-${formatMoney(entry.discountAmount, currencyCode)})`
                                          : ''}
                                      </s-badge>
                                    ))}
                                  </div>
                                  <s-text color="subdued" fontVariantNumeric="tabular-nums">
                                    {t('Total off', '총 할인')}: -
                                    {formatMoney(item.stackedDiscountTotal, currencyCode)}
                                    {item.shippingAbsorbed > 0
                                      ? ` · ${t('Ship', '배송')} -${formatMoney(item.shippingAbsorbed, currencyCode)}`
                                      : ''}
                                  </s-text>
                                </>
                              )}
                              {item.bxgyWarnings.length > 0 && (
                                <s-badge tone="warning" icon="alert-triangle">
                                  {t(
                                    `BXGY overlap: ${item.bxgyWarnings.join(', ')}`,
                                    `BXGY 중첩 주의: ${item.bxgyWarnings.join(', ')}`,
                                  )}
                                </s-badge>
                              )}
                            </div>
                          </s-table-cell>

                          <s-table-cell>
                            <div className="audit-stack-cell">
                              <s-text fontVariantNumeric="tabular-nums">
                                {formatMoney(item.effectiveCheckoutPrice, currencyCode)}
                              </s-text>
                              <s-text color="subdued" fontVariantNumeric="tabular-nums">
                                {t('Fee', '수수료')} {formatMoney(item.paymentFee, currencyCode)}
                              </s-text>
                            </div>
                          </s-table-cell>

                          <s-table-cell>
                            {item.netProfit !== null && item.netMarginPct !== null ? (
                              <div className="audit-stack-cell">
                                <s-text
                                  type="strong"
                                  tone={profitTone}
                                  fontVariantNumeric="tabular-nums"
                                >
                                  {item.netProfit < 0
                                    ? `-${formatMoney(Math.abs(item.netProfit), currencyCode)}`
                                    : `+${formatMoney(item.netProfit, currencyCode)}`}
                                </s-text>
                                <s-text tone={profitTone} fontVariantNumeric="tabular-nums">
                                  {item.netMarginPct.toFixed(1)}%
                                </s-text>
                              </div>
                            ) : (
                              <s-badge tone="neutral">{t('Missing cost', '원가 누락')}</s-badge>
                            )}
                          </s-table-cell>

                          <s-table-cell>
                            {raisable && item.recommendedSafePrice !== null ? (
                              <div className="audit-stack-cell">
                                <s-text type="strong" fontVariantNumeric="tabular-nums">
                                  {formatMoney(item.recommendedSafePrice, currencyCode)}
                                </s-text>
                                <s-text tone="info" fontVariantNumeric="tabular-nums">
                                  +{formatMoney(raiseDelta, currencyCode)}
                                </s-text>
                              </div>
                            ) : item.riskStatus === 'healthy' ? (
                              <s-badge tone="success">{t('Safe', '안전')}</s-badge>
                            ) : item.unitCost === null ? (
                              <s-text color="subdued">—</s-text>
                            ) : (
                              <s-badge tone="critical">{t('100% off', '100% 할인')}</s-badge>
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
                    `Showing ${visibleItems.length} of ${filteredItems.length} variants`,
                    `${filteredItems.length}개 중 ${visibleItems.length}개 표시`,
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
        </div>
      </div>

      <ConfirmModal
        id="margin-audit-apply-safe-modal"
        open={confirmOpen}
        title={t('Apply Safe Floor Prices', '안전 하한가 일괄 적용')}
        confirmLabel={t(
          `Raise ${selectedActionableItems.length} variant(s) to safe floor`,
          `${selectedActionableItems.length}개 옵션 안전가 적용`,
        )}
        loading={busy}
        summaryLines={[
          t(
            `Raising ${selectedActionableItems.length.toLocaleString()} SKU(s) to guarantee at least ${parsedMinMarginPct}% net margin even under the worst-case active discount stack.`,
            `최악의 할인 중첩 조건에서도 최소 순마진 ${parsedMinMarginPct}% 이상을 보장하도록 ${selectedActionableItems.length.toLocaleString()}개 SKU의 판매가를 인상합니다.`,
          ),
          t(
            `Assumptions: ${parsedFeePct}% + ${formatMoney(parsedFixedFee, currencyCode)} payment fee${parsedShippingCost > 0 ? `, ${formatMoney(parsedShippingCost, currencyCode)} shipping subsidy` : ''}${rounding === '99' ? ', .99 rounding' : ''}.`,
            `적용 가정: 결제 수수료 ${parsedFeePct}% + ${formatMoney(parsedFixedFee, currencyCode)}${parsedShippingCost > 0 ? `, 무료배송 부담비 ${formatMoney(parsedShippingCost, currencyCode)}` : ''}${rounding === '99' ? ', .99 반올림' : ''}.`,
          ),
          t(
            'Prices are recomputed server-side, stale compare-at prices below the new price are cleared automatically, and a full 1-Click Rollback snapshot is recorded.',
            '안전가는 서버에서 재계산되며, 새 판매가 이하의 비교 가격은 자동 정리되고 1-클릭 복원 스냅샷이 저장됩니다.',
          ),
        ]}
        bulletItems={selectedActionableItems.slice(0, 5).map((item) =>
          `${item.title} (${item.variantTitle}): ${formatMoney(item.price, currencyCode)} → ${formatMoney(item.recommendedSafePrice ?? item.price, currencyCode)}`,
        )}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={handleConfirmApply}
      />
    </s-stack>
  );
}
