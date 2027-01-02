import { useEffect, useState } from 'react';
import { formatDateTime, useLocale } from '../lib/i18n';
import { formatMoney } from '../lib/priceEngine';
import { fetchProductHistory } from '../lib/storeClient';
import type { JobRuleConfig, PriceJob, ProductHistoryEntry } from '../types';
import { PolarisBanner, ProductThumb, usePolarisModal } from './PolarisPrimitives';

export interface ProductHistoryTarget {
  productId: string;
  productTitle: string;
  vendor?: string;
  imageUrl?: string | null;
}

interface Props {
  id?: string;
  product: ProductHistoryTarget | null;
  currencyCode: string;
  onClose: () => void;
  onLoadConfig?: (source: {
    kind: PriceJob['kind'];
    title?: string;
    config?: JobRuleConfig;
  }) => void;
}

export function ProductHistoryModal({
  id,
  product,
  currencyCode,
  onClose,
  onLoadConfig,
}: Props) {
  const { lang, t } = useLocale();
  const { modalId, modalRef } = usePolarisModal({
    id,
    open: product !== null,
    onClose,
  });

  const [entries, setEntries] = useState<ProductHistoryEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    if (!product) {
      setEntries([]);
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    void fetchProductHistory({ productId: product.productId, limit: 50 })
      .then((res) => {
        if (cancelled) return;
        setEntries(res.entries);
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [product?.productId, reloadTick]);

  return (
    <s-modal
      ref={modalRef as never}
      id={modalId}
      size="large"
      heading={
        product
          ? t(`Price & Tag History — ${product.productTitle}`, `가격·태그 이력 — ${product.productTitle}`)
          : t('Product History', '상품 변경 이력')
      }
    >
      <s-stack direction="block" gap="base">
        {product && (
          <div className="product-cell">
            <ProductThumb src={product.imageUrl} alt={product.productTitle} />
            <div className="product-cell-text">
              <s-text type="strong">{product.productTitle}</s-text>
              <s-text color="subdued" fontVariantNumeric="tabular-nums">
                {product.vendor ? `${product.vendor} · ` : ''}
                {t(`${entries.length} recorded changes`, `기록된 변경 ${entries.length}건`)}
              </s-text>
            </div>
          </div>
        )}

        {loading ? (
          <s-stack direction="inline" gap="small" alignItems="center">
            <s-spinner
              size="base"
              accessibilityLabel={t('Loading product history', '상품 이력 불러오는 중')}
            />
            <s-text color="subdued">
              {t('Loading recorded snapshots…', '저장된 변경 스냅샷을 불러오는 중…')}
            </s-text>
          </s-stack>
        ) : error ? (
          <PolarisBanner
            tone="critical"
            action={{
              content: t('Retry', '다시 시도'),
              onAction: () => setReloadTick((n) => n + 1),
            }}
          >
            <s-paragraph>{error}</s-paragraph>
          </PolarisBanner>
        ) : entries.length === 0 ? (
          <s-box padding="large" background="subdued" borderRadius="base">
            <s-stack direction="block" gap="small-200" alignItems="center">
              <s-heading>
                {t('No recorded changes for this product yet', '이 상품의 기록된 변경 이력이 없습니다')}
              </s-heading>
              <s-paragraph color="subdued">
                {t(
                  'Apply a bulk price update, flash sale, or tag edit to record per-product history automatically.',
                  '대량 가격 수정, 타임세일, 태그 편집을 실행하면 상품별 변경 이력이 자동으로 기록됩니다.',
                )}
              </s-paragraph>
            </s-stack>
          </s-box>
        ) : (
          <div className="entity-list">
            {entries.map((entry, idx) => {
              const curr = entry.currencyCode || currencyCode;
              const compareChanged = entry.prevCompareAt !== entry.newCompareAt;
              const costChanged = entry.prevCost !== entry.newCost;
              return (
                <div
                  key={`${entry.jobId}:${entry.variantId}:${idx}`}
                  className="entity-row"
                  data-product-history-entry={entry.jobId}
                >
                  <div className="entity-row-head">
                    <s-stack direction="block" gap="small-200">
                      <s-stack direction="inline" gap="small-200" alignItems="center">
                        <s-text type="strong">{entry.jobTitle}</s-text>
                        <s-badge tone="neutral">
                          {entry.jobKind === 'flash_sale'
                            ? t('Flash sale', '타임세일')
                            : entry.jobKind === 'tags'
                              ? t('Bulk tags', '대량 태그')
                              : entry.jobKind === 'market_price'
                                ? t('Market prices', '마켓 가격')
                                : entry.jobKind === 'csv_import'
                                  ? t('CSV import', 'CSV 가져오기')
                                  : entry.jobKind === 'catalog'
                                    ? t('Catalog edit', '카탈로그 편집')
                                    : entry.jobKind === 'inventory'
                                      ? t('Inventory', '재고 수량')
                                      : t('Bulk price', '대량 가격')}
                        </s-badge>
                        <s-badge tone={entry.jobStatus === 'applied' ? 'success' : 'neutral'}>
                          {entry.jobStatus === 'applied'
                            ? t('Applied', '적용됨')
                            : t('Reverted', '복원됨')}
                        </s-badge>
                        {entry.guardrail === 'clamped' && (
                          <s-badge tone="success">{t('Clamped', '하한 보호')}</s-badge>
                        )}
                        {entry.guardrail === 'skipped' && (
                          <s-badge tone="warning">{t('Skipped', '건너뜀')}</s-badge>
                        )}
                      </s-stack>

                      <s-text color="subdued" fontVariantNumeric="tabular-nums">
                        {entry.variantTitle} · {formatDateTime(entry.createdAt, lang)}
                        {entry.revertedAt
                          ? ` · ${t('Reverted', '복원됨')} ${formatDateTime(entry.revertedAt, lang)}`
                          : ''}
                      </s-text>
                    </s-stack>

                    {entry.hasConfig && entry.config && onLoadConfig && (
                      <s-button
                        variant="secondary"
                        icon="edit"
                        onClick={() => {
                          onLoadConfig({
                            kind: entry.jobKind,
                            title: entry.jobTitle,
                            config: entry.config,
                          });
                          onClose();
                        }}
                      >
                        {t('Load rule', '규칙 불러오기')}
                      </s-button>
                    )}
                  </div>

                  {entry.jobKind === 'tags' ? (
                    <s-stack direction="inline" gap="small-200" alignItems="center">
                      <s-text color="subdued">{t('Tags:', '태그:')}</s-text>
                      <s-text>
                        {entry.prevTags.length > 0 ? entry.prevTags.join(', ') : '—'}
                      </s-text>
                      <s-text color="subdued">→</s-text>
                      <s-text type="strong">
                        {entry.newTags.length > 0 ? entry.newTags.join(', ') : '—'}
                      </s-text>
                    </s-stack>
                  ) : entry.jobKind === 'inventory' ? (
                    <s-text fontVariantNumeric="tabular-nums">
                      {entry.locationName ? `${entry.locationName} · ` : ''}
                      {t('Qty', '재고')}: {entry.prevInventory ?? 0} →{' '}
                      <strong>{entry.newInventory ?? 0}</strong>
                    </s-text>
                  ) : entry.jobKind === 'catalog' ? (
                    <s-text>
                      {[
                        entry.newTitle && entry.newTitle !== entry.prevTitle
                          ? `${t('Title', '제목')}: ${entry.prevTitle} → ${entry.newTitle}`
                          : '',
                        entry.newStatus && entry.newStatus !== entry.prevStatus
                          ? `${t('Status', '상태')}: ${entry.prevStatus} → ${entry.newStatus}`
                          : '',
                        entry.newVendor !== undefined && entry.newVendor !== entry.prevVendor
                          ? `${t('Vendor', '공급업체')}: ${entry.prevVendor} → ${entry.newVendor}`
                          : '',
                        entry.newProductType !== undefined &&
                        entry.newProductType !== entry.prevProductType
                          ? `${t('Type', '유형')}: ${entry.prevProductType} → ${entry.newProductType}`
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </s-text>
                  ) : (
                    <s-stack direction="inline" gap="base" alignItems="center">
                      <s-text fontVariantNumeric="tabular-nums">
                        {t('Price', '가격')}:{' '}
                        <span className="tabular">{formatMoney(entry.prevPrice, curr)}</span> →{' '}
                        <strong className="tabular">{formatMoney(entry.newPrice, curr)}</strong>
                      </s-text>

                      {compareChanged && (
                        <s-text color="subdued" fontVariantNumeric="tabular-nums">
                          {t('Compare-at', '비교가')}:{' '}
                          {entry.prevCompareAt !== null ? formatMoney(entry.prevCompareAt, curr) : '—'}{' '}
                          →{' '}
                          {entry.newCompareAt !== null ? formatMoney(entry.newCompareAt, curr) : '—'}
                        </s-text>
                      )}

                      {costChanged && (
                        <s-text color="subdued" fontVariantNumeric="tabular-nums">
                          {t('Cost', '원가')}:{' '}
                          {entry.prevCost !== null ? formatMoney(entry.prevCost, curr) : '—'} →{' '}
                          {entry.newCost !== null ? formatMoney(entry.newCost, curr) : '—'}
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

      <s-button slot="secondary-actions" variant="secondary" onClick={onClose}>
        {t('Close', '닫기')}
      </s-button>
    </s-modal>
  );
}
