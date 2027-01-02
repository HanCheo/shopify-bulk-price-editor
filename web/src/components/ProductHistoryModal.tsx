import { useEffect, useRef, useState } from 'react';
import { formatDateTime, useLocale } from '../lib/i18n';
import { formatMoney } from '../lib/priceEngine';
import { fetchProductHistory } from '../lib/storeClient';
import type { JobRuleConfig, PriceJob, ProductHistoryEntry } from '../types';
import { PolarisBanner, ProductThumb } from './PolarisPrimitives';

export interface ProductHistoryTarget {
  productId: string;
  productTitle: string;
  vendor?: string;
  imageUrl?: string | null;
}

interface Props {
  product: ProductHistoryTarget | null;
  currencyCode: string;
  onClose: () => void;
  onLoadConfig?: (source: {
    kind: PriceJob['kind'];
    title?: string;
    config?: JobRuleConfig;
  }) => void;
}

type ModalEl = HTMLElement & {
  showOverlay?: () => void;
  hideOverlay?: () => void;
};

export function ProductHistoryModal({
  product,
  currencyCode,
  onClose,
  onLoadConfig,
}: Props) {
  const { lang, t } = useLocale();
  const modalRef = useRef<ModalEl>(null);
  const openRef = useRef(false);
  const onCloseRef = useRef(onClose);
  openRef.current = product !== null;
  onCloseRef.current = onClose;

  const [entries, setEntries] = useState<ProductHistoryEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const el = modalRef.current;
    if (!el) return;
    if (product) {
      el.showOverlay?.();
    } else {
      el.hideOverlay?.();
    }
  }, [product]);

  useEffect(() => {
    const el = modalRef.current;
    if (!el) return;
    const handleHide = () => {
      if (openRef.current) onCloseRef.current();
    };
    el.addEventListener('hide', handleHide);
    return () => el.removeEventListener('hide', handleHide);
  }, []);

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
      id="product-history-modal"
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
