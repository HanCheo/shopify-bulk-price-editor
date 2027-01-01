import { useMemo, useState } from 'react';
import { AlertTriangle, Check, ShieldCheck, Tag } from 'lucide-react';
import { useLocale } from '../lib/i18n';
import {
  calcMarginPct,
  computePriceChange,
  filterVariants,
  formatMoney,
  hasNetCosts,
  summarizePriceRule,
} from '../lib/priceEngine';
import type { ParsedCommand } from '../lib/commandParser';
import type { FilterSpec, PlanLimits, PriceRule, ProductVariant, TagRule } from '../types';
import { CommandBar } from './CommandBar';
import { EMPTY_FILTER, FilterBar } from './FilterBar';
import { SearchableSelect } from './SearchableSelect';

interface Props {
  variants: ProductVariant[];
  currencyCode: string;
  limits: PlanLimits;
  monthlyVariantCount: number;
  busy: boolean;
  onApply: (title: string, targets: ProductVariant[], rule: PriceRule, tagRule?: TagRule | null) => Promise<void>;
  onOpenPlans: () => void;
}

const PREVIEW_PAGE_SIZE = 100;

const DEFAULT_RULE: PriceRule = {
  op: 'decrease_pct',
  value: 20,
  compareAtMode: 'move_current',
  compareAtPct: 25,
  rounding: '99',
  marginFloorPct: 25,
  marginFloorMode: 'clamp',
  paymentFeePct: 0,
  paymentFeeFixed: 0,
  shippingCost: 0,
  unitCostOp: 'keep',
  unitCostValue: 0,
};

