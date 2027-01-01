import { useMemo, useState } from 'react';
import {
  BlockStack,
  Button,
  ButtonGroup,
  Collapsible,
  Divider,
  Icon,
  InlineGrid,
  InlineStack,
  Tag,
  Text,
  TextField,
} from '@shopify/polaris';
import { FilterIcon, ResetIcon, SearchIcon } from '@shopify/polaris-icons';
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
  embedded?: boolean;
  hideSelectAll?: boolean;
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

  const hasFilters = Boolean(filter.search || filter.collection || drawerFilterCount > 0);

  const body = (
    <BlockStack gap="200">
      <InlineStack align="space-between" blockAlign="center" gap="200" wrap>
        <InlineStack align="start" blockAlign="center" gap="200" wrap>
          <div style={{ width: 170 }}>
            <SearchableSelect
              id="filter-collection"
              label={t('Collection', '컬렉션')}
              labelHidden
              clearable
              value={filter.collection}
              options={[
                { value: '', label: t('All collections', '모두') },
                ...collections.map((c) => ({ value: c, label: c })),
              ]}
              onChange={(collection) => onChange({ ...filter, collection })}
            />
          </div>

          <div style={{ width: 290, maxWidth: '100%' }}>
            <TextField
              id="filter-search"
              label={t('Search and filter', '검색 및 필터')}
              labelHidden
              type="search"
              autoComplete="off"
              prefix={<Icon source={SearchIcon} tone="subdued" />}
              placeholder={t('Search products, SKU, or tag…', '검색 및 필터')}
              value={filter.search}
              clearButton
              onClearButtonClick={() => onChange({ ...filter, search: '' })}
              onChange={(search) => onChange({ ...filter, search })}
            />
          </div>

          <Button
            size="slim"
            icon={FilterIcon}
            disclosure={showMore ? 'up' : 'down'}
            onClick={() => setShowMore((prev) => !prev)}
            ariaControls="advanced-filters"
            ariaExpanded={showMore}
          >
            {drawerFilterCount > 0
              ? t(`Filters (${drawerFilterCount})`, `필터 (${drawerFilterCount})`)
              : t('Filters', '필터')}
          </Button>

          {hasFilters && (
            <Button
              size="slim"
              icon={ResetIcon}
              onClick={() => onChange(EMPTY_FILTER)}
              accessibilityLabel={t('Clear all filters', '모든 필터 초기화')}
            >
              {t('Clear', '초기화')}
            </Button>
          )}
        </InlineStack>

        <InlineStack align="start" blockAlign="center" gap="200" wrap>
          <Text as="span" variant="bodySm" tone="subdued">
            <span className="tabular">
              <strong>{filtered.length}</strong> / {variants.length}
              {selectedIds.size > 0
                ? ` · ${t(`${selectedIds.size} selected`, `${selectedIds.size}개 선택`)}`
                : ''}
            </span>
          </Text>

          {!hideSelectAll && (
            <Button
              size="slim"
              disabled={filtered.length === 0}
              onClick={onSelectAllFiltered}
            >
              {t(`Select all (${filtered.length})`, `전체 선택 (${filtered.length})`)}
            </Button>
          )}

          {selectedIds.size > 0 && (
            <Button size="slim" onClick={onClearSelection}>
              {t('Clear selection', '선택 해제')}
            </Button>
          )}
        </InlineStack>
      </InlineStack>

      <Collapsible open={showMore} id="advanced-filters">
        <BlockStack gap="300">
          <Divider />

          <InlineGrid columns={{ xs: 1, sm: 2, md: 4 }} gap="200">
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

            <TextField
              id="filter-min"
              label={t('Min price', '최소 가격')}
              type="number"
              min={0}
              autoComplete="off"
              placeholder="0"
              value={filter.minPrice}
              onChange={(minPrice) => onChange({ ...filter, minPrice })}
            />

            <TextField
              id="filter-max"
              label={t('Max price', '최대 가격')}
              type="number"
              min={0}
              autoComplete="off"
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

              <TextField
                id="filter-min-inv"
                label={t('Min inv', '최소 재고')}
                type="number"
                min={0}
                autoComplete="off"
                placeholder="0"
                value={filter.minInventory}
                onChange={(minInventory) => onChange({ ...filter, minInventory })}
              />

              <TextField
                id="filter-max-inv"
                label={t('Max inv', '최대 재고')}
                type="number"
                min={0}
                autoComplete="off"
                placeholder="999"
                value={filter.maxInventory}
                onChange={(maxInventory) => onChange({ ...filter, maxInventory })}
              />

              <TextField
                id="filter-min-margin"
                label={t('Min margin %', '최소 마진율 %')}
                type="number"
                autoComplete="off"
                placeholder="0"
                value={filter.minMarginPct}
                onChange={(minMarginPct) => onChange({ ...filter, minMarginPct })}
              />

              <TextField
                id="filter-max-margin"
                label={t('Max margin %', '최대 마진율 %')}
                type="number"
                autoComplete="off"
                placeholder="100"
                value={filter.maxMarginPct}
                onChange={(maxMarginPct) => onChange({ ...filter, maxMarginPct })}
              />
            </InlineGrid>

            <InlineStack gap="300" blockAlign="end" wrap>
              <div style={{ flex: '1 1 220px', minWidth: 0 }}>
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

              <BlockStack gap="100">
                <Text as="span" variant="bodySm">
                  {t('Tag match', '태그 일치 조건')}
                </Text>
                <ButtonGroup variant="segmented">
                  <Button
                    pressed={filter.tagMatchMode === 'any'}
                    onClick={() => onChange({ ...filter, tagMatchMode: 'any' })}
                  >
                    {t('ANY', '하나라도 일치')}
                  </Button>
                  <Button
                    pressed={filter.tagMatchMode === 'all'}
                    onClick={() => onChange({ ...filter, tagMatchMode: 'all' })}
                  >
                    {t('ALL', '모두 일치')}
                  </Button>
                </ButtonGroup>
              </BlockStack>

              {filter.tags.length > 0 && (
                <InlineStack gap="150" wrap>
                  {filter.tags.map((tagItem) => (
                    <Tag
                      key={tagItem}
                      onRemove={() =>
                        onChange({
                          ...filter,
                          tags: filter.tags.filter((item) => item !== tagItem),
                        })
                      }
                    >
                      {tagItem}
                    </Tag>
                  ))}
                </InlineStack>
              )}
            </InlineStack>
        </BlockStack>
      </Collapsible>
    </BlockStack>
  );

  if (embedded) {
    return <div className="admin-toolbar">{body}</div>;
  }

  return (
    <div className="admin-surface">
      <div className="admin-toolbar">{body}</div>
    </div>
  );
}
