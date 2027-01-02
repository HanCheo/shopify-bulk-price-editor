import { useMemo, useState } from 'react';
import {
  formatDateTime,
  parseLocalDatetime,
  toDatetimeLocalInputValue,
  useLocale,
} from '../lib/i18n';
import { isZeroDecimalCurrency, summarizeAutoDiscount } from '../lib/priceEngine';
import type { AutoDiscount, CreateAutoDiscountInput, PlanLimits, ProductVariant } from '../types';
import { ConfirmModal } from './ConfirmModal';
import {
  PolarisBanner,
  PolarisCheckbox,
  PolarisNumberField,
  PolarisSearchField,
  PolarisTextField,
} from './PolarisPrimitives';
import { SearchableSelect } from './SearchableSelect';

interface Props {
  variants: ProductVariant[];
  discounts: AutoDiscount[];
  currencyCode: string;
  limits: PlanLimits;
  mode: 'live' | 'sandbox';
  busy: boolean;
  onCreate: (input: CreateAutoDiscountInput) => Promise<void>;
  onAction: (id: string, action: 'activate' | 'deactivate' | 'delete') => Promise<void>;
  onOpenPlans: () => void;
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
  limits,
  mode,
  busy,
  onCreate,
  onAction,
  onOpenPlans,
}: Props) {
  const { lang, t } = useLocale();
  const [title, setTitle] = useState(() =>
    mode === 'sandbox' ? t('Summer Automatic 15% Off', '여름 자동 15% 할인') : '',
  );
  const [valueType, setValueType] = useState<CreateAutoDiscountInput['valueType']>('percentage');
  const [value, setValue] = useState(15);
  const [scope, setScope] = useState<CreateAutoDiscountInput['scope']>('all');
  const [productQuery, setProductQuery] = useState('');
  const [selectedProductIds, setSelectedProductIds] = useState<Set<string>>(new Set());
  const [startsAt, setStartsAt] = useState(() => toDatetimeLocalInputValue(new Date()));
  const [endsAt, setEndsAt] = useState('');
  const [combinesWith, setCombinesWith] = useState({
    productDiscounts: false,
    orderDiscounts: true,
    shippingDiscounts: true,
  });
  const [pendingDelete, setPendingDelete] = useState<AutoDiscount | null>(null);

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

  const amountStep = isZeroDecimalCurrency(currencyCode) ? 1 : 0.01;
  const productIds = scope === 'all' ? [] : Array.from(selectedProductIds);
  const parsedStart = parseLocalDatetime(startsAt);
  const parsedEnd = endsAt.trim() ? parseLocalDatetime(endsAt) : null;
  const isValueValid =
    Number.isFinite(value) && value > 0 && (valueType !== 'percentage' || value <= 100);
  const isEndValid =
    !endsAt.trim() ||
    (parsedEnd !== null && parsedStart !== null && parsedEnd.getTime() > parsedStart.getTime());
  const startError =
    parsedStart === null
      ? t('Choose a valid start date & time.', '올바른 시작 일시를 선택하세요.')
      : undefined;
  const endError = !isEndValid
    ? t('End date must be after start date.', '종료 일시는 시작 일시보다 나중이어야 합니다.')
    : undefined;
  const valueError = !isValueValid
    ? valueType === 'percentage'
      ? t('Enter a percentage between 0.01 and 100.', '0.01~100 사이의 할인율을 입력하세요.')
      : t('Enter an amount greater than 0.', '0보다 큰 할인 금액을 입력하세요.')
    : undefined;
  const discountsBlocked = limits.maxAutoDiscounts !== null && limits.maxAutoDiscounts <= 0;
  const canCreate =
    !busy &&
    !discountsBlocked &&
    title.trim().length > 0 &&
    isValueValid &&
    parsedStart !== null &&
    isEndValid &&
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
    lang,
  );

  function handleSubmit() {
    if (!canCreate || !parsedStart) return;
    void onCreate({
      title: title.trim(),
      valueType,
      value,
      scope,
      productIds,
      startsAt: parsedStart.toISOString(),
      endsAt: parsedEnd ? parsedEnd.toISOString() : null,
      combinesWith,
    });
  }

  return (
    <s-stack direction="block" gap="base">
      {discountsBlocked && (
        <PolarisBanner
          tone="info"
          action={{ content: t('View Plans', '플랜 보기'), onAction: onOpenPlans }}
        >
          <s-paragraph>
            {t(
              'Automatic product discounts require Inkbevel Bulk Editor Growth or higher. Upgrade your plan to create native Shopify checkout discounts.',
              '자동 상품 할인은 Growth 이상 플랜에서 사용할 수 있습니다. 네이티브 자동 할인을 생성하려면 플랜을 업그레이드하세요.',
            )}
          </s-paragraph>
        </PolarisBanner>
      )}

      <div className="ink-split">
        <div className="ink-split-panel">
          <s-section accessibilityLabel={t('Create automatic discount', '자동 할인 생성')}>
            <div className="form-stack">
              <s-stack direction="block" gap="small-300">
                <s-heading>{t('Create Automatic Discount', '자동 할인 생성')}</s-heading>
                <s-text color="subdued">{previewSummary}</s-text>
              </s-stack>

              <PolarisTextField
                id="disc-title"
                label={t('Discount title', '할인 이름')}
                placeholder={t('e.g. Summer Automatic 15% Off', '예: 여름 자동 15% 할인')}
                value={title}
                onChange={setTitle}
              />

              <div className="form-grid-2">
                <SearchableSelect
                  id="disc-type"
                  label={t('Discount type', '할인 유형')}
                  value={valueType}
                  options={[
                    { value: 'percentage', label: t('Percentage (%)', '정률 (%)') },
                    { value: 'amount', label: t('Fixed amount (/item)', '정액 (개당)') },
                  ]}
                  onChange={(val) =>
                    setValueType(val as CreateAutoDiscountInput['valueType'])
                  }
                />
                <PolarisNumberField
                  id="disc-value"
                  label={
                    valueType === 'percentage'
                      ? t('Percent off (%)', '할인율 (%)')
                      : t('Amount off', '할인 금액')
                  }
                  min={valueType === 'percentage' ? 0.01 : amountStep}
                  max={valueType === 'percentage' ? 100 : undefined}
                  step={valueType === 'percentage' ? 0.1 : amountStep}
                  error={valueError}
                  value={String(value)}
                  onChange={(val) => setValue(val === '' ? 0 : Number(val))}
                />
              </div>

              <SearchableSelect
                id="disc-scope"
                label={t('Applies to', '적용 대상')}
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

              {scope === 'products' && (
                <s-stack direction="block" gap="small-200">
                  <div className="table-toolbar-row">
                    <s-text type="strong">
                      {t(
                        `Target products (${selectedProductIds.size}/${MAX_DISCOUNT_PRODUCTS})`,
                        `대상 상품 (${selectedProductIds.size}/${MAX_DISCOUNT_PRODUCTS})`,
                      )}
                    </s-text>
                    <s-stack direction="inline" gap="small-200">
                      <s-button
                        variant="tertiary"
                        disabled={visibleProducts.length === 0 || undefined}
                        onClick={selectVisibleProducts}
                      >
                        {t('Select visible', '표시 항목 선택')}
                      </s-button>
                      <s-button
                        variant="tertiary"
                        disabled={selectedProductIds.size === 0 || undefined}
                        onClick={() => setSelectedProductIds(new Set())}
                      >
                        {t('Clear', '초기화')}
                      </s-button>
                    </s-stack>
                  </div>

                  <PolarisSearchField
                    id="disc-prod-search"
                    label={t('Filter products or vendors', '상품 또는 공급업체 검색')}
                    labelHidden
                    placeholder={t('Filter products or vendors…', '상품 또는 공급업체 검색…')}
                    value={productQuery}
                    onChange={setProductQuery}
                  />

                  <div className="scroll-picker">
                    {visibleProducts.length === 0 ? (
                      <s-text color="subdued">
                        {t('No matching products', '일치하는 상품이 없습니다')}
                      </s-text>
                    ) : (
                      <s-stack direction="block" gap="small-200">
                        {visibleProducts.map((p) => (
                          <PolarisCheckbox
                            key={p.productId}
                            label={`${p.productTitle} (${p.vendor})`}
                            checked={selectedProductIds.has(p.productId)}
                            onChange={() => toggleProduct(p.productId)}
                          />
                        ))}
                      </s-stack>
                    )}
                  </div>
                </s-stack>
              )}

              <div className="native-field">
                <label htmlFor="disc-start" className="native-field-label">
                  {t('Starts at', '시작 일시')}
                </label>
                <input
                  id="disc-start"
                  type="datetime-local"
                  className="native-field-input"
                  value={startsAt}
                  onChange={(e) => setStartsAt(e.target.value)}
                />
                {startError && <span className="native-field-error">{startError}</span>}
              </div>

              <div className="native-field">
                <label htmlFor="disc-end" className="native-field-label">
                  {t('Ends at (optional)', '종료 일시 (선택)')}
                </label>
                <input
                  id="disc-end"
                  type="datetime-local"
                  className="native-field-input"
                  value={endsAt}
                  onChange={(e) => setEndsAt(e.target.value)}
                />
                {endError && <span className="native-field-error">{endError}</span>}
              </div>

              <s-stack direction="block" gap="small-200">
                <s-text type="strong">{t('Combinations', '할인 중복 적용')}</s-text>
                <PolarisCheckbox
                  label={t('Product discounts', '상품 할인')}
                  checked={combinesWith.productDiscounts}
                  onChange={(checked) =>
                    setCombinesWith({ ...combinesWith, productDiscounts: checked })
                  }
                />
                <PolarisCheckbox
                  label={t('Order discounts', '주문 할인')}
                  checked={combinesWith.orderDiscounts}
                  onChange={(checked) =>
                    setCombinesWith({ ...combinesWith, orderDiscounts: checked })
                  }
                />
                <PolarisCheckbox
                  label={t('Shipping discounts', '배송비 할인')}
                  checked={combinesWith.shippingDiscounts}
                  onChange={(checked) =>
                    setCombinesWith({ ...combinesWith, shippingDiscounts: checked })
                  }
                />
              </s-stack>

              <s-button
                variant="primary"
                inlineSize="fill"
                icon="discount"
                loading={busy || undefined}
                disabled={!canCreate || undefined}
                onClick={handleSubmit}
              >
                {t('Create Automatic Discount', '자동 할인 생성')}
              </s-button>
            </div>
          </s-section>
        </div>

        <div className="ink-split-main">
          <s-section accessibilityLabel={t('Automatic product discounts', '자동 상품 할인 목록')}>
            <s-stack direction="block" gap="base">
              <div className="table-toolbar-row">
                <s-stack direction="block" gap="small-300">
                  <s-heading>{t('Automatic Product Discounts', '자동 상품 할인')}</s-heading>
                  <s-text color="subdued">
                    {t(
                      'Checkout-level discounts without modifying catalog product prices',
                      '상품 카탈로그 가격을 바꾸지 않고 결제 단계에서 자동 할인을 적용합니다',
                    )}
                  </s-text>
                </s-stack>
                <s-badge tone="info">
                  {t(`${discounts.length} total`, `총 ${discounts.length}개`)}
                </s-badge>
              </div>

              <s-divider />

              {discounts.length === 0 ? (
                <s-box padding="large" background="subdued" borderRadius="base">
                  <s-stack direction="block" gap="small-200" alignItems="center">
                    <s-heading>
                      {t('No automatic discounts configured', '설정된 자동 할인이 없습니다')}
                    </s-heading>
                    <s-paragraph color="subdued">
                      {t(
                        'Create a percentage or fixed-amount automatic discount on the left.',
                        '왼쪽에서 정률 또는 정액 자동 할인을 만들어 보세요.',
                      )}
                    </s-paragraph>
                  </s-stack>
                </s-box>
              ) : (
                <div className="entity-list">
                  {discounts.map((d) => {
                    const comboLabels = [
                      d.combinesWith.productDiscounts ? t('Product', '상품') : null,
                      d.combinesWith.orderDiscounts ? t('Order', '주문') : null,
                      d.combinesWith.shippingDiscounts ? t('Shipping', '배송비') : null,
                    ].filter((x): x is string => x !== null);

                    return (
                      <div key={d.id} className="entity-row">
                        <div className="entity-row-head">
                          <s-stack direction="block" gap="small-200">
                            <s-stack direction="inline" gap="small-200" alignItems="center">
                              <s-text type="strong">{d.title}</s-text>
                              {d.status === 'ACTIVE' && (
                                <s-badge tone="success">{t('Active', '활성')}</s-badge>
                              )}
                              {d.status === 'SCHEDULED' && (
                                <s-badge tone="caution">{t('Scheduled', '예약됨')}</s-badge>
                              )}
                              {d.status === 'EXPIRED' && (
                                <s-badge tone="neutral">{t('Inactive', '비활성')}</s-badge>
                              )}
                              <s-badge tone="neutral">
                                {comboLabels.length > 0
                                  ? t(
                                      `Combines: ${comboLabels.join(', ')}`,
                                      `중복: ${comboLabels.join(', ')}`,
                                    )
                                  : t('No combinations', '중복 불가')}
                              </s-badge>
                            </s-stack>

                            <s-text color="subdued">{d.summary}</s-text>

                            <s-text color="subdued" fontVariantNumeric="tabular-nums">
                              {formatDateTime(d.startsAt, lang)}
                              {d.endsAt
                                ? ` → ${formatDateTime(d.endsAt, lang)}`
                                : t(' · No end date', ' · 종료일 없음')}
                            </s-text>
                          </s-stack>

                          <s-stack direction="inline" gap="small-200">
                            {d.status !== 'ACTIVE' ? (
                              <s-button
                                variant="primary"
                                icon="play"
                                disabled={busy || undefined}
                                onClick={() => void onAction(d.id, 'activate')}
                              >
                                {t('Activate', '활성화')}
                              </s-button>
                            ) : (
                              <s-button
                                variant="secondary"
                                icon="pause-circle"
                                disabled={busy || undefined}
                                onClick={() => void onAction(d.id, 'deactivate')}
                              >
                                {t('Deactivate', '비활성화')}
                              </s-button>
                            )}
                            <s-button
                              variant="secondary"
                              tone="critical"
                              icon="delete"
                              disabled={busy || undefined}
                              accessibilityLabel={t(`Delete ${d.title}`, `${d.title} 삭제`)}
                              onClick={() => setPendingDelete(d)}
                            />
                          </s-stack>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </s-stack>
          </s-section>
        </div>
      </div>

      <ConfirmModal
        open={pendingDelete !== null}
        title={t('Delete Automatic Discount', '자동 할인 삭제 확인')}
        confirmLabel={t('Delete discount', '할인 삭제')}
        destructive
        loading={busy}
        warningText={t(
          'Deleting this automatic discount immediately removes it from Shopify checkout.',
          '이 자동 할인을 삭제하면 Shopify 결제 단계에서 즉시 제거됩니다.',
        )}
        summaryLines={
          pendingDelete
            ? [
                `${t('Discount', '할인')}: ${pendingDelete.title}`,
                `${t('Summary', '요약')}: ${pendingDelete.summary}`,
              ]
            : []
        }
        onCancel={() => setPendingDelete(null)}
        onConfirm={async () => {
          if (!pendingDelete) return;
          const id = pendingDelete.id;
          setPendingDelete(null);
          await onAction(id, 'delete');
        }}
      />
    </s-stack>
  );
}
