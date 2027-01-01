import { useMemo, useState } from 'react';
import {
  Badge,
  BlockStack,
  Box,
  Button,
  Divider,
  FormLayout,
  IndexTable,
  InlineStack,
  Text,
  TextField,
} from '@shopify/polaris';
import { CheckIcon } from '@shopify/polaris-icons';
import { useLocale } from '../lib/i18n';
import { computeTagChange, filterVariants, summarizeTagRule } from '../lib/priceEngine';
import type { FilterSpec, ProductVariant, TagRule } from '../types';
import { ConfirmModal } from './ConfirmModal';
import { EMPTY_FILTER, FilterBar } from './FilterBar';
import { SearchableSelect } from './SearchableSelect';

interface Props {
  variants: ProductVariant[];
  mode: 'live' | 'sandbox';
  busy: boolean;
  onApply: (title: string, targets: ProductVariant[], rule: TagRule) => Promise<void>;
}

const PREVIEW_PAGE_SIZE = 100;

export function TagEditorView({ variants, mode, busy, onApply }: Props) {
  const { lang, t } = useLocale();
  const [filter, setFilter] = useState<FilterSpec>(EMPTY_FILTER);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [visibleCount, setVisibleCount] = useState(PREVIEW_PAGE_SIZE);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [rule, setRule] = useState<TagRule>(() =>
    mode === 'sandbox'
      ? {
          op: 'add',
          tagsInput: 'flash-ready, seasonal-promo',
          replaceFrom: 'clearance',
          replaceTo: 'archive-sale',
        }
      : {
          op: 'add',
          tagsInput: '',
          replaceFrom: '',
          replaceTo: '',
        },
  );

  const hasValidInput =
    rule.op === 'replace' ? rule.replaceFrom.trim().length > 0 : rule.tagsInput.trim().length > 0;
  const ruleSummary = summarizeTagRule(rule, lang);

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

  function setProductSelected(productId: string, isSelecting: boolean) {
    const ids = variantIdsByProduct.get(productId) ?? [];
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (isSelecting) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  function handleTableSelectionChange(
    selectionType: string,
    isSelecting: boolean,
    selection?: string | [number, number],
  ) {
    if (selectionType === 'all' || selectionType === 'page') {
      setSelectedIds(isSelecting ? new Set(filtered.map((v) => v.id)) : new Set());
      return;
    }
    if (selectionType === 'single' && typeof selection === 'string') {
      setProductSelected(selection, isSelecting);
      return;
    }
    if ((selectionType === 'multi' || selectionType === 'range') && Array.isArray(selection)) {
      const [start, end] = selection;
      const lo = Math.min(start, end);
      const hi = Math.max(start, end);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (let i = lo; i <= hi; i++) {
          const prod = visibleProducts[i];
          if (!prod) continue;
          const ids = variantIdsByProduct.get(prod.productId) ?? [];
          for (const id of ids) {
            if (isSelecting) next.add(id);
            else next.delete(id);
          }
        }
        return next;
      });
    }
  }

  const selectedVisibleProductCount = visibleProducts.filter((p) => {
    const ids = variantIdsByProduct.get(p.productId) ?? [];
    return ids.length > 0 && ids.every((id) => selectedIds.has(id));
  }).length;
  const allVisibleSelected =
    visibleProducts.length > 0 && selectedVisibleProductCount === visibleProducts.length;

  return (
    <BlockStack gap="300">
      <FilterBar
        variants={variants}
        filtered={filtered}
        selectedIds={selectedIds}
        filter={filter}
        hideSelectAll
        onChange={handleFilterChange}
        onSelectAllFiltered={() => setSelectedIds(new Set(filtered.map((v) => v.id)))}
        onClearSelection={() => setSelectedIds(new Set())}
      />

      <div className="ink-split">
        <div className="ink-split-panel">
          <BlockStack gap="300">
            <BlockStack gap="050">
              <Text as="h2" variant="headingMd">
                {t('Bulk Tag Editor', '대량 태그 편집')}
              </Text>
                <Text as="p" variant="bodySm" tone="subdued">
                  {t(
                    'Add, remove, or replace product tags in bulk with 1-click rollback',
                    '상품 태그를 일괄 추가·삭제·치환하고 1-클릭으로 복원합니다',
                  )}
                </Text>
              </BlockStack>

              <FormLayout>
                <SearchableSelect
                  id="tag-op"
                  label={t('Tag operation', '태그 작업')}
                  value={rule.op}
                  options={[
                    { value: 'add', label: t('Add tags', '태그 추가') },
                    { value: 'remove', label: t('Remove tags', '태그 삭제') },
                    { value: 'replace', label: t('Replace tag (old → new)', '태그 치환 (기존 → 신규)') },
                  ]}
                  onChange={(op) => setRule({ ...rule, op: op as TagRule['op'] })}
                />

                {rule.op === 'replace' ? (
                  <>
                    <TextField
                      id="tag-from"
                      label={t('Existing tag to replace', '바꿀 기존 태그')}
                      autoComplete="off"
                      monospaced
                      value={rule.replaceFrom}
                      onChange={(replaceFrom) => setRule({ ...rule, replaceFrom })}
                    />
                    <TextField
                      id="tag-to"
                      label={t('Replacement tag (blank removes)', '새 태그 (비워두면 삭제)')}
                      autoComplete="off"
                      monospaced
                      value={rule.replaceTo}
                      onChange={(replaceTo) => setRule({ ...rule, replaceTo })}
                    />
                  </>
                ) : (
                  <TextField
                    id="tag-list"
                    label={t('Comma-separated tags', '쉼표로 구분된 태그')}
                    autoComplete="off"
                    monospaced
                    placeholder="winter-sale, promo"
                    value={rule.tagsInput}
                    onChange={(tagsInput) => setRule({ ...rule, tagsInput })}
                  />
                )}

                <Button
                  variant="primary"
                  fullWidth
                  icon={CheckIcon}
                  loading={busy}
                  disabled={busy || targets.length === 0 || !hasValidInput}
                  onClick={() => setConfirmOpen(true)}
                >
                  {t(
                    `Apply to ${targetProductCount} products`,
                    `${targetProductCount}개 상품에 적용`,
                  )}
                </Button>
              </FormLayout>
            </BlockStack>
        </div>

        <div className="ink-split-main">
          <div className="admin-table-bar">
            <BlockStack gap="050">
              <Text as="h2" variant="headingSm">
                {t('Tag Before → After Preview', '태그 변경 전 → 후 미리보기')}
              </Text>
              <Text as="p" variant="bodySm" tone="subdued">
                <span className="tabular">
                  {t(
                    `${targetProductCount} target products (${targets.length} variants)`,
                    `대상 상품 ${targetProductCount}개 (옵션 ${targets.length}개)`,
                  )}
                </span>
              </Text>
            </BlockStack>
          </div>

            {filteredProducts.length === 0 ? (
              <Box padding="600">
                <BlockStack gap="200" inlineAlign="center">
                  <Text as="h3" variant="headingSm">
                    {t('No products match the active filter', '조건에 맞는 상품이 없습니다')}
                  </Text>
                  <Text as="p" variant="bodySm" tone="subdued">
                    {t(
                      'Adjust your filter above to preview tag updates.',
                      '위 필터를 조정해 태그 변경 미리보기를 확인하세요.',
                    )}
                  </Text>
                </BlockStack>
              </Box>
            ) : (
              <>
                <IndexTable
                  resourceName={{
                    singular: t('product', '상품'),
                    plural: t('products', '상품'),
                  }}
                  itemCount={visibleProducts.length}
                  selectedItemsCount={allVisibleSelected ? 'All' : selectedVisibleProductCount}
                  onSelectionChange={handleTableSelectionChange}
                  headings={[
                    { title: t('Product', '상품') },
                    { title: t('Vendor / Collections', '공급업체 / 컬렉션') },
                    { title: t('Current Tags', '현재 태그') },
                    { title: t('New Tags', '변경 후 태그') },
                  ]}
                >
                  {visibleProducts.map((p, index) => {
                    const diff = computeTagChange(p, rule);
                    const prevSet = new Set(diff.prevTags);
                    const nextSet = new Set(diff.newTags);
                    const prodVariantIds = variantIdsByProduct.get(p.productId) ?? [];
                    const isChecked =
                      prodVariantIds.length > 0 &&
                      prodVariantIds.every((id) => selectedIds.has(id));

                    return (
                      <IndexTable.Row
                        id={p.productId}
                        key={p.productId}
                        position={index}
                        selected={isChecked}
                      >
                        <IndexTable.Cell>
                          <BlockStack gap="050">
                            <Text as="span" variant="bodyMd" fontWeight="semibold">
                              {p.productTitle}
                            </Text>
                            <Text as="span" variant="bodySm" tone="subdued">
                              {p.productType}
                            </Text>
                          </BlockStack>
                        </IndexTable.Cell>

                        <IndexTable.Cell>
                          <BlockStack gap="050">
                            <Text as="span" variant="bodySm">
                              {p.vendor}
                            </Text>
                            <Text as="span" variant="bodySm" tone="subdued">
                              {p.collections.join(', ')}
                            </Text>
                          </BlockStack>
                        </IndexTable.Cell>

                        <IndexTable.Cell>
                          <InlineStack gap="100" wrap>
                            {diff.prevTags.length > 0 ? (
                              diff.prevTags.map((tag) => (
                                <Badge
                                  key={tag}
                                  tone={!nextSet.has(tag) ? 'critical' : undefined}
                                >
                                  {tag}
                                </Badge>
                              ))
                            ) : (
                              <Text as="span" variant="bodySm" tone="subdued">
                                —
                              </Text>
                            )}
                          </InlineStack>
                        </IndexTable.Cell>

                        <IndexTable.Cell>
                          <InlineStack gap="100" wrap>
                            {diff.newTags.length > 0 ? (
                              diff.newTags.map((tag) => (
                                <Badge
                                  key={tag}
                                  tone={!prevSet.has(tag) ? 'success' : undefined}
                                >
                                  {tag}
                                </Badge>
                              ))
                            ) : (
                              <Text as="span" variant="bodySm" tone="subdued">
                                —
                              </Text>
                            )}
                          </InlineStack>
                        </IndexTable.Cell>
                      </IndexTable.Row>
                    );
                  })}
                </IndexTable>

                {remainingCount > 0 && (
                  <>
                    <Divider />
                    <Box padding="300">
                      <InlineStack align="space-between" blockAlign="center">
                        <Text as="span" variant="bodySm" tone="subdued">
                          <span className="tabular">
                            {t(
                              `Showing ${visibleProducts.length} of ${filteredProducts.length} products`,
                              `${filteredProducts.length}개 중 ${visibleProducts.length}개 표시`,
                            )}
                          </span>
                        </Text>
                        <Button
                          size="slim"
                          onClick={() => setVisibleCount((c) => c + PREVIEW_PAGE_SIZE)}
                        >
                          {t(
                            `Show more (+${Math.min(PREVIEW_PAGE_SIZE, remainingCount)})`,
                            `더 보기 (+${Math.min(PREVIEW_PAGE_SIZE, remainingCount)})`,
                          )}
                        </Button>
                      </InlineStack>
                    </Box>
                  </>
                )}
              </>
            )}
        </div>
      </div>

      <ConfirmModal
        open={confirmOpen}
        title={t('Confirm Bulk Tag Update', '대량 태그 변경 확인')}
        confirmLabel={t(`Apply to ${targetProductCount} products`, `${targetProductCount}개 상품에 적용`)}
        loading={busy}
        summaryLines={[
          `${t('Target products', '대상 상품')}: ${targetProductCount} (${t(`${targets.length} variants`, `옵션 ${targets.length}개`)})`,
          `${t('Tag rule', '태그 규칙')}: ${ruleSummary}`,
          t(
            'A pre-change snapshot will be recorded automatically for 1-Click Rollback.',
            '변경 전 태그 스냅샷이 1-클릭 복원용으로 자동 저장됩니다.',
          ),
        ]}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={async () => {
          setConfirmOpen(false);
          await onApply(ruleSummary, targets, rule);
        }}
      />
    </BlockStack>
  );
}
