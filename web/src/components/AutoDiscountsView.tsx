import { useMemo, useState } from 'react';
import { Percent, Play, Pause, Trash2 } from 'lucide-react';
import { summarizeAutoDiscount } from '../lib/priceEngine';
import type { AutoDiscount, CreateAutoDiscountInput, ProductVariant } from '../types';

interface Props {
  variants: ProductVariant[];
  discounts: AutoDiscount[];
  busy: boolean;
  onCreate: (input: CreateAutoDiscountInput) => Promise<void>;
  onAction: (id: string, action: 'activate' | 'deactivate' | 'delete') => Promise<void>;
}

interface ProductOption {
  productId: string;
  productTitle: string;
  vendor: string;
}

const MAX_DISCOUNT_PRODUCTS = 250;

export function AutoDiscountsView({ variants, discounts, busy, onCreate, onAction }: Props) {
  const [title, setTitle] = useState('Summer Automatic 15% Off');
  const [valueType, setValueType] = useState<CreateAutoDiscountInput['valueType']>('percentage');
  const [value, setValue] = useState(15);
  const [scope, setScope] = useState<CreateAutoDiscountInput['scope']>('all');
  const [productQuery, setProductQuery] = useState('');
  const [selectedProductIds, setSelectedProductIds] = useState<Set<string>>(new Set());
  const [startsAt, setStartsAt] = useState(() => new Date().toISOString().slice(0, 16));
  const [endsAt, setEndsAt] = useState('');
  const [combinesWith, setCombinesWith] = useState({
    productDiscounts: false,
    orderDiscounts: true,
    shippingDiscounts: true,
  });

  const productOptions = useMemo<ProductOption[]>(() => {
    const seen = new Map<string, ProductOption>();
    for (const v of variants) {
      if (!seen.has(v.productId)) {
        seen.set(v.productId, {
          productId: v.productId,
          productTitle: v.productTitle,
          vendor: v.vendor,
        });
      }
    }
    return Array.from(seen.values()).sort((a, b) =>
      a.productTitle.localeCompare(b.productTitle),
    );
  }, [variants]);

  const visibleProducts = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    if (!q) return productOptions;
    return productOptions.filter(
      (p) => p.productTitle.toLowerCase().includes(q) || p.vendor.toLowerCase().includes(q),
    );
  }, [productOptions, productQuery]);

  function toggleProduct(productId: string) {
    setSelectedProductIds((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) {
        next.delete(productId);
      } else if (next.size < MAX_DISCOUNT_PRODUCTS) {
        next.add(productId);
      }
      return next;
    });
  }

  function selectVisibleProducts() {
    setSelectedProductIds((prev) => {
      const next = new Set(prev);
      for (const p of visibleProducts) {
        if (next.size >= MAX_DISCOUNT_PRODUCTS) break;
        next.add(p.productId);
      }
      return next;
    });
  }

  const productIds = scope === 'all' ? [] : Array.from(selectedProductIds);
  const canCreate =
    !busy &&
    title.trim().length > 0 &&
    Number.isFinite(value) &&
    value > 0 &&
    Boolean(startsAt) &&
    (scope === 'all' || productIds.length > 0);

  const previewSummary = summarizeAutoDiscount({
    title: title.trim(),
    valueType,
    value: Number.isFinite(value) ? value : 0,
    scope,
    productIds,
    startsAt,
    endsAt: endsAt || null,
    combinesWith,
  });

  function handleSubmit() {
    if (!canCreate) return;
    void onCreate({
      title: title.trim(),
      valueType,
      value,
      scope,
      productIds,
      startsAt: new Date(startsAt).toISOString(),
      endsAt: endsAt ? new Date(endsAt).toISOString() : null,
      combinesWith,
    });
  }

  return (
    <div className="workspace-grid">
      <aside className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Create Automatic Discount</h2>
            <p className="panel-subtitle">{previewSummary}</p>
          </div>
        </div>

        <div className="panel-body rule-stack">
          <div className="field">
            <label className="field-label" htmlFor="disc-title">
              Discount title
            </label>
            <input
              id="disc-title"
              className="input"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="inline-pair">
            <div className="field">
              <label className="field-label" htmlFor="disc-type">
                Discount type
              </label>
              <select
                id="disc-type"
                className="select"
                value={valueType}
                onChange={(e) =>
                  setValueType(e.target.value as CreateAutoDiscountInput['valueType'])
                }
              >
                <option value="percentage">Percentage (%)</option>
                <option value="amount">Fixed amount ($/item)</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="disc-value">
                {valueType === 'percentage' ? 'Percent off (%)' : 'Amount off ($)'}
              </label>
              <input
                id="disc-value"
                className="input tabular"
                type="number"
                min="0.01"
                max={valueType === 'percentage' ? 100 : undefined}
                step="0.01"
                value={value}
                onChange={(e) => setValue(Number(e.target.value))}
              />
            </div>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="disc-scope">
              Applies to
            </label>
            <select
              id="disc-scope"
              className="select"
              value={scope}
              onChange={(e) => setScope(e.target.value as CreateAutoDiscountInput['scope'])}
            >
              <option value="all">All products</option>
              <option value="products">Specific products (max 250)</option>
            </select>
          </div>

          {scope === 'products' && (
            <div className="field">
              <div className="row-card-top" style={{ alignItems: 'center' }}>
                <label className="field-label" htmlFor="disc-prod-search">
                  Target products ({selectedProductIds.size}/{MAX_DISCOUNT_PRODUCTS})
                </label>
                <div className="row-card-actions">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={selectVisibleProducts}
                    disabled={visibleProducts.length === 0}
                  >
                    Select visible
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setSelectedProductIds(new Set())}
                    disabled={selectedProductIds.size === 0}
                  >
                    Clear
                  </button>
                </div>
              </div>
              <input
                id="disc-prod-search"
                className="input"
                type="text"
                placeholder="Filter products or vendors…"
                value={productQuery}
                onChange={(e) => setProductQuery(e.target.value)}
              />
              <div
                style={{
                  maxHeight: 160,
                  overflowY: 'auto',
                  border: '1px solid var(--border)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '6px 8px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                {visibleProducts.length === 0 ? (
                  <span className="product-meta">No matching products</span>
                ) : (
                  visibleProducts.map((p) => (
                    <label
                      key={p.productId}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        fontSize: 12,
                        cursor: 'pointer',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={selectedProductIds.has(p.productId)}
                        onChange={() => toggleProduct(p.productId)}
                      />
                      <span>
                        {p.productTitle}{' '}
                        <span className="product-meta">({p.vendor})</span>
                      </span>
                    </label>
                  ))
                )}
              </div>
            </div>
          )}

          <div className="field">
            <label className="field-label" htmlFor="disc-start">
              Starts at
            </label>
            <input
              id="disc-start"
              className="input mono"
              type="datetime-local"
              value={startsAt}
              onChange={(e) => setStartsAt(e.target.value)}
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="disc-end">
              Ends at (optional)
            </label>
            <input
              id="disc-end"
              className="input mono"
              type="datetime-local"
              value={endsAt}
              onChange={(e) => setEndsAt(e.target.value)}
            />
          </div>

          <div className="field">
            <span className="field-label">Combinations</span>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={combinesWith.productDiscounts}
                onChange={(e) =>
                  setCombinesWith({ ...combinesWith, productDiscounts: e.target.checked })
                }
              />
              Product discounts
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={combinesWith.orderDiscounts}
                onChange={(e) =>
                  setCombinesWith({ ...combinesWith, orderDiscounts: e.target.checked })
                }
              />
              Order discounts
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={combinesWith.shippingDiscounts}
                onChange={(e) =>
                  setCombinesWith({ ...combinesWith, shippingDiscounts: e.target.checked })
                }
              />
              Shipping discounts
            </label>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            disabled={!canCreate}
            onClick={handleSubmit}
          >
            <Percent size={14} aria-hidden="true" />
            Create Automatic Discount
          </button>
        </div>
      </aside>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">Automatic Product Discounts</h2>
            <p className="panel-subtitle">
              Checkout-level discounts without modifying catalog product prices
            </p>
          </div>
          <span className="badge badge-neutral tabular">{discounts.length} total</span>
        </div>

        <div className="panel-body">
          {discounts.length === 0 ? (
            <div className="empty-state">
              <h3>No automatic discounts configured</h3>
              <p>Create a percentage or fixed-amount automatic discount on the left.</p>
            </div>
          ) : (
            <div className="list-stack">
              {discounts.map((d) => {
                const comboLabels = [
                  d.combinesWith.productDiscounts ? 'Product' : null,
                  d.combinesWith.orderDiscounts ? 'Order' : null,
                  d.combinesWith.shippingDiscounts ? 'Shipping' : null,
                ].filter((x): x is string => x !== null);

                return (
                  <div className="row-card" key={d.id}>
                    <div className="row-card-top">
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: 14 }}>{d.title}</strong>
                          {d.status === 'ACTIVE' && (
                            <span className="badge badge-success">Active</span>
                          )}
                          {d.status === 'SCHEDULED' && (
                            <span className="badge badge-warning">Scheduled</span>
                          )}
                          {d.status === 'EXPIRED' && (
                            <span className="badge badge-neutral">Inactive</span>
                          )}
                          <span className="badge badge-neutral">
                            {comboLabels.length > 0
                              ? `Combines: ${comboLabels.join(', ')}`
                              : 'No combinations'}
                          </span>
                        </div>
                        <div className="product-meta" style={{ marginTop: 4 }}>
                          {d.summary}
                        </div>
                        <div className="product-meta mono" style={{ marginTop: 4 }}>
                          {new Date(d.startsAt).toLocaleString()}
                          {d.endsAt ? ` → ${new Date(d.endsAt).toLocaleString()}` : ' · No end date'}
                        </div>
                      </div>

                      <div className="row-card-actions">
                        {d.status !== 'ACTIVE' ? (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={busy}
                            onClick={() => onAction(d.id, 'activate')}
                          >
                            <Play size={12} aria-hidden="true" />
                            Activate
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={busy}
                            onClick={() => onAction(d.id, 'deactivate')}
                          >
                            <Pause size={12} aria-hidden="true" />
                            Deactivate
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-danger-outline btn-sm"
                          disabled={busy}
                          aria-label={`Delete ${d.title}`}
                          onClick={() => onAction(d.id, 'delete')}
                        >
                          <Trash2 size={12} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
