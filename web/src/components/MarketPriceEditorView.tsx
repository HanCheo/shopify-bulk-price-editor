import { useMemo, useState } from 'react';
import { Check, Globe, RotateCcw } from 'lucide-react';
import { useLocale } from '../lib/i18n';
import {
  computeMarketPriceSnapshot,
  filterVariants,
  formatMoney,
  summarizeMarketPriceRule,
} from '../lib/priceEngine';
import type {
  FilterSpec,
  MarketCatalogInfo,
  MarketPriceRule,
  PlanLimits,
  ProductVariant,
} from '../types';
import { EMPTY_FILTER, FilterBar } from './FilterBar';
import { SearchableSelect } from './SearchableSelect';

interface Props {
  variants: ProductVariant[];
  markets: MarketCatalogInfo[];
  currencyCode: string;
  limits: PlanLimits;
  busy: boolean;
  onApply: (params: {
    title: string;
    priceListId: string;
    targets: ProductVariant[];
    rule: MarketPriceRule;
  }) => Promise<void>;
  onOpenPlans: () => void;
}

const PREVIEW_PAGE_SIZE = 100;

const DEFAULT_MARKET_RULE: MarketPriceRule = {
  mode: 'apply',
  op: 'decrease_pct',
  value: 10,
  compareAtMode: 'keep',
  compareAtPct: 25,
  rounding: '99',
};

function formatMarketAdjustment(market: MarketCatalogInfo): string {
  const val = market.adjustmentValue ?? 0;
  if (!val) return 'Base rate (+0%)';
  const sign = market.adjustmentType === 'PERCENTAGE_DECREASE' ? '-' : '+';
  return `Auto ${sign}${val}%`;
}

