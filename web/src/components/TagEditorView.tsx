import { useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import { useLocale } from '../lib/i18n';
import { computeTagChange, filterVariants, summarizeTagRule } from '../lib/priceEngine';
import type { FilterSpec, ProductVariant, TagRule } from '../types';
import { EMPTY_FILTER, FilterBar } from './FilterBar';
import { SearchableSelect } from './SearchableSelect';

interface Props {
  variants: ProductVariant[];
  busy: boolean;
  onApply: (title: string, targets: ProductVariant[], rule: TagRule) => Promise<void>;
}

const PREVIEW_PAGE_SIZE = 100;

export function TagEditorView({ variants, busy, onApply }: Props) {
  const { t } = useLocale();
  const [filter, setFilter] = useState<FilterSpec>(EMPTY_FILTER);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [visibleCount, setVisibleCount] = useState(PREVIEW_PAGE_SIZE);
  const [rule, setRule] = useState<TagRule>({
    op: 'add',
    tagsInput: 'flash-ready, seasonal-promo',
    replaceFrom: 'clearance',
    replaceTo: 'archive-sale',
  });

  const filtered = useMemo(() => filterVariants(variants, filter), [variants, filter]);
  const targets = useMemo(
    () => (selectedIds.size > 0 ? filtered.filter((v) => selectedIds.has(v.id)) : filtered),
    [filtered, selectedIds],
  );

  // Deduplicate by productId since Shopify tags live on the Product resource
  const { filteredProducts, variantIdsByProduct } = useMemo(() => {
    const products: ProductVariant[] = [];
    const seen = new Set<string>();
    const byProduct = new Map<string, string[]>();
    for (const v of filtered) {
      const list = byProduct.get(v.productId);
      if (list) {
        list.push(v.id);
      } else {
        byProduct.set(v.productId, [v.id]);
      }
      if (!seen.has(v.productId)) {
        seen.add(v.productId);
        products.push(v);
      }
    }
    return { filteredProducts: products, variantIdsByProduct: byProduct };
  }, [filtered]);

  const targetProductCount = useMemo(
    () => new Set(targets.map((v) => v.productId)).size,
    [targets],
  );

  const visibleProducts = filteredProducts.slice(0, visibleCount);
  const remainingCount = Math.max(0, filteredProducts.length - visibleProducts.length);

  function handleFilterChange(next: FilterSpec) {
    setFilter(next);
    setVisibleCount(PREVIEW_PAGE_SIZE);
  }

  function toggleProduct(productId: string) {
    const ids = variantIdsByProduct.get(productId) ?? [];
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const allSelected = ids.length > 0 && ids.every((id) => next.has(id));
      for (const id of ids) {
        if (allSelected) next.delete(id);
        else next.add(id);
      }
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
        onChange={handleFilterChange}
        onSelectAllFiltered={() => setSelectedIds(new Set(filtered.map((v) => v.id)))}
        onClearSelection={() => setSelectedIds(new Set())}
      />

      <div className="workspace-grid">
        <aside className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">{t('Bulk Tag Editor', '대량 태그 편집')}</h2>
              <p className="panel-subtitle">
                {t(
                  'Add, remove, or replace product tags in bulk with 1-click rollback',
                  '상품 태그를 일괄 추가·삭제·치환하고 1-클릭으로 복원합니다',
                )}
              </p>
            </div>
          </div>

          <div className="panel-body rule-stack">
            <div className="field">
              <label className="field-label" htmlFor="tag-op">
                {t('Tag operation', '태그 작업')}
              </label>
              <SearchableSelect
                id="tag-op"
                value={rule.op}
                options={[
                  { value: 'add', label: t('Add tags', '태그 추가') },
                  { value: 'remove', label: t('Remove tags', '태그 삭제') },
                  { value: 'replace', label: t('Replace tag (old → new)', '태그 치환 (기존 → 신규)') },
                ]}
                onChange={(op) => setRule({ ...rule, op: op as TagRule['op'] })}
              />
            </div>

            {rule.op === 'replace' ? (
              <>
                <div className="field">
                  <label className="field-label" htmlFor="tag-from">
                    {t('Existing tag to replace', '바꿀 기존 태그')}
                  </label>
                  <input
                    id="tag-from"
                    className="input mono"
                    type="text"
                    value={rule.replaceFrom}
                    onChange={(e) => setRule({ ...rule, replaceFrom: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="tag-to">
                    {t('Replacement tag (blank removes)', '새 태그 (비워두면 삭제)')}
                  </label>
                  <input
                    id="tag-to"
                    className="input mono"
                    type="text"
                    value={rule.replaceTo}
                    onChange={(e) => setRule({ ...rule, replaceTo: e.target.value })}
                  />
                </div>
              </>
            ) : (
              <div className="field">
                <label className="field-label" htmlFor="tag-list">
                  {t('Comma-separated tags', '쉼표로 구분된 태그')}
                </label>
                <input
                  id="tag-list"
                  className="input mono"
                  type="text"
                  placeholder="winter-sale, promo"
                  value={rule.tagsInput}
                  onChange={(e) => setRule({ ...rule, tagsInput: e.target.value })}
                />
              </div>
            )}

            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || targets.length === 0}
              onClick={() => onApply(summarizeTagRule(rule), targets, rule)}
            >
              <Check size={14} aria-hidden="true" />
              {t(`Apply to ${targetProductCount} products`, `${targetProductCount}개 상품에 적용`)}
            </button>
          </div>
        </aside>

        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">{t('Tag Before → After Preview', '태그 변경 전 → 후 미리보기')}</h2>
              <p className="panel-subtitle tabular">
                {t(
                  `${targetProductCount} target products (${targets.length} variants)`,
                  `대상 상품 ${targetProductCount}개 (옵션 ${targets.length}개)`,
                )}
              </p>
            </div>
          </div>

          {filteredProducts.length === 0 ? (
            <div className="empty-state">
              <h3>{t('No products match the active filter', '조건에 맞는 상품이 없습니다')}</h3>
              <p>{t('Adjust your filter above to preview tag updates.', '위 필터를 조정해 태그 변경 미리보기를 확인하세요.')}</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th style={{ width: 32 }}>
                      <input
                        type="checkbox"
                        aria-label={t('Select all filtered products', '검색된 상품 전체 선택')}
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
                    <th>{t('Product', '상품')}</th>
                    <th>{t('Vendor / Collections', '공급업체 / 컬렉션')}</th>
                    <th>{t('Current Tags', '현재 태그')}</th>
                    <th>{t('New Tags', '변경 후 태그')}</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleProducts.map((p) => {
                    const diff = computeTagChange(p, rule);
                    const prevSet = new Set(diff.prevTags);
                    const nextSet = new Set(diff.newTags);
                    const prodVariantIds = variantIdsByProduct.get(p.productId) ?? [];
                    const isChecked =
                      prodVariantIds.length > 0 && prodVariantIds.every((id) => selectedIds.has(id));

                    return (
                      <tr key={p.productId}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Select ${p.productTitle}`}
                            checked={isChecked}
                            onChange={() => toggleProduct(p.productId)}
                          />
                        </td>
                        <td>
                          <div className="product-name">{p.productTitle}</div>
                          <div className="product-meta">{p.productType}</div>
                        </td>
                        <td>
                          <div className="product-meta">{p.vendor}</div>
                          <div className="product-meta">{p.collections.join(', ')}</div>
                        </td>
                        <td>
                          <div className="tag-list">
                            {diff.prevTags.map((t) => (
                              <span
                                key={t}
                                className={`tag-chip ${!nextSet.has(t) ? 'removed' : ''}`}
                              >
                                {t}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td>
                          <div className="tag-list">
                            {diff.newTags.map((t) => (
                              <span
                                key={t}
                                className={`tag-chip ${!prevSet.has(t) ? 'added' : ''}`}
                              >
                                {t}
                              </span>
                            ))}
                          </div>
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
                      `Showing ${visibleProducts.length} of ${filteredProducts.length} products`,
                      `${filteredProducts.length}개 중 ${visibleProducts.length}개 표시`,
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
