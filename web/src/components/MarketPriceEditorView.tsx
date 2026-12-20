import { useState } from 'react';
import { Check, Globe, RotateCcw } from 'lucide-react';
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
  ProductVariant,
} from '../types';
import { EMPTY_FILTER, FilterBar } from './FilterBar';

interface Props {
  variants: ProductVariant[];
  markets: MarketCatalogInfo[];
  busy: boolean;
  onApply: (params: {
    title: string;
    priceListId: string;
    targets: ProductVariant[];
    rule: MarketPriceRule;
  }) => Promise<void>;
}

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

export function MarketPriceEditorView({ variants, markets, busy, onApply }: Props) {
  const [selectedPriceListId, setSelectedPriceListId] = useState(
    markets[0]?.priceListId ?? '',
  );
  const [filter, setFilter] = useState<FilterSpec>(EMPTY_FILTER);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [rule, setRule] = useState<MarketPriceRule>(DEFAULT_MARKET_RULE);
  const [jobTitle, setJobTitle] = useState('');

  const selectedMarket =
    markets.find((m) => m.priceListId === selectedPriceListId) ?? markets[0] ?? null;

  if (!selectedMarket) {
    return (
      <section className="panel">
        <div className="empty-state">
          <Globe size={28} aria-hidden="true" />
          <h3>No Shopify Markets found</h3>
          <p>
            Configure international markets in Shopify Admin to adjust per-market price lists.
          </p>
        </div>
      </section>
    );
  }

  const filtered = filterVariants(variants, filter);
  const activeTargets =
    selectedIds.size > 0 ? filtered.filter((v) => selectedIds.has(v.id)) : filtered;

  const previews = activeTargets.map((variant) => ({
    variant,
    snapshot: computeMarketPriceSnapshot(variant, selectedMarket, rule),
  }));

  const fixedCount = previews.filter((p) => p.snapshot.prevMarketFixed).length;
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
              <h2 className="panel-title">Market Price Rules</h2>
              <p className="panel-subtitle">
                Override or reset fixed prices per Shopify Market
              </p>
            </div>
          </div>

          <div className="panel-body rule-stack">
            <div className="field">
              <label className="field-label" htmlFor="market-select">
                Target market
              </label>
              <select
                id="market-select"
                className="select"
                value={selectedMarket.priceListId}
                onChange={(e) => setSelectedPriceListId(e.target.value)}
              >
                {markets.map((m) => (
                  <option key={m.priceListId} value={m.priceListId}>
                    {m.title} ({m.currencyCode}) · {formatMarketAdjustment(m)}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="market-title">
                Job label (optional)
              </label>
              <input
                id="market-title"
                className="input"
                type="text"
                placeholder={`e.g. ${selectedMarket.title} Localization`}
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="market-mode">
                Action mode
              </label>
              <select
                id="market-mode"
                className="select"
                value={rule.mode}
                onChange={(e) =>
                  setRule({ ...rule, mode: e.target.value as MarketPriceRule['mode'] })
                }
              >
                <option value="apply">Set fixed market prices</option>
                <option value="reset">Reset fixed overrides to auto rate</option>
              </select>
            </div>

            {rule.mode === 'apply' && (
              <>
                <div className="field">
                  <label className="field-label" htmlFor="market-op">
                    Price operation
                  </label>
                  <select
                    id="market-op"
                    className="select"
                    value={rule.op}
                    onChange={(e) =>
                      setRule({ ...rule, op: e.target.value as MarketPriceRule['op'] })
                    }
                  >
                    <option value="decrease_pct">Decrease by %</option>
                    <option value="increase_pct">Increase by %</option>
                    <option value="decrease_amt">
                      Decrease by {selectedMarket.currencyCode}
                    </option>
                    <option value="increase_amt">
                      Increase by {selectedMarket.currencyCode}
                    </option>
                    <option value="fixed">
                      Set fixed price ({selectedMarket.currencyCode})
                    </option>
                  </select>
                </div>

                <div className="field">
                  <label className="field-label" htmlFor="market-val">
                    {rule.op.endsWith('_pct')
                      ? 'Percentage (%)'
                      : `Amount (${selectedMarket.currencyCode})`}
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
                    Compare-at strike-through
                  </label>
                  <select
                    id="market-compare"
                    className="select"
                    value={rule.compareAtMode}
                    onChange={(e) =>
                      setRule({
                        ...rule,
                        compareAtMode: e.target.value as MarketPriceRule['compareAtMode'],
                      })
                    }
                  >
                    <option value="keep">Keep existing compare-at</option>
                    <option value="move_current">Move current market price to Compare-at</option>
                    <option value="add_pct">Set Compare-at +X% above new price</option>
                    <option value="clear">Clear Compare-at price</option>
                  </select>
                </div>

                {rule.compareAtMode === 'add_pct' && (
                  <div className="field">
                    <label className="field-label" htmlFor="market-compare-pct">
                      Compare-at markup (%)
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
                    Charm rounding
                  </label>
                  <select
                    id="market-round"
                    className="select"
                    value={rule.rounding}
                    onChange={(e) =>
                      setRule({ ...rule, rounding: e.target.value as MarketPriceRule['rounding'] })
                    }
                  >
                    <option value="none">None (exact decimals)</option>
                    <option value="99">End in .99</option>
                    <option value="95">End in .95</option>
                    <option value="00">Whole unit (.00)</option>
                  </select>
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
                ? `Reset ${activeTargets.length} overrides`
                : `Apply to ${activeTargets.length} variants`}
            </button>
          </div>
        </aside>

        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">
                {selectedMarket.title} ({selectedMarket.currencyCode}) Preview
              </h2>
              <p className="panel-subtitle tabular">
                {summaryText} · {activeTargets.length} target variants
              </p>
            </div>
            <div className="row-card-actions">
              <span className="badge badge-neutral tabular">
                {fixedCount} fixed · {activeTargets.length - fixedCount} auto-rate
              </span>
            </div>
          </div>

          {previews.length === 0 ? (
            <div className="empty-state">
              <h3>No variants match the active filter</h3>
              <p>Clear or widen a filter above to preview market prices.</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th style={{ width: 32 }}>
                      <input
                        type="checkbox"
                        aria-label="Select all filtered variants"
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
                    <th className="num-col">Base (USD)</th>
                    <th className="num-col">Current Market</th>
                    <th className="num-col">New Market</th>
                    <th className="num-col">Delta</th>
                    <th className="num-col">Compare-At</th>
                    <th>Pricing Mode</th>
                  </tr>
                </thead>
                <tbody>
                  {previews.map(({ variant, snapshot }) => {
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
                        <td className="num-col tabular">{formatMoney(variant.price)}</td>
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
                            <span className="product-meta">0.00</span>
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
                            <span className="badge badge-success">Fixed</span>
                          ) : (
                            <span className="badge badge-neutral">Auto rate</span>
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
