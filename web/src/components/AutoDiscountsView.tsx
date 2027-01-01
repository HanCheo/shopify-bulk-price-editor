import { useMemo, useState } from 'react';
import { Percent, Play, Pause, Trash2 } from 'lucide-react';
import { formatDateTime, toLocalDatetimeValue, useLocale } from '../lib/i18n';
import { summarizeAutoDiscount } from '../lib/priceEngine';
import type { AutoDiscount, CreateAutoDiscountInput, ProductVariant } from '../types';
import { SearchableSelect } from './SearchableSelect';

interface Props {
  variants: ProductVariant[];
  discounts: AutoDiscount[];
  currencyCode: string;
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

export function AutoDiscountsView({
  variants,
  discounts,
  currencyCode,
  busy,
  onCreate,
  onAction,
}: Props) {
  const { lang, t } = useLocale();
  const [title, setTitle] = useState('Summer Automatic 15% Off');
  const [valueType, setValueType] = useState<CreateAutoDiscountInput['valueType']>('percentage');
  const [value, setValue] = useState(15);
  const [scope, setScope] = useState<CreateAutoDiscountInput['scope']>('all');
  const [productQuery, setProductQuery] = useState('');
  const [selectedProductIds, setSelectedProductIds] = useState<Set<string>>(new Set());
  const [startsAt, setStartsAt] = useState(() => toLocalDatetimeValue(new Date()));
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

  const previewSummary = summarizeAutoDiscount(
    {
      title: title.trim(),
      valueType,
      value: Number.isFinite(value) ? value : 0,
      scope,
      productIds,
      startsAt,
      endsAt: endsAt || null,
      combinesWith,
    },
    currencyCode,
  );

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
            <h2 className="panel-title">{t('Create Automatic Discount', '자동 할인 생성')}</h2>
            <p className="panel-subtitle">{previewSummary}</p>
          </div>
        </div>

        <div className="panel-body rule-stack">
          <div className="field">
            <label className="field-label" htmlFor="disc-title">
              {t('Discount title', '할인 이름')}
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
                {t('Discount type', '할인 유형')}
              </label>
              <SearchableSelect
                id="disc-type"
                value={valueType}
                options={[
                  { value: 'percentage', label: t('Percentage (%)', '정률 (%)') },
                  { value: 'amount', label: t('Fixed amount (/item)', '정액 (개당)') },
                ]}
                onChange={(val) =>
                  setValueType(val as CreateAutoDiscountInput['valueType'])
                }
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="disc-value">
                {valueType === 'percentage' ? t('Percent off (%)', '할인율 (%)') : t('Amount off', '할인 금액')}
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
              {t('Applies to', '적용 대상')}
            </label>
            <SearchableSelect
              id="disc-scope"
              value={scope}
              options={[
                { value: 'all', label: t('All products', '전체 상품') },
                {
                  value: 'products',
                  label: t('Specific products (max 250)', '특정 상품 (최대 250개)'),
                },
              ]}
              onChange={(val) => setScope(val as CreateAutoDiscountInput['scope'])}
            />
          </div>

          {scope === 'products' && (
            <div className="field">
              <div className="row-card-top" style={{ alignItems: 'center' }}>
                <label className="field-label" htmlFor="disc-prod-search">
                  {t(`Target products (${selectedProductIds.size}/${MAX_DISCOUNT_PRODUCTS})`, `대상 상품 (${selectedProductIds.size}/${MAX_DISCOUNT_PRODUCTS})`)}
                </label>
                <div className="row-card-actions">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={selectVisibleProducts}
                    disabled={visibleProducts.length === 0}
                  >
                    {t('Select visible', '표시 항목 선택')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setSelectedProductIds(new Set())}
                    disabled={selectedProductIds.size === 0}
                  >
                    {t('Clear', '초기화')}
                  </button>
                </div>
              </div>
              <input
                id="disc-prod-search"
                className="input"
                type="text"
                placeholder={t('Filter products or vendors…', '상품 또는 공급업체 검색…')}
                value={productQuery}
                onChange={(e) => setProductQuery(e.target.value)}
              />
              <div
                style={{
                  maxHeight: 160,
                  overflowY: 'auto',
                  border: '1px solid var(--border)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '8px 12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                {visibleProducts.length === 0 ? (
                  <span className="product-meta">{t('No matching products', '일치하는 상품이 없습니다')}</span>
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
              {t('Starts at', '시작 일시')}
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
              {t('Ends at (optional)', '종료 일시 (선택)')}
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
            <span className="field-label">{t('Combinations', '할인 중복 적용')}</span>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={combinesWith.productDiscounts}
                onChange={(e) =>
                  setCombinesWith({ ...combinesWith, productDiscounts: e.target.checked })
                }
              />
              {t('Product discounts', '상품 할인')}
            </label>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={combinesWith.orderDiscounts}
                onChange={(e) =>
                  setCombinesWith({ ...combinesWith, orderDiscounts: e.target.checked })
                }
              />
              {t('Order discounts', '주문 할인')}
            </label>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={combinesWith.shippingDiscounts}
                onChange={(e) =>
                  setCombinesWith({ ...combinesWith, shippingDiscounts: e.target.checked })
                }
              />
              {t('Shipping discounts', '배송비 할인')}
            </label>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            disabled={!canCreate}
            onClick={handleSubmit}
          >
            <Percent size={14} aria-hidden="true" />
            {t('Create Automatic Discount', '자동 할인 생성')}
          </button>
        </div>
      </aside>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">{t('Automatic Product Discounts', '자동 상품 할인')}</h2>
            <p className="panel-subtitle">
              {t(
                'Checkout-level discounts without modifying catalog product prices',
                '상품 카탈로그 가격을 바꾸지 않고 결제 단계에서 자동 할인을 적용합니다',
              )}
            </p>
          </div>
          <span className="badge badge-neutral tabular">{t(`${discounts.length} total`, `총 ${discounts.length}개`)}</span>
        </div>

        <div className="panel-body">
          {discounts.length === 0 ? (
            <div className="empty-state">
              <h3>{t('No automatic discounts configured', '설정된 자동 할인이 없습니다')}</h3>
              <p>{t('Create a percentage or fixed-amount automatic discount on the left.', '왼쪽에서 정률 또는 정액 자동 할인을 만들어 보세요.')}</p>
            </div>
          ) : (
            <div className="list-stack">
              {discounts.map((d) => {
                const comboLabels = [
                  d.combinesWith.productDiscounts ? t('Product', '상품') : null,
                  d.combinesWith.orderDiscounts ? t('Order', '주문') : null,
                  d.combinesWith.shippingDiscounts ? t('Shipping', '배송비') : null,
                ].filter((x): x is string => x !== null);

                return (
                  <div className="row-card" key={d.id}>
                    <div className="row-card-top">
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: 14 }}>{d.title}</strong>
                          {d.status === 'ACTIVE' && (
                            <span className="badge badge-success">{t('Active', '활성')}</span>
                          )}
                          {d.status === 'SCHEDULED' && (
                            <span className="badge badge-warning">{t('Scheduled', '예약됨')}</span>
                          )}
                          {d.status === 'EXPIRED' && (
                            <span className="badge badge-neutral">{t('Inactive', '비활성')}</span>
                          )}
                          <span className="badge badge-neutral">
                            {comboLabels.length > 0
                              ? t(`Combines: ${comboLabels.join(', ')}`, `중복: ${comboLabels.join(', ')}`)
                              : t('No combinations', '중복 불가')}
                          </span>
                        </div>
                        <div className="product-meta" style={{ marginTop: 4 }}>
                          {d.summary}
                        </div>
                        <div className="product-meta mono" style={{ marginTop: 4 }}>
                          {formatDateTime(d.startsAt, lang)}
                          {d.endsAt ? ` → ${formatDateTime(d.endsAt, lang)}` : t(' · No end date', ' · 종료일 없음')}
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
                            {t('Activate', '활성화')}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={busy}
                            onClick={() => onAction(d.id, 'deactivate')}
                          >
                            <Pause size={12} aria-hidden="true" />
                            {t('Deactivate', '비활성화')}
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-danger-outline btn-sm"
                          disabled={busy}
                          aria-label={t(`Delete ${d.title}`, `${d.title} 삭제`)}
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
