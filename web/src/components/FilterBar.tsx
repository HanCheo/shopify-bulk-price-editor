import { useMemo, useState } from 'react';
import { useLocale } from '../lib/i18n';
import { getFilterCollections } from '../lib/priceEngine';
import type { FilterSpec, ProductVariant } from '../types';
import {
  PolarisChip,
  PolarisNumberField,
  PolarisSearchField,
} from './PolarisPrimitives';
import { SearchableSelect } from './SearchableSelect';

interface Props {
  variants: ProductVariant[];
  filtered: ProductVariant[];
  selectedIds: Set<string>;
  filter: FilterSpec;
  onChange: (next: FilterSpec) => void;
  onSelectAllFiltered: () => void;
  onClearSelection: () => void;
  embedded?: boolean;
  hideSelectAll?: boolean;
}

export const EMPTY_FILTER: FilterSpec = {
  search: '',
  collection: '',
  collections: [],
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
  embedded = false,
  hideSelectAll = false,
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

  const drawerFilterCount = [
    filter.vendor,
    filter.tag,
    filter.minPrice || filter.maxPrice,
    filter.productType,
    filter.status,
    filter.hasCompareAt,
    filter.minInventory || filter.maxInventory,
    filter.minMarginPct || filter.maxMarginPct,
    filter.tags.length > 0 ? '1' : '',
    filter.excludeTag,
  ].filter(Boolean).length;

  const selectedCollections = useMemo(
    () => getFilterCollections(filter),
    [filter.collection, filter.collections],
  );

  const visibleSelectedCount = useMemo(() => {
    if (selectedIds.size === 0) return 0;
    let count = 0;
    for (const v of filtered) {
      if (selectedIds.has(v.id)) count += 1;
    }
    return count;
  }, [filtered, selectedIds]);

  const hasFilters = Boolean(
    filter.search || selectedCollections.length > 0 || drawerFilterCount > 0,
  );

  const body = (
    <div className="table-filters-bar">
      <div className="table-toolbar-row">
        <div className="table-toolbar-group" style={{ flex: '1 1 380px' }}>
          <div style={{ flex: '0 1 220px', minWidth: 190 }}>
            <SearchableSelect
              id="filter-collection"
              label={t('Collections', '컬렉션')}
              labelHidden
              multiple
              clearable
              placeholder={
                selectedCollections.length > 0
                  ? t(
                      `${selectedCollections.length} collections · Search…`,
                      `${selectedCollections.length}개 컬렉션 · 검색…`,
                    )
                  : t('All collections', '전체 컬렉션')
              }
              values={selectedCollections}
              options={collections.map((c) => ({ value: c, label: c }))}
              onChangeValues={(nextCollections) =>
                onChange({ ...filter, collection: '', collections: nextCollections })
              }
            />
          </div>

          <div style={{ flex: '1 1 240px', maxWidth: 320 }}>
            <PolarisSearchField
              id="filter-search"
              label={t('Search and filter', '검색 및 필터')}
              labelHidden
              placeholder={t('Search products, SKU, or tag…', '검색 및 필터')}
              value={filter.search}
              onChange={(search) => onChange({ ...filter, search })}
            />
          </div>

          <s-press-button
            variant="secondary"
            icon="filter"
            pressed={showMore || undefined}
            onClick={() => setShowMore((prev) => !prev)}
          >
            {drawerFilterCount > 0
              ? t(`Filters (${drawerFilterCount})`, `필터 (${drawerFilterCount})`)
              : t('Filters', '필터')}
          </s-press-button>

          {hasFilters && (
            <s-button
              variant="tertiary"
              icon="reset"
              accessibilityLabel={t('Clear all filters', '모든 필터 초기화')}
              onClick={() => onChange(EMPTY_FILTER)}
            >
              {t('Clear', '초기화')}
            </s-button>
          )}
        </div>

        <div className="table-toolbar-group">
          <s-text color="subdued" fontVariantNumeric="tabular-nums">
            <strong>{filtered.length}</strong> / {variants.length}
            {visibleSelectedCount > 0
              ? ` · ${t(`${visibleSelectedCount} selected`, `${visibleSelectedCount}개 선택`)}`
              : ''}
          </s-text>

          {!hideSelectAll && (
            <s-button
              variant="secondary"
              disabled={filtered.length === 0 || undefined}
              onClick={onSelectAllFiltered}
            >
              {t(`Select all (${filtered.length})`, `전체 선택 (${filtered.length})`)}
            </s-button>
          )}

          {visibleSelectedCount > 0 && (
            <s-button variant="tertiary" onClick={onClearSelection}>
              {t('Clear selection', '선택 해제')}
            </s-button>
          )}
        </div>
      </div>

      {selectedCollections.length > 0 && (
        <div className="filter-active-chips" data-collection-chips="">
          {selectedCollections.map((col) => (
            <PolarisChip
              key={col}
              removable
              accessibilityLabel={t(`Remove collection ${col}`, `${col} 컬렉션 제거`)}
              onRemove={() =>
                onChange({
                  ...filter,
                  collection: '',
                  collections: selectedCollections.filter((item) => item !== col),
                })
              }
            >
              {col}
            </PolarisChip>
          ))}
        </div>
      )}

      {showMore && (
        <s-stack direction="block" gap="small">
          <s-divider />

          <div className="filter-grid-4">
            <SearchableSelect
              id="filter-vendor"
              label={t('Vendor', '공급업체')}
              clearable
              value={filter.vendor}
              options={[
                { value: '', label: t('All vendors', '전체 공급업체') },
                ...vendors.map((v) => ({ value: v, label: v })),
              ]}
              onChange={(vendor) => onChange({ ...filter, vendor })}
            />

            <SearchableSelect
              id="filter-tag"
              label={t('Tag', '태그')}
              clearable
              value={filter.tag}
              options={[
                { value: '', label: t('All tags', '전체 태그') },
                ...tags.map((tagItem) => ({ value: tagItem, label: tagItem })),
              ]}
              onChange={(tag) => onChange({ ...filter, tag })}
            />

            <PolarisNumberField
              id="filter-min"
              label={t('Min price', '최소 가격')}
              min={0}
              placeholder="0"
              value={filter.minPrice}
              onChange={(minPrice) => onChange({ ...filter, minPrice })}
            />

            <PolarisNumberField
              id="filter-max"
              label={t('Max price', '최대 가격')}
              min={0}
              placeholder="500"
              value={filter.maxPrice}
              onChange={(maxPrice) => onChange({ ...filter, maxPrice })}
            />

            <SearchableSelect
              id="filter-type"
              label={t('Product type', '상품 유형')}
              clearable
              value={filter.productType}
              options={[
                { value: '', label: t('All types', '전체 유형') },
                ...productTypes.map((pt) => ({ value: pt, label: pt })),
              ]}
              onChange={(productType) => onChange({ ...filter, productType })}
            />

            <SearchableSelect
              id="filter-status"
              label={t('Status', '상태')}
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

            <SearchableSelect
              id="filter-compare-at"
              label={t('Compare-at', '비교 가격')}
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

            <SearchableSelect
              id="filter-exclude-tag"
              label={t('Exclude tag (NOT)', '제외 태그 (NOT)')}
              clearable
              value={filter.excludeTag}
              options={[
                { value: '', label: t('None', '없음') },
                ...tags.map((tagItem) => ({ value: tagItem, label: tagItem })),
              ]}
              onChange={(excludeTag) => onChange({ ...filter, excludeTag })}
            />

            <PolarisNumberField
              id="filter-min-inv"
              label={t('Min inv', '최소 재고')}
              min={0}
              placeholder="0"
              value={filter.minInventory}
              onChange={(minInventory) => onChange({ ...filter, minInventory })}
            />

            <PolarisNumberField
              id="filter-max-inv"
              label={t('Max inv', '최대 재고')}
              min={0}
              placeholder="999"
              value={filter.maxInventory}
              onChange={(maxInventory) => onChange({ ...filter, maxInventory })}
            />

            <PolarisNumberField
              id="filter-min-margin"
              label={t('Min margin %', '최소 마진율 %')}
              placeholder="0"
              value={filter.minMarginPct}
              onChange={(minMarginPct) => onChange({ ...filter, minMarginPct })}
            />

            <PolarisNumberField
              id="filter-max-margin"
              label={t('Max margin %', '최대 마진율 %')}
              placeholder="100"
              value={filter.maxMarginPct}
              onChange={(maxMarginPct) => onChange({ ...filter, maxMarginPct })}
            />
          </div>

          <div className="table-toolbar-group" style={{ alignItems: 'flex-end' }}>
            <div style={{ flex: '1 1 220px', maxWidth: 320 }}>
              <SearchableSelect
                id="filter-multi-tag"
                label={t('Multi-tag filter', '다중 태그 필터')}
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

            <s-stack direction="block" gap="small-300">
              <s-text color="subdued">{t('Tag match', '태그 일치 조건')}</s-text>
              <s-stack direction="inline" gap="small-200" alignItems="center">
                <s-press-button
                  variant="secondary"
                  pressed={filter.tagMatchMode === 'any' || undefined}
                  onClick={() => onChange({ ...filter, tagMatchMode: 'any' })}
                >
                  {t('ANY', '하나라도 일치')}
                </s-press-button>
                <s-press-button
                  variant="secondary"
                  pressed={filter.tagMatchMode === 'all' || undefined}
                  onClick={() => onChange({ ...filter, tagMatchMode: 'all' })}
                >
                  {t('ALL', '모두 일치')}
                </s-press-button>
              </s-stack>
            </s-stack>

            {filter.tags.length > 0 && (
              <div className="table-toolbar-group">
                {filter.tags.map((tagItem) => (
                  <PolarisChip
                    key={tagItem}
                    removable
                    accessibilityLabel={t(`Remove tag ${tagItem}`, `${tagItem} 태그 제거`)}
                    onRemove={() =>
                      onChange({
                        ...filter,
                        tags: filter.tags.filter((item) => item !== tagItem),
                      })
                    }
                  >
                    {tagItem}
                  </PolarisChip>
                ))}
              </div>
            )}
          </div>
        </s-stack>
      )}
    </div>
  );

  if (embedded) {
    return body;
  }

  return (
    <s-section padding="none" accessibilityLabel={t('Product filters', '상품 필터')}>
      {body}
    </s-section>
  );
}