export function PriceEditorView({
  variants,
  currencyCode,
  limits,
  monthlyVariantCount,
  busy,
  onApply,
  onOpenPlans,
}: Props) {
  const { t } = useLocale();
  const [filter, setFilter] = useState<FilterSpec>(EMPTY_FILTER);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [rule, setRule] = useState<PriceRule>(DEFAULT_RULE);
  const [companionTagRule, setCompanionTagRule] = useState<TagRule | null>(null);
  const [jobTitle, setJobTitle] = useState('');
  const [visibleCount, setVisibleCount] = useState(PREVIEW_PAGE_SIZE);

  const filtered = useMemo(() => filterVariants(variants, filter), [variants, filter]);
  const activeTargets = useMemo(
    () => (selectedIds.size > 0 ? filtered.filter((v) => selectedIds.has(v.id)) : filtered),
    [filtered, selectedIds],
  );

  const netCosts = useMemo(
    () => ({
      paymentFeePct: rule.paymentFeePct ?? 0,
      paymentFeeFixed: rule.paymentFeeFixed ?? 0,
      shippingCost: rule.shippingCost ?? 0,
    }),
    [rule.paymentFeePct, rule.paymentFeeFixed, rule.shippingCost],
  );
  const netActive = hasNetCosts(netCosts);
  const invalidNetFloor =
    rule.marginFloorPct !== null &&
    rule.marginFloorPct > 0 &&
    rule.marginFloorPct + (rule.paymentFeePct ?? 0) >= 99;
  const exceedsJobCap = activeTargets.length > limits.maxVariantsPerJob;
  const exceedsMonthlyCap =
    limits.monthlyVariantLimit !== null &&
    monthlyVariantCount + activeTargets.length > limits.monthlyVariantLimit;

  const { previews, negativeMarginCount, protectedCount, profitProtected } = useMemo(() => {
    const items = activeTargets.map((v) => ({
      variant: v,
      diff: computePriceChange(v, rule),
    }));
    let neg = 0;
    let prot = 0;
    let saved = 0;
    for (const { diff } of items) {
      const mAfter = calcMarginPct(diff.newPrice, diff.newCost, netCosts);
      if (mAfter !== null && mAfter < 0) neg++;
      if (diff.guardrail === 'clamped' || diff.guardrail === 'skipped') {
        prot++;
        if (diff.unclampedPrice !== undefined && diff.newPrice > diff.unclampedPrice) {
          saved += diff.newPrice - diff.unclampedPrice;
        }
      }
    }
    return {
      previews: items,
      negativeMarginCount: neg,
      protectedCount: prot,
      profitProtected: saved,
    };
  }, [activeTargets, rule, netCosts]);

  const visiblePreviews = previews.slice(0, visibleCount);
  const remainingCount = Math.max(0, previews.length - visiblePreviews.length);

  function handleFilterChange(next: FilterSpec) {
    setFilter(next);
    setVisibleCount(PREVIEW_PAGE_SIZE);
  }

  function handleCommandParsed(parsed: ParsedCommand, rawCommand: string) {
    if (Object.keys(parsed.filter).length > 0) {
      setFilter({ ...EMPTY_FILTER, ...parsed.filter });
      setSelectedIds(new Set());
      setVisibleCount(PREVIEW_PAGE_SIZE);
    }
    if (Object.keys(parsed.rule).length > 0) {
      setRule((prev) => ({ ...prev, ...parsed.rule }));
    }
    setCompanionTagRule(parsed.tagRule);
    if (!jobTitle) {
      setJobTitle(rawCommand.slice(0, 60));
    }
  }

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
      <CommandBar variants={variants} onParseApply={handleCommandParsed} />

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
              <h2 className="panel-title">{t('Price & Margin Rules', '가격 및 마진 규칙')}</h2>
              <p className="panel-subtitle">{t('Live preview updates automatically', '변경 미리보기가 실시간으로 반영됩니다')}</p>
            </div>
          </div>

          <div className="panel-body rule-stack">
            <div className="field">
              <label className="field-label" htmlFor="rule-title">
                {t('Job label (optional)', '작업 이름 (선택)')}
              </label>
              <input
                id="rule-title"
                className="input"
                type="text"
                placeholder={t('e.g. Winter Clearance -20%', '예: 시즌 할인 -20%')}
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="rule-op">
                {t('Price operation', '가격 변경 방식')}
              </label>
              <SearchableSelect
                id="rule-op"
                value={rule.op}
                options={[
                  { value: 'keep', label: t('Keep current price', '현재 가격 유지') },
                  { value: 'decrease_pct', label: t('Decrease by %', '정률 인하 (%)') },
                  { value: 'increase_pct', label: t('Increase by %', '정률 인상 (%)') },
                  { value: 'decrease_amt', label: t('Decrease by amount', '정액 인하') },
                  { value: 'increase_amt', label: t('Increase by amount', '정액 인상') },
                  { value: 'fixed', label: t('Set fixed price', '고정 가격 지정') },
                ]}
                onChange={(op) => setRule({ ...rule, op: op as PriceRule['op'] })}
              />
            </div>

            {rule.op !== 'keep' && (
              <div className="field">
                <label className="field-label" htmlFor="rule-val">
                  {rule.op.endsWith('_pct') ? t('Percentage (%)', '비율 (%)') : t('Amount', '금액')}
                </label>
                <input
                  id="rule-val"
                  className="input tabular"
                  type="number"
                  min="0"
                  step="0.01"
                  value={rule.value}
                  onChange={(e) => setRule({ ...rule, value: Number(e.target.value) })}
                />
              </div>
            )}

            <div className="field">
              <label className="field-label" htmlFor="rule-compare">
                {t('Compare-at strike-through', '비교 가격 (취소선)')}
              </label>
              <SearchableSelect
                id="rule-compare"
                value={rule.compareAtMode}
                options={[
                  { value: 'keep', label: t('Keep existing compare-at', '기존 비교 가격 유지') },
                  { value: 'move_current', label: t('Move current price to Compare-at', '현재 가격을 비교 가격으로 이동') },
                  { value: 'add_pct', label: t('Set Compare-at +X% above new price', '새 가격 기준 +X%로 비교 가격 설정') },
                  { value: 'clear', label: t('Clear Compare-at price', '비교 가격 지우기') },
                ]}
                onChange={(compareAtMode) =>
                  setRule({ ...rule, compareAtMode: compareAtMode as PriceRule['compareAtMode'] })
                }
              />
            </div>

            {rule.compareAtMode === 'add_pct' && (
              <div className="field">
                <label className="field-label" htmlFor="rule-compare-pct">
                  {t('Compare-at markup (%)', '비교 가격 마크업 (%)')}
                </label>
                <input
                  id="rule-compare-pct"
                  className="input tabular"
                  type="number"
                  min="1"
                  value={rule.compareAtPct}
                  onChange={(e) => setRule({ ...rule, compareAtPct: Number(e.target.value) })}
                />
              </div>
            )}

            <div className="field">
              <label className="field-label" htmlFor="rule-round">
                {t('Charm rounding', '끝자리 반올림')}
              </label>
              <SearchableSelect
                id="rule-round"
                disabled={rule.op === 'keep'}
                value={rule.rounding}
                options={[
                  { value: 'none', label: t('None (exact)', '사용 안 함 (정확한 값)') },
                  { value: '99', label: t('End in .99', '.99 끝자리') },
                  { value: '95', label: t('End in .95', '.95 끝자리') },
                  { value: '00', label: t('Whole unit (.00)', '정수 단위 (.00)') },
                ]}
                onChange={(rounding) =>
                  setRule({ ...rule, rounding: rounding as PriceRule['rounding'] })
                }
              />
            </div>

            <hr className="divider" />

            <div className="field">
              <label className="field-label" htmlFor="rule-margin-floor">
                {netActive
                  ? t('Margin floor guardrail (min net margin %)', '마진 하한 가드레일 (최소 순마진율 %)')
                  : t('Margin floor guardrail (min margin %)', '마진 하한 가드레일 (최소 마진율 %)')}
              </label>
              <div className="inline-pair">
                <input
                  id="rule-margin-floor"
                  className="input tabular"
                  type="number"
                  min="0"
                  max="95"
                  placeholder={t('Off', '끄기')}
                  value={rule.marginFloorPct ?? ''}
                  onChange={(e) =>
                    setRule({
                      ...rule,
                      marginFloorPct: e.target.value === '' ? null : Number(e.target.value),
                    })
                  }
                />
                <SearchableSelect
                  ariaLabel={t('Margin floor guardrail mode', '마진 하한 동작 방식')}
                  value={rule.marginFloorMode}
                  options={[
                    { value: 'clamp', label: t('Clamp to floor', '하한선에 고정') },
                    { value: 'skip', label: t('Skip SKU', 'SKU 건너뛰기') },
                  ]}
                  onChange={(marginFloorMode) =>
                    setRule({
                      ...rule,
                      marginFloorMode: marginFloorMode as PriceRule['marginFloorMode'],
                    })
                  }
                />
              </div>
              <div className="net-cost-box">
                <div className="field-label-row">
                  <span className="product-meta">
                    {t('Net-margin costs (optional)', '순마진 비용 반영 (선택)')}
                  </span>
                  <div className="net-cost-presets">
                    <button
                      type="button"
                      className={`tier-link-btn ${
                        rule.paymentFeePct === 2.9 && rule.paymentFeeFixed === 0.3 ? 'active' : ''
                      }`}
                      onClick={() =>
                        setRule({
                          ...rule,
                          paymentFeePct: 2.9,
                          paymentFeeFixed: 0.3,
                        })
                      }
                    >
                      {t('Shopify 2.9%+$0.30', 'Shopify 2.9%+$0.30')}
                    </button>
                    {netActive && (
                      <button
                        type="button"
                        className="tier-link-btn"
                        onClick={() =>
                          setRule({
                            ...rule,
                            paymentFeePct: 0,
                            paymentFeeFixed: 0,
                            shippingCost: 0,
                          })
                        }
                      >
                        {t('Clear', '초기화')}
                      </button>
                    )}
                  </div>
                </div>
                <div className="net-cost-grid">
                  <div className="field">
                    <label className="field-label-xs" htmlFor="rule-fee-pct">
                      {t('Fee %', '결제 수수료 %')}
                    </label>
                    <input
                      id="rule-fee-pct"
                      className="input input-sm tabular"
                      type="number"
                      min="0"
                      max="95"
                      step="0.1"
                      placeholder="0"
                      value={rule.paymentFeePct || ''}
                      onChange={(e) =>
                        setRule({
                          ...rule,
                          paymentFeePct: e.target.value === '' ? 0 : Math.max(0, Number(e.target.value)),
                        })
                      }
                    />
                  </div>
                  <div className="field">
                    <label className="field-label-xs" htmlFor="rule-fee-fixed">
                      {t('Fixed fee', '고정 수수료')}
                    </label>
                    <input
                      id="rule-fee-fixed"
                      className="input input-sm tabular"
                      type="number"
                      min="0"
                      step="0.05"
                      placeholder="0.00"
                      value={rule.paymentFeeFixed || ''}
                      onChange={(e) =>
                        setRule({
                          ...rule,
                          paymentFeeFixed: e.target.value === '' ? 0 : Math.max(0, Number(e.target.value)),
                        })
                      }
                    />
                  </div>
                  <div className="field">
                    <label className="field-label-xs" htmlFor="rule-ship-cost">
                      {t('Shipping', '배송비')}
                    </label>
                    <input
                      id="rule-ship-cost"
                      className="input input-sm tabular"
                      type="number"
                      min="0"
                      step="0.5"
                      placeholder="0.00"
                      value={rule.shippingCost || ''}
                      onChange={(e) =>
                        setRule({
                          ...rule,
                          shippingCost: e.target.value === '' ? 0 : Math.max(0, Number(e.target.value)),
                        })
                      }
                    />
                  </div>
                </div>
                {invalidNetFloor && (
                  <p className="inline-warn-text">
                    {t(
                      'Margin % + payment fee % must stay under 99%; affected SKUs are skipped.',
                      '최소 마진 %와 결제 수수료 %의 합은 99% 미만이어야 합니다 (초과 시 건너뜀).',
                    )}
                  </p>
                )}
              </div>
            </div>

            <div className="field">
              <div className="field-label-row">
                <label className="field-label" htmlFor="rule-cost-op">
                  {t('Unit cost update (optional)', '원가 일괄 수정 (선택)')}
                </label>
                {!limits.allowCostEditor && (
                  <button
                    type="button"
                    className="tier-link-btn"
                    onClick={onOpenPlans}
                  >
                    {t('Scale plan', 'Scale 플랜')}
                  </button>
                )}
              </div>
              <div className="inline-pair">
                <SearchableSelect
                  id="rule-cost-op"
                  value={rule.unitCostOp}
                  options={[
                    { value: 'keep', label: t('Keep cost', '원가 유지') },
                    { value: 'set', label: t('Set fixed cost', '고정 원가 지정') },
                    { value: 'adjust_pct', label: t('Adjust %', '비율 조정 (%)') },
                  ]}
                  onChange={(unitCostOp) =>
                    setRule({ ...rule, unitCostOp: unitCostOp as PriceRule['unitCostOp'] })
                  }
                />
                {rule.unitCostOp !== 'keep' && (
                  <input
                    aria-label={t('Unit cost value', '원가 값')}
                    className="input tabular"
                    type="number"
                    step="0.01"
                    value={rule.unitCostValue}
                    onChange={(e) => setRule({ ...rule, unitCostValue: Number(e.target.value) })}
                  />
                )}
              </div>
            </div>

            {companionTagRule && (
              <div className="companion-tag-box">
                <div className="companion-tag-top">
                  <span className="badge badge-success">
                    <Tag size={11} aria-hidden="true" />
                    {companionTagRule.op === 'add' ? t('Add tag', '태그 추가') : t('Remove tag', '태그 삭제')}: {companionTagRule.tagsInput}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setCompanionTagRule(null)}
                  >
                    {t('Detach', '해제')}
                  </button>
                </div>
              </div>
            )}

            {(exceedsJobCap || exceedsMonthlyCap) && (
              <div className="quota-callout">
                <span className="tabular">
                  {exceedsJobCap
                    ? t(
                        `Batch of ${activeTargets.length} exceeds your ${limits.maxVariantsPerJob.toLocaleString()}/job limit.`,
                        `선택한 ${activeTargets.length}개 옵션이 플랜 작업당 한도(${limits.maxVariantsPerJob.toLocaleString()}개)를 초과합니다.`,
                      )
                    : t(
                        `Batch exceeds your monthly free allowance (${monthlyVariantCount}/${limits.monthlyVariantLimit}).`,
                        `월간 무료 한도(${monthlyVariantCount}/${limits.monthlyVariantLimit}건)를 초과하는 배치입니다.`,
                      )}
                </span>
                <button type="button" className="tier-link-btn" onClick={onOpenPlans}>
                  {t('Upgrade plan', '플랜 업그레이드')}
                </button>
              </div>
            )}

            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || activeTargets.length === 0}
              onClick={() =>
                onApply(
                  jobTitle.trim() || summarizePriceRule(rule, currencyCode),
                  activeTargets,
                  rule,
                  companionTagRule,
                )
              }
            >
              <Check size={14} aria-hidden="true" />
              {t(`Apply to ${activeTargets.length} variants`, `${activeTargets.length}개 옵션에 적용`)}
            </button>
          </div>
        </aside>

        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">{t('Before → After Diff Preview', '변경 전 → 후 미리보기')}</h2>
              <p className="panel-subtitle tabular">
                {summarizePriceRule(rule, currencyCode)} · {t(`${activeTargets.length} target variants`, `대상 옵션 ${activeTargets.length}개`)}
              </p>
            </div>
            <div className="row-card-actions">
              {protectedCount > 0 && (
                <span className="badge badge-success tabular">
                  <ShieldCheck size={12} aria-hidden="true" />
                  {t(
                    `${protectedCount} SKUs protected · ${formatMoney(profitProtected, currencyCode)}/unit saved`,
                    `${protectedCount}개 SKU 보호됨 · 단위당 ${formatMoney(profitProtected, currencyCode)} 방어`,
                  )}
                </span>
              )}
              {negativeMarginCount > 0 && (
                <span className="badge badge-danger tabular">
                  <AlertTriangle size={12} aria-hidden="true" />
                  {t(`${negativeMarginCount} negative-margin risk`, `역마진 위험 ${negativeMarginCount}건`)}
                </span>
              )}
            </div>
          </div>

          {previews.length === 0 ? (
            <div className="empty-state">
              <h3>{t('No variants match the active filter', '조건에 맞는 옵션이 없습니다')}</h3>
              <p>{t('Clear or widen a filter above to preview price changes.', '위 필터를 초기화하거나 범위를 넓혀 변경 미리보기를 확인하세요.')}</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th style={{ width: 32 }}>
                      <input
                        type="checkbox"
                        aria-label={t('Select all matched variants', '검색된 옵션 전체 선택')}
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
                    <th className="num-col">{t('Current', '현재가')}</th>
                    <th className="num-col">{t('New Price', '변경가')}</th>
                    <th className="num-col">{t('Delta', '변동')}</th>
                    <th className="num-col">{t('Compare-At', '비교 가격')}</th>
                    <th className="num-col">
                      {netActive ? t('Net Margin %', '순마진율 %') : t('Margin %', '마진율 %')}
                    </th>
                    <th>{t('Guardrail', '가드레일')}</th>
                  </tr>
                </thead>
                <tbody>
                  {visiblePreviews.map(({ variant, diff }) => {
                    const delta = diff.newPrice - diff.prevPrice;
                    const deltaPct = diff.prevPrice > 0 ? (delta / diff.prevPrice) * 100 : 0;
                    const mBefore = calcMarginPct(diff.prevPrice, diff.prevCost, netCosts);
                    const mAfter = calcMarginPct(diff.newPrice, diff.newCost, netCosts);
                    const isBelowFloor =
                      rule.marginFloorPct !== null &&
                      mAfter !== null &&
                      mAfter < rule.marginFloorPct;
                    const isNeg = mAfter !== null && mAfter < 0;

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
                            {variant.variantTitle} · <span className="mono">{variant.sku}</span> ·{' '}
                            {variant.vendor}
                          </div>
                        </td>
                        <td className="num-col tabular">{formatMoney(diff.prevPrice, currencyCode)}</td>
                        <td className="num-col tabular">
                          <strong>{formatMoney(diff.newPrice, currencyCode)}</strong>
                        </td>
                        <td className="num-col tabular">
                          {delta === 0 ? (
                            <span className="product-meta">{formatMoney(0, currencyCode)}</span>
                          ) : (
                            <span className={delta < 0 ? 'delta-down' : 'delta-up'}>
                              {delta > 0 ? '+' : ''}
                              {formatMoney(delta, currencyCode)} ({deltaPct > 0 ? '+' : ''}
                              {deltaPct.toFixed(1)}%)
                            </span>
                          )}
                        </td>
                        <td className="num-col tabular">
                          {diff.newCompareAt !== null ? (
                            <span className="strike">{formatMoney(diff.newCompareAt, currencyCode)}</span>
                          ) : (
                            <span className="product-meta">—</span>
                          )}
                        </td>
                        <td className="num-col tabular">
                          {mAfter !== null ? (
                            <span className={isNeg ? 'delta-down' : isBelowFloor ? 'badge badge-warning' : ''}>
                              {mBefore !== null ? `${mBefore.toFixed(1)}%` : '—'} →{' '}
                              <strong>{mAfter.toFixed(1)}%</strong>
                            </span>
                          ) : (
                            <span className="product-meta">—</span>
                          )}
                          {diff.newCost !== diff.prevCost && diff.newCost !== null && (
                            <div className="product-meta">
                              {t('Cost', '원가')}{' '}
                              {diff.prevCost !== null ? formatMoney(diff.prevCost, currencyCode) : '—'} →{' '}
                              {formatMoney(diff.newCost, currencyCode)}
                            </div>
                          )}
                        </td>
                        <td>
                          {diff.guardrail === 'clamped' ? (
                            <span className="badge badge-success">
                              <ShieldCheck size={11} aria-hidden="true" />
                              {t(
                                `Clamped from ${formatMoney(diff.unclampedPrice ?? diff.newPrice, currencyCode)}`,
                                `하한 보호 (${formatMoney(diff.unclampedPrice ?? diff.newPrice, currencyCode)})`,
                              )}
                            </span>
                          ) : diff.guardrail === 'skipped' ? (
                            <span className="badge badge-warning">
                              <ShieldCheck size={11} aria-hidden="true" />
                              {t(`Skipped (<${rule.marginFloorPct}%)`, `건너뜀 (<${rule.marginFloorPct}%)`)}
                            </span>
                          ) : isNeg ? (
                            <span className="badge badge-danger">{t('Negative margin', '역마진')}</span>
                          ) : mAfter === null ? (
                            <span className="product-meta">{t('No cost', '원가 없음')}</span>
                          ) : (
                            <span className="product-meta">{t('OK', '정상')}</span>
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
