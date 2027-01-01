import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react';
import { useLocale } from '../lib/i18n';
import type { FilterSpec, ProductVariant } from '../types';
import { SearchableSelect } from './SearchableSelect';

interface Props {
  variants: ProductVariant[];
  filtered: ProductVariant[];
  selectedIds: Set<string>;
  filter: FilterSpec;
  onChange: (next: FilterSpec) => void;
  onSelectAllFiltered: () => void;
  onClearSelection: () => void;
}

export const EMPTY_FILTER: FilterSpec = {
  search: '',
  collection: '',
  vendor: '',
  productType: '',
  status: '',
  tag: '',
  tags: [],
  tagMatchMode: 'any',
  excludeTag: '',
  minPrice: '',
  maxPrice: '',
  minInventory: '',
  maxInventory: '',
  minMarginPct: '',
  maxMarginPct: '',
  hasCompareAt: '',
};

export function FilterBar({
  variants,
  filtered,
  selectedIds,
  filter,
  onChange,
  onSelectAllFiltered,
  onClearSelection,
}: Props) {
  const { t } = useLocale();
  const [showMore, setShowMore] = useState(false);

  const { collections, vendors, productTypes, tags } = useMemo(() => {
    const collectionSet = new Set<string>();
    const vendorSet = new Set<string>();
    const productTypeSet = new Set<string>();
    const tagSet = new Set<string>();
    for (const v of variants) {
      if (v.vendor) vendorSet.add(v.vendor);
      if (v.productType) productTypeSet.add(v.productType);
      for (const c of v.collections) collectionSet.add(c);
      for (const tag of v.tags) tagSet.add(tag);
    }
    return {
      collections: Array.from(collectionSet).sort(),
      vendors: Array.from(vendorSet).sort(),
      productTypes: Array.from(productTypeSet).sort(),
      tags: Array.from(tagSet).sort(),
    };
  }, [variants]);

  const advancedCount = [
    filter.productType,
    filter.status,
    filter.hasCompareAt,
    filter.minInventory || filter.maxInventory,
    filter.minMarginPct || filter.maxMarginPct,
    filter.tags.length > 0 ? '1' : '',
    filter.excludeTag,
  ].filter(Boolean).length;

  const hasFilters = Boolean(
    filter.search ||
      filter.collection ||
      filter.vendor ||
      filter.tag ||
      filter.minPrice ||
      filter.maxPrice ||
      advancedCount > 0,
  );

  return (
    <div className="filter-bar">
      <div className="filter-grid">
        <div className="field">
          <label className="field-label" htmlFor="filter-search">
            {t('Search product, SKU, or tag', '상품명, SKU 또는 태그 검색')}
          </label>
          <div className="input-icon-wrap">
            <Search size={14} className="input-icon" aria-hidden="true" />
            <input
              id="filter-search"
              className="input with-icon"
              type="search"
              placeholder={t('Product name, SKU, or tag…', '상품명, SKU 또는 태그 입력…')}
              value={filter.search}
              onChange={(e) => onChange({ ...filter, search: e.target.value })}
            />
          </div>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="filter-collection">
            {t('Collection', '컬렉션')}
          </label>
          <SearchableSelect
            id="filter-collection"
            clearable
            value={filter.collection}
            options={[
              { value: '', label: t('All collections', '전체 컬렉션') },
              ...collections.map((c) => ({ value: c, label: c })),
            ]}
            onChange={(collection) => onChange({ ...filter, collection })}
          />
        </div>

        <div className="field">
          <label className="field-label" htmlFor="filter-vendor">
            {t('Vendor', '공급업체')}
          </label>
          <SearchableSelect
            id="filter-vendor"
            clearable
            value={filter.vendor}
            options={[
              { value: '', label: t('All vendors', '전체 공급업체') },
              ...vendors.map((v) => ({ value: v, label: v })),
            ]}
            onChange={(vendor) => onChange({ ...filter, vendor })}
          />
        </div>

        <div className="field">
          <label className="field-label" htmlFor="filter-tag">
            {t('Tag', '태그')}
          </label>
          <SearchableSelect
            id="filter-tag"
            clearable
            value={filter.tag}
            options={[
              { value: '', label: t('All tags', '전체 태그') },
              ...tags.map((tagItem) => ({ value: tagItem, label: tagItem })),
            ]}
            onChange={(tag) => onChange({ ...filter, tag })}
          />
        </div>

        <div className="field">
          <label className="field-label" htmlFor="filter-min">
            {t('Min price', '최소 가격')}
          </label>
          <input
            id="filter-min"
            className="input tabular"
            type="number"
            min="0"
            placeholder="0"
            value={filter.minPrice}
            onChange={(e) => onChange({ ...filter, minPrice: e.target.value })}
          />
        </div>

        <div className="field">
          <label className="field-label" htmlFor="filter-max">
            {t('Max price', '최대 가격')}
          </label>
          <input
            id="filter-max"
            className="input tabular"
            type="number"
            min="0"
            placeholder="500"
            value={filter.maxPrice}
            onChange={(e) => onChange({ ...filter, maxPrice: e.target.value })}
          />
        </div>

        <button
          type="button"
          className="btn"
          disabled={!hasFilters}
          onClick={() => onChange(EMPTY_FILTER)}
          title={t('Clear all filters', '모든 필터 초기화')}
        >
          <RotateCcw size={13} aria-hidden="true" />
          {t('Clear', '초기화')}
        </button>
      </div>

      {showMore && (
        <div className="filter-advanced">
          <div className="filter-advanced-grid">
            <div className="field">
              <label className="field-label" htmlFor="filter-type">
                {t('Product type', '상품 유형')}
              </label>
              <SearchableSelect
                id="filter-type"
                clearable
                value={filter.productType}
                options={[
                  { value: '', label: t('All types', '전체 유형') },
                  ...productTypes.map((pt) => ({ value: pt, label: pt })),
                ]}
                onChange={(productType) => onChange({ ...filter, productType })}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="filter-status">
                {t('Status', '상태')}
              </label>
              <SearchableSelect
                id="filter-status"
                clearable
                value={filter.status}
                options={[
                  { value: '', label: t('All statuses', '전체 상태') },
                  { value: 'ACTIVE', label: t('Active', '활성') },
                  { value: 'DRAFT', label: t('Draft', '임시 저장') },
                  { value: 'ARCHIVED', label: t('Archived', '보관됨') },
                ]}
                onChange={(status) =>
                  onChange({ ...filter, status: status as FilterSpec['status'] })
                }
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="filter-compare-at">
                {t('Compare-at', '비교 가격')}
              </label>
              <SearchableSelect
                id="filter-compare-at"
                clearable
                value={filter.hasCompareAt}
                options={[
                  { value: '', label: t('Any', '전체') },
                  { value: 'yes', label: t('Has compare-at', '비교 가격 있음') },
                  { value: 'no', label: t('No compare-at', '비교 가격 없음') },
                ]}
                onChange={(hasCompareAt) =>
                  onChange({
                    ...filter,
                    hasCompareAt: hasCompareAt as FilterSpec['hasCompareAt'],
                  })
                }
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="filter-exclude-tag">
                {t('Exclude tag (NOT)', '제외 태그 (NOT)')}
              </label>
              <SearchableSelect
                id="filter-exclude-tag"
                clearable
                value={filter.excludeTag}
                options={[
                  { value: '', label: t('None', '없음') },
                  ...tags.map((tagItem) => ({ value: tagItem, label: tagItem })),
                ]}
                onChange={(excludeTag) => onChange({ ...filter, excludeTag })}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="filter-min-inv">
                {t('Min inv', '최소 재고')}
              </label>
              <input
                id="filter-min-inv"
                className="input tabular"
                type="number"
                min="0"
                placeholder="0"
                value={filter.minInventory}
                onChange={(e) => onChange({ ...filter, minInventory: e.target.value })}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="filter-max-inv">
                {t('Max inv', '최대 재고')}
              </label>
              <input
                id="filter-max-inv"
                className="input tabular"
                type="number"
                min="0"
                placeholder="999"
                value={filter.maxInventory}
                onChange={(e) => onChange({ ...filter, maxInventory: e.target.value })}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="filter-min-margin">
                {t('Min margin %', '최소 마진율 %')}
              </label>
              <input
                id="filter-min-margin"
                className="input tabular"
                type="number"
                placeholder="0"
                value={filter.minMarginPct}
                onChange={(e) => onChange({ ...filter, minMarginPct: e.target.value })}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="filter-max-margin">
                {t('Max margin %', '최대 마진율 %')}
              </label>
              <input
                id="filter-max-margin"
                className="input tabular"
                type="number"
                placeholder="100"
                value={filter.maxMarginPct}
                onChange={(e) => onChange({ ...filter, maxMarginPct: e.target.value })}
              />
            </div>
          </div>

          <div className="filter-tag-row">
            <div className="field" style={{ minWidth: 0, flex: '1 1 180px' }}>
              <label className="field-label" htmlFor="filter-multi-tag">
                {t('Multi-tag filter', '다중 태그 필터')}
              </label>
              <SearchableSelect
                id="filter-multi-tag"
                clearValueOnSelect
                placeholder={t('Search & add tag…', '태그 검색 및 추가…')}
                value=""
                options={tags
                  .filter((tagItem) => !filter.tags.includes(tagItem))
                  .map((tagItem) => ({ value: tagItem, label: tagItem }))}
                onChange={(tag) => {
                  if (tag && !filter.tags.includes(tag)) {
                    onChange({ ...filter, tags: [...filter.tags, tag] });
                  }
                }}
              />
            </div>

            <div className="field">
              <span className="field-label">{t('Tag match', '태그 일치 조건')}</span>
              <div className="interval-toggle" role="group" aria-label={t('Tag match mode', '태그 일치 방식')}>
                <button
                  type="button"
                  className={`interval-btn ${filter.tagMatchMode === 'any' ? 'active' : ''}`}
                  aria-pressed={filter.tagMatchMode === 'any'}
                  onClick={() => onChange({ ...filter, tagMatchMode: 'any' })}
                >
                  {t('ANY', '하나라도 일치')}
                </button>
                <button
                  type="button"
                  className={`interval-btn ${filter.tagMatchMode === 'all' ? 'active' : ''}`}
                  aria-pressed={filter.tagMatchMode === 'all'}
                  onClick={() => onChange({ ...filter, tagMatchMode: 'all' })}
                >
                  {t('ALL', '모두 일치')}
                </button>
              </div>
            </div>

            {filter.tags.length > 0 && (
              <div className="tag-list" style={{ alignSelf: 'end', paddingBottom: 4 }}>
                {filter.tags.map((tagItem) => (
                  <button
                    key={tagItem}
                    type="button"
                    className="tag-chip tag-chip-removable"
                    aria-label={t(`Remove tag ${tagItem}`, `태그 ${tagItem} 제거`)}
                    onClick={() =>
                      onChange({ ...filter, tags: filter.tags.filter((item) => item !== tagItem) })
                    }
                  >
                    {tagItem}
                    <X size={11} aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="filter-meta">
        <div className="summary-strip tabular">
          <span>
            {t('Showing', '표시 중')} <strong>{filtered.length}</strong> /{' '}
            <strong>{variants.length}</strong> {t('variants', '개 옵션')}
          </span>
          <span>
            {t('Selected:', '선택됨:')} <strong>{selectedIds.size}</strong>
          </span>
        </div>
        <div className="row-card-actions">
          <button
            type="button"
            className="btn btn-sm"
            aria-expanded={showMore}
            onClick={() => setShowMore((prev) => !prev)}
          >
            <SlidersHorizontal size={12} aria-hidden="true" />
            {t('More filters', '상세 필터')}
            {advancedCount > 0 ? ` (${advancedCount})` : ''}
            {showMore ? <ChevronUp size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
          </button>
          <button type="button" className="btn btn-sm" onClick={onSelectAllFiltered}>
            {t(`Select all matched (${filtered.length})`, `검색 결과 전체 선택 (${filtered.length})`)}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={selectedIds.size === 0}
            onClick={onClearSelection}
          >
            {t('Clear selection', '선택 해제')}
          </button>
        </div>
      </div>
    </div>
  );
}
