import { useState } from 'react';
import { AlertTriangle, Check, ShieldCheck, Tag } from 'lucide-react';
import {
  calcMarginPct,
  computePriceChange,
  filterVariants,
  formatMoney,
  summarizePriceRule,
} from '../lib/priceEngine';
import type { ParsedCommand } from '../lib/commandParser';
import type { FilterSpec, PriceRule, ProductVariant, TagRule } from '../types';
import { CommandBar } from './CommandBar';
import { EMPTY_FILTER, FilterBar } from './FilterBar';

interface Props {
  variants: ProductVariant[];
  busy: boolean;
  onApply: (title: string, targets: ProductVariant[], rule: PriceRule, tagRule?: TagRule | null) => Promise<void>;
}

const DEFAULT_RULE: PriceRule = {
  op: 'decrease_pct',
  value: 20,
  compareAtMode: 'move_current',
  compareAtPct: 25,
  rounding: '99',
  marginFloorPct: 25,
  marginFloorMode: 'clamp',
  unitCostOp: 'keep',
  unitCostValue: 0,
};

export function PriceEditorView({ variants, busy, onApply }: Props) {
  const [filter, setFilter] = useState<FilterSpec>(EMPTY_FILTER);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [rule, setRule] = useState<PriceRule>(DEFAULT_RULE);
  const [companionTagRule, setCompanionTagRule] = useState<TagRule | null>(null);
  const [jobTitle, setJobTitle] = useState('');

  const filtered = filterVariants(variants, filter);
  const activeTargets =
    selectedIds.size > 0 ? filtered.filter((v) => selectedIds.has(v.id)) : filtered;

  const previews = activeTargets.map((v) => ({
    variant: v,
    diff: computePriceChange(v, rule),
  }));

  let negativeMarginCount = 0;
  let protectedCount = 0;
  let profitProtected = 0;

  for (const { variant, diff } of previews) {
    const mAfter = calcMarginPct(diff.newPrice, diff.newCost);
    if (mAfter !== null && mAfter < 0) negativeMarginCount++;
    if (diff.guardrail === 'clamped' || diff.guardrail === 'skipped') {
      protectedCount++;
      if (diff.unclampedPrice !== undefined && diff.newPrice > diff.unclampedPrice) {
        profitProtected += diff.newPrice - diff.unclampedPrice;
      }
    }
    void variant;
  }

  function handleCommandParsed(parsed: ParsedCommand, rawCommand: string) {
    if (Object.keys(parsed.filter).length > 0) {
      setFilter({ ...EMPTY_FILTER, ...parsed.filter });
      setSelectedIds(new Set());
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
        onChange={setFilter}
        onSelectAllFiltered={() => setSelectedIds(new Set(filtered.map((v) => v.id)))}
        onClearSelection={() => setSelectedIds(new Set())}
      />

      <div className="workspace-grid">
        <aside className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Price &amp; Margin Rules</h2>
              <p className="panel-subtitle">Live preview updates automatically</p>
            </div>
          </div>

          <div className="panel-body rule-stack">
            <div className="field">
              <label className="field-label" htmlFor="rule-title">
                Job label (optional)
              </label>
              <input
                id="rule-title"
                className="input"
                type="text"
                placeholder="e.g. Winter Clearance -20%"
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="rule-op">
                Price operation
              </label>
              <select
                id="rule-op"
                className="select"
                value={rule.op}
                onChange={(e) => setRule({ ...rule, op: e.target.value as PriceRule['op'] })}
              >
                <option value="keep">Keep current price</option>
                <option value="decrease_pct">Decrease by %</option>
                <option value="increase_pct">Increase by %</option>
                <option value="decrease_amt">Decrease by $</option>
                <option value="increase_amt">Increase by $</option>
                <option value="fixed">Set fixed price</option>
              </select>
            </div>

            {rule.op !== 'keep' && (
              <div className="field">
                <label className="field-label" htmlFor="rule-val">
                  {rule.op.endsWith('_pct') ? 'Percentage (%)' : 'Amount ($)'}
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
                Compare-at strike-through
              </label>
              <select
                id="rule-compare"
                className="select"
                value={rule.compareAtMode}
                onChange={(e) =>
                  setRule({ ...rule, compareAtMode: e.target.value as PriceRule['compareAtMode'] })
                }
              >
                <option value="keep">Keep existing compare-at</option>
                <option value="move_current">Move current price to Compare-at</option>
                <option value="add_pct">Set Compare-at +X% above new price</option>
                <option value="clear">Clear Compare-at price</option>
              </select>
            </div>

            {rule.compareAtMode === 'add_pct' && (
              <div className="field">
                <label className="field-label" htmlFor="rule-compare-pct">
                  Compare-at markup (%)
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
                Charm rounding
              </label>
              <select
                id="rule-round"
                className="select"
                disabled={rule.op === 'keep'}
                value={rule.rounding}
                onChange={(e) => setRule({ ...rule, rounding: e.target.value as PriceRule['rounding'] })}
              >
                <option value="none">None (exact cents)</option>
                <option value="99">End in .99</option>
                <option value="95">End in .95</option>
                <option value="00">Whole dollar (.00)</option>
              </select>
            </div>

            <hr className="divider" />

            <div className="field">
              <label className="field-label" htmlFor="rule-margin-floor">
                Margin floor guardrail (min gross margin %)
              </label>
              <div className="inline-pair">
                <input
                  id="rule-margin-floor"
                  className="input tabular"
                  type="number"
                  min="0"
                  max="95"
                  placeholder="Off"
                  value={rule.marginFloorPct ?? ''}
                  onChange={(e) =>
                    setRule({
                      ...rule,
                      marginFloorPct: e.target.value === '' ? null : Number(e.target.value),
                    })
                  }
                />
                <select
                  aria-label="Margin floor guardrail mode"
                  className="select"
                  value={rule.marginFloorMode}
                  onChange={(e) =>
                    setRule({
                      ...rule,
                      marginFloorMode: e.target.value as PriceRule['marginFloorMode'],
                    })
                  }
                >
                  <option value="clamp">Clamp to floor</option>
                  <option value="skip">Skip SKU</option>
                </select>
              </div>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="rule-cost-op">
                Unit cost update (optional)
              </label>
              <div className="inline-pair">
                <select
                  id="rule-cost-op"
                  className="select"
                  value={rule.unitCostOp}
                  onChange={(e) =>
                    setRule({ ...rule, unitCostOp: e.target.value as PriceRule['unitCostOp'] })
                  }
                >
                  <option value="keep">Keep cost</option>
                  <option value="set">Set fixed $</option>
                  <option value="adjust_pct">Adjust %</option>
                </select>
                {rule.unitCostOp !== 'keep' && (
                  <input
                    aria-label="Unit cost value"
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
                    {companionTagRule.op === 'add' ? 'Add tag' : 'Remove tag'}: {companionTagRule.tagsInput}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setCompanionTagRule(null)}
                  >
                    Detach
                  </button>
                </div>
              </div>
            )}

            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || activeTargets.length === 0}
              onClick={() =>
                onApply(
                  jobTitle.trim() || summarizePriceRule(rule),
                  activeTargets,
                  rule,
                  companionTagRule,
                )
              }
            >
              <Check size={14} aria-hidden="true" />
              Apply to {activeTargets.length} variants
            </button>
          </div>
        </aside>

        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Before → After Diff Preview</h2>
              <p className="panel-subtitle tabular">
                {summarizePriceRule(rule)} · {activeTargets.length} target variants
              </p>
            </div>
            <div className="row-card-actions">
              {protectedCount > 0 && (
                <span className="badge badge-success tabular">
                  <ShieldCheck size={12} aria-hidden="true" />
                  {protectedCount} SKUs protected · {formatMoney(profitProtected)}/unit saved
                </span>
              )}
              {negativeMarginCount > 0 && (
                <span className="badge badge-danger tabular">
                  <AlertTriangle size={12} aria-hidden="true" />
                  {negativeMarginCount} negative-margin risk
                </span>
              )}
            </div>
          </div>

          {previews.length === 0 ? (
            <div className="empty-state">
              <h3>No variants match the active filter</h3>
              <p>Clear or widen a filter above to preview price changes.</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th style={{ width: 32 }}>
                      <input
                        type="checkbox"
                        aria-label="Select all matched variants"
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
                    <th>Product / Variant</th>
                    <th className="num-col">Current</th>
                    <th className="num-col">New Price</th>
                    <th className="num-col">Delta</th>
                    <th className="num-col">Compare-At</th>
                    <th className="num-col">Margin %</th>
                    <th>Guardrail</th>
                  </tr>
                </thead>
                <tbody>
                  {previews.map(({ variant, diff }) => {
                    const delta = diff.newPrice - diff.prevPrice;
                    const deltaPct = diff.prevPrice > 0 ? (delta / diff.prevPrice) * 100 : 0;
                    const mBefore = calcMarginPct(diff.prevPrice, diff.prevCost);
                    const mAfter = calcMarginPct(diff.newPrice, diff.newCost);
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
                        <td className="num-col tabular">{formatMoney(diff.prevPrice)}</td>
                        <td className="num-col tabular">
                          <strong>{formatMoney(diff.newPrice)}</strong>
                        </td>
                        <td className="num-col tabular">
                          {delta === 0 ? (
                            <span className="product-meta">$0.00</span>
                          ) : (
                            <span className={delta < 0 ? 'delta-down' : 'delta-up'}>
                              {delta > 0 ? '+' : ''}
                              {formatMoney(delta)} ({deltaPct > 0 ? '+' : ''}
                              {deltaPct.toFixed(1)}%)
                            </span>
                          )}
                        </td>
                        <td className="num-col tabular">
                          {diff.newCompareAt !== null ? (
                            <span className="strike">{formatMoney(diff.newCompareAt)}</span>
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
                              Cost {diff.prevCost !== null ? formatMoney(diff.prevCost) : '—'} →{' '}
                              {formatMoney(diff.newCost)}
                            </div>
                          )}
                        </td>
                        <td>
                          {diff.guardrail === 'clamped' ? (
                            <span className="badge badge-success">
                              <ShieldCheck size={11} aria-hidden="true" />
                              Clamped from {formatMoney(diff.unclampedPrice ?? diff.newPrice)}
                            </span>
                          ) : diff.guardrail === 'skipped' ? (
                            <span className="badge badge-warning">
                              <ShieldCheck size={11} aria-hidden="true" />
                              Skipped (&lt;{rule.marginFloorPct}%)
                            </span>
                          ) : isNeg ? (
                            <span className="badge badge-danger">Negative margin</span>
                          ) : (
                            <span className="product-meta">OK</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