export function MarketPriceEditorView({
  variants,
  markets,
  currencyCode,
  limits,
  busy,
  onApply,
  onOpenPlans,
}: Props) {
  const { t } = useLocale();
  const [selectedPriceListId, setSelectedPriceListId] = useState(
    markets[0]?.priceListId ?? '',
  );
  const [filter, setFilter] = useState<FilterSpec>(EMPTY_FILTER);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [rule, setRule] = useState<MarketPriceRule>(DEFAULT_MARKET_RULE);
  const [jobTitle, setJobTitle] = useState('');
  const [visibleCount, setVisibleCount] = useState(PREVIEW_PAGE_SIZE);

  const selectedMarket =
    markets.find((m) => m.priceListId === selectedPriceListId) ?? markets[0] ?? null;

  const filtered = useMemo(() => filterVariants(variants, filter), [variants, filter]);
  const activeTargets = useMemo(
    () => (selectedIds.size > 0 ? filtered.filter((v) => selectedIds.has(v.id)) : filtered),
    [filtered, selectedIds],
  );

  const { previews, fixedCount } = useMemo(() => {
    if (!selectedMarket) return { previews: [], fixedCount: 0 };
    let fixed = 0;
    const items = activeTargets.map((variant) => {
      const snapshot = computeMarketPriceSnapshot(variant, selectedMarket, rule);
      if (snapshot.prevMarketFixed) fixed++;
      return { variant, snapshot };
    });
    return { previews: items, fixedCount: fixed };
  }, [activeTargets, selectedMarket, rule]);

  if (!selectedMarket) {
    return (
      <section className="panel">
        <div className="empty-state">
          <Globe size={28} aria-hidden="true" />
          <h3>{t('No Shopify Markets found', '설정된 Shopify 마켓이 없습니다')}</h3>
          <p>
            {t(
              'Configure international markets in Shopify Admin to adjust per-market price lists.',
              'Shopify 관리자에서 해외 마켓을 설정하면 마켓별 가격표를 조정할 수 있습니다.',
            )}
          </p>
        </div>
      </section>
    );
  }

  const visiblePreviews = previews.slice(0, visibleCount);
  const remainingCount = Math.max(0, previews.length - visiblePreviews.length);

  function handleFilterChange(next: FilterSpec) {
    setFilter(next);
    setVisibleCount(PREVIEW_PAGE_SIZE);
  }
  const summaryText = summarizeMarketPriceRule(
    rule,
    selectedMarket.title,
    selectedMarket.currencyCode,
  );

  function toggleId(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div>
      {!limits.allowMarketPrices && (
        <div className="plan-gate-banner" role="status">
          <span>
            {t(
              'Market Price Editor requires the Scale plan. Preview fixed overrides below or upgrade to apply live.',
              '마켓 가격 편집기는 Scale 플랜에서 적용할 수 있습니다. 아래에서 미리보기를 확인하거나 플랜을 업그레이드하세요.',
            )}
          </span>
          <button type="button" className="btn btn-primary btn-sm" onClick={onOpenPlans}>
            {t('View Plans', '플랜 보기')}
          </button>
        </div>
      )}

      <FilterBar
        variants={variants}
        filtered={filtered}
        selectedIds={selectedIds}
        filter={filter}
        onChange={handleFilterChange}
        onSelectAllFiltered={() => setSelectedIds(new Set(filtered.map((v) => v.id)))}
        onClearSelection={() => setSelectedIds(new Set())}
      />

      <div className="workspace-grid">
        <aside className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">{t('Market Price Rules', '마켓 가격 규칙')}</h2>
              <p className="panel-subtitle">
                {t('Override or reset fixed prices per Shopify Market', 'Shopify 마켓별 고정 가격을 지정하거나 자동 환율로 초기화합니다')}
              </p>
            </div>
          </div>

          <div className="panel-body rule-stack">
            <div className="field">
              <label className="field-label" htmlFor="market-select">
                {t('Target market', '대상 마켓')}
              </label>
              <SearchableSelect
                id="market-select"
                value={selectedMarket.priceListId}
                options={markets.map((m) => ({
                  value: m.priceListId,
                  label: `${m.title} (${m.currencyCode}) · ${formatMarketAdjustment(m)}`,
                  keywords: `${m.title} ${m.currencyCode}`,
                }))}
                onChange={setSelectedPriceListId}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="market-title">
                {t('Job label (optional)', '작업 이름 (선택)')}
              </label>
              <input
                id="market-title"
                className="input"
                type="text"
                placeholder={t(`e.g. ${selectedMarket.title} Localization`, `예: ${selectedMarket.title} 현지화`)}
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="market-mode">
                {t('Action mode', '작업 유형')}
              </label>
              <SearchableSelect
                id="market-mode"
                value={rule.mode}
                options={[
                  { value: 'apply', label: t('Set fixed market prices', '마켓 고정 가격 설정') },
                  {
                    value: 'reset',
                    label: t('Reset fixed overrides to auto rate', '고정가 해제 (자동 환율 복원)'),
                  },
                ]}
                onChange={(mode) => setRule({ ...rule, mode: mode as MarketPriceRule['mode'] })}
              />
            </div>

            {rule.mode === 'apply' && (
              <>
                <div className="field">
                  <label className="field-label" htmlFor="market-op">
                    {t('Price operation', '가격 변경 방식')}
                  </label>
                  <SearchableSelect
                    id="market-op"
                    value={rule.op}
                    options={[
                      { value: 'decrease_pct', label: t('Decrease by %', '정률 인하 (%)') },
                      { value: 'increase_pct', label: t('Increase by %', '정률 인상 (%)') },
                      {
                        value: 'decrease_amt',
                        label: t(
                          `Decrease by ${selectedMarket.currencyCode}`,
                          `${selectedMarket.currencyCode} 정액 인하`,
                        ),
                      },
                      {
                        value: 'increase_amt',
                        label: t(
                          `Increase by ${selectedMarket.currencyCode}`,
                          `${selectedMarket.currencyCode} 정액 인상`,
                        ),
                      },
                      {
                        value: 'fixed',
                        label: t(
                          `Set fixed price (${selectedMarket.currencyCode})`,
                          `고정 가격 지정 (${selectedMarket.currencyCode})`,
                        ),
                      },
                    ]}
                    onChange={(op) => setRule({ ...rule, op: op as MarketPriceRule['op'] })}
                  />
                </div>

                <div className="field">
                  <label className="field-label" htmlFor="market-val">
                    {rule.op.endsWith('_pct')
                      ? t('Percentage (%)', '비율 (%)')
                      : t(`Amount (${selectedMarket.currencyCode})`, `금액 (${selectedMarket.currencyCode})`)}
                  </label>
                  <input
                    id="market-val"
                    className="input tabular"
                    type="number"
                    min="0"
                    step="0.01"
                    value={rule.value}
                    onChange={(e) => setRule({ ...rule, value: Number(e.target.value) })}
                  />
                </div>

                <div className="field">
                  <label className="field-label" htmlFor="market-compare">
                    {t('Compare-at strike-through', '비교 가격 (취소선)')}
                  </label>
                  <SearchableSelect
                    id="market-compare"
                    value={rule.compareAtMode}
                    options={[
                      { value: 'keep', label: t('Keep existing compare-at', '기존 비교 가격 유지') },
                      {
                        value: 'move_current',
                        label: t(
                          'Move current market price to Compare-at',
                          '현재 마켓 가격을 비교 가격으로 이동',
                        ),
                      },
                      {
                        value: 'add_pct',
                        label: t(
                          'Set Compare-at +X% above new price',
                          '새 가격 기준 +X%로 비교 가격 설정',
                        ),
                      },
                      { value: 'clear', label: t('Clear Compare-at price', '비교 가격 지우기') },
                    ]}
                    onChange={(compareAtMode) =>
                      setRule({
                        ...rule,
                        compareAtMode: compareAtMode as MarketPriceRule['compareAtMode'],
                      })
                    }
                  />
                </div>

                {rule.compareAtMode === 'add_pct' && (
                  <div className="field">
                    <label className="field-label" htmlFor="market-compare-pct">
                      {t('Compare-at markup (%)', '비교 가격 마크업 (%)')}
                    </label>
                    <input
                      id="market-compare-pct"
                      className="input tabular"
                      type="number"
                      min="1"
                      value={rule.compareAtPct ?? 25}
                      onChange={(e) =>
                        setRule({ ...rule, compareAtPct: Number(e.target.value) })
                      }
                    />
                  </div>
                )}

                <div className="field">
                  <label className="field-label" htmlFor="market-round">
                    {t('Charm rounding', '끝자리 반올림')}
                  </label>
                  <SearchableSelect
                    id="market-round"
                    value={rule.rounding}
                    options={[
                      { value: 'none', label: t('None (exact decimals)', '사용 안 함 (정확한 값)') },
                      { value: '99', label: t('End in .99', '.99 끝자리') },
                      { value: '95', label: t('End in .95', '.95 끝자리') },
                      { value: '00', label: t('Whole unit (.00)', '정수 단위 (.00)') },
                    ]}
                    onChange={(rounding) =>
                      setRule({ ...rule, rounding: rounding as MarketPriceRule['rounding'] })
                    }
                  />
                </div>
              </>
            )}

            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || activeTargets.length === 0}
              onClick={() =>
                onApply({
                  title: jobTitle.trim() || summaryText,
                  priceListId: selectedMarket.priceListId,
                  targets: activeTargets,
                  rule,
                })
              }
            >
              {rule.mode === 'reset' ? (
                <RotateCcw size={14} aria-hidden="true" />
              ) : (
                <Check size={14} aria-hidden="true" />
              )}
              {rule.mode === 'reset'
                ? t(`Reset ${activeTargets.length} overrides`, `${activeTargets.length}개 고정가 초기화`)
                : t(`Apply to ${activeTargets.length} variants`, `${activeTargets.length}개 옵션에 적용`)}
            </button>
          </div>
        </aside>

        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">
                {selectedMarket.title} ({selectedMarket.currencyCode}) {t('Preview', '미리보기')}
              </h2>
              <p className="panel-subtitle tabular">
                {summaryText} · {t(`${activeTargets.length} target variants`, `대상 옵션 ${activeTargets.length}개`)}
              </p>
            </div>
            <div className="row-card-actions">
              <span className="badge badge-neutral tabular">
                {t(
                  `${fixedCount} fixed · ${activeTargets.length - fixedCount} auto-rate`,
                  `고정가 ${fixedCount}개 · 자동 환율 ${activeTargets.length - fixedCount}개`,
                )}
              </span>
            </div>
          </div>

          {previews.length === 0 ? (
            <div className="empty-state">
              <h3>{t('No variants match the active filter', '조건에 맞는 옵션이 없습니다')}</h3>
              <p>{t('Clear or widen a filter above to preview market prices.', '위 필터를 초기화하거나 범위를 넓혀 마켓 가격을 미리보세요.')}</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th style={{ width: 32 }}>
                      <input
                        type="checkbox"
                        aria-label={t('Select all filtered variants', '검색된 옵션 전체 선택')}
                        checked={
                          filtered.length > 0 && filtered.every((v) => selectedIds.has(v.id))
                        }
                        onChange={(e) =>
                          setSelectedIds(
                            e.target.checked ? new Set(filtered.map((v) => v.id)) : new Set(),
                          )
                        }
                      />
                    </th>
                    <th>{t('Product / Variant', '상품 / 옵션')}</th>
                    <th className="num-col">{t('Store Base', '스토어 기준가')}</th>
                    <th className="num-col">{t('Current Market', '현재 마켓가')}</th>
                    <th className="num-col">{t('New Market', '변경 마켓가')}</th>
                    <th className="num-col">{t('Delta', '변동')}</th>
                    <th className="num-col">{t('Compare-At', '비교 가격')}</th>
                    <th>{t('Pricing Mode', '가격 모드')}</th>
                  </tr>
                </thead>
                <tbody>
                  {visiblePreviews.map(({ variant, snapshot }) => {
                    const delta = snapshot.newPrice - snapshot.prevPrice;
                    const deltaPct = snapshot.prevPrice > 0 ? (delta / snapshot.prevPrice) * 100 : 0;

                    return (
                      <tr key={variant.id}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Select ${variant.productTitle} ${variant.variantTitle}`}
                            checked={selectedIds.has(variant.id)}
                            onChange={() => toggleId(variant.id)}
                          />
                        </td>
                        <td>
                          <div className="product-name">{variant.productTitle}</div>
                          <div className="product-meta">
                            {variant.variantTitle} · <span className="mono">{variant.sku}</span>
                          </div>
                        </td>
                        <td className="num-col tabular">{formatMoney(variant.price, currencyCode)}</td>
                        <td className="num-col tabular">
                          {formatMoney(snapshot.prevPrice, selectedMarket.currencyCode)}
                        </td>
                        <td className="num-col tabular">
                          <strong>
                            {formatMoney(snapshot.newPrice, selectedMarket.currencyCode)}
                          </strong>
                        </td>
                        <td className="num-col tabular">
                          {Math.abs(delta) < 0.005 ? (
                            <span className="product-meta">
                              {formatMoney(0, selectedMarket.currencyCode)}
                            </span>
                          ) : (
                            <span className={delta < 0 ? 'delta-down' : 'delta-up'}>
                              {delta > 0 ? '+' : ''}
                              {formatMoney(delta, selectedMarket.currencyCode)} (
                              {deltaPct > 0 ? '+' : ''}
                              {deltaPct.toFixed(1)}%)
                            </span>
                          )}
                        </td>
                        <td className="num-col tabular">
                          {snapshot.newCompareAt !== null ? (
                            <span className="strike">
                              {formatMoney(snapshot.newCompareAt, selectedMarket.currencyCode)}
                            </span>
                          ) : (
                            <span className="product-meta">—</span>
                          )}
                        </td>
                        <td>
                          {snapshot.newMarketFixed ? (
                            <span className="badge badge-success">{t('Fixed', '고정가')}</span>
                          ) : (
                            <span className="badge badge-neutral">{t('Auto rate', '자동 환율')}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {remainingCount > 0 && (
                <div className="table-more-bar">
                  <span className="product-meta tabular">
                    {t(
                      `Showing ${visiblePreviews.length} of ${previews.length} variants`,
                      `${previews.length}개 중 ${visiblePreviews.length}개 표시`,
                    )}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setVisibleCount((c) => c + PREVIEW_PAGE_SIZE)}
                  >
                    {t(
                      `Show more (+${Math.min(PREVIEW_PAGE_SIZE, remainingCount)})`,
                      `더 보기 (+${Math.min(PREVIEW_PAGE_SIZE, remainingCount)})`,
                    )}
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
