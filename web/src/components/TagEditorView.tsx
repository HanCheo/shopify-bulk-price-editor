import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocale } from '../lib/i18n';
import {
  computeTagChange,
  filterVariants,
  getFilterCollections,
  summarizeTagRule,
} from '../lib/priceEngine';
import type {
  FilterSpec,
  JobRuleConfig,
  LoadedEditorDraft,
  PlanLimits,
  PriceJob,
  ProductVariant,
  TagRule,
} from '../types';
import { ConfirmModal } from './ConfirmModal';
import { EMPTY_FILTER, FilterBar } from './FilterBar';
import { PolarisBanner, PolarisCheckbox, PolarisTextField, ProductThumb } from './PolarisPrimitives';
import { SearchableSelect } from './SearchableSelect';

interface Props {
  variants: ProductVariant[];
  jobs?: PriceJob[];
  limits: PlanLimits;
  monthlyVariantCount: number;
  mode: 'live' | 'sandbox';
  busy: boolean;
  loadedDraft?: LoadedEditorDraft | null;
  onApply: (
    title: string,
    targets: ProductVariant[],
    rule: TagRule,
    configFilter?: FilterSpec,
  ) => Promise<void>;
  onLoadJobConfig?: (source: {
    kind: PriceJob['kind'];
    title?: string;
    config?: JobRuleConfig;
  }) => void;
  onOpenPlans: () => void;
}

const PREVIEW_PAGE_SIZE = 100;

export function TagEditorView({
  variants,
  jobs = [],
  limits,
  monthlyVariantCount,
  mode,
  busy,
  loadedDraft,
  onApply,
  onLoadJobConfig,
  onOpenPlans,
}: Props) {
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
  const appliedDraftNonceRef = useRef<number | null>(null);

  useEffect(() => {
    if (!loadedDraft || loadedDraft.kind !== 'tags') return;
    if (appliedDraftNonceRef.current === loadedDraft.nonce) return;
    appliedDraftNonceRef.current = loadedDraft.nonce;
    const cfg = loadedDraft.config;
    if (cfg.filter) {
      const normalizedCollections = getFilterCollections(cfg.filter);
      setFilter({
        ...EMPTY_FILTER,
        ...cfg.filter,
        collection: '',
        collections: normalizedCollections,
        tags: cfg.filter.tags ?? [],
      });
    } else {
      setFilter(EMPTY_FILTER);
    }
    if (cfg.tagRule) {
      setRule({
        op: cfg.tagRule.op,
        tagsInput:
          cfg.tagRule.tagsInput ??
          (Array.isArray(cfg.tagRule.tags) ? cfg.tagRule.tags.join(', ') : ''),
        replaceFrom: cfg.tagRule.replaceFrom ?? '',
        replaceTo: cfg.tagRule.replaceTo ?? '',
      });
    }
    setSelectedIds(new Set());
    setVisibleCount(PREVIEW_PAGE_SIZE);
  }, [loadedDraft]);

  const recentTagJobs = useMemo(
    () => jobs.filter((j) => j.kind === 'tags' && Boolean(j.config)).slice(0, 6),
    [jobs],
  );

  const parsedTags = useMemo(
    () =>
      rule.tagsInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    [rule.tagsInput],
  );
  const hasCommaInReplace =
    rule.op === 'replace' && (rule.replaceFrom.includes(',') || rule.replaceTo.includes(','));
  const hasValidInput =
    rule.op === 'replace'
      ? rule.replaceFrom.trim().length > 0 && !hasCommaInReplace
      : parsedTags.length > 0;
  const ruleSummary = summarizeTagRule(rule, lang);

  const filtered = useMemo(() => filterVariants(variants, filter), [variants, filter]);
  const selectedInFilter = useMemo(
    () => (selectedIds.size > 0 ? filtered.filter((v) => selectedIds.has(v.id)) : []),
    [filtered, selectedIds],
  );
  const targets = selectedInFilter.length > 0 ? selectedInFilter : filtered;

  const exceedsJobCap = limits.maxVariantsPerJob > 0 && targets.length > limits.maxVariantsPerJob;
  const exceedsMonthlyCap =
    limits.monthlyVariantLimit !== null && monthlyVariantCount >= limits.monthlyVariantLimit;

  const { filteredProducts, variantIdsByProduct } = useMemo(() => {
    const products: ProductVariant[] = [];
    const seen = new Set<string>();
    const byProduct = new Map<string, string[]>();
    for (const v of filtered) {
      const list = byProduct.get(v.productId);
      if (list) list.push(v.id);
      else byProduct.set(v.productId, [v.id]);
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
    const nextIds = new Set(filterVariants(variants, next).map((v) => v.id));
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const pruned = new Set<string>();
      for (const id of prev) {
        if (nextIds.has(id)) pruned.add(id);
      }
      return pruned.size === prev.size ? prev : pruned;
    });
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

  const selectedVisibleProductCount = visibleProducts.filter((p) => {
    const ids = variantIdsByProduct.get(p.productId) ?? [];
    return ids.length > 0 && ids.every((id) => selectedIds.has(id));
  }).length;
  const allVisibleSelected =
    visibleProducts.length > 0 && selectedVisibleProductCount === visibleProducts.length;
  const someVisibleSelected = selectedVisibleProductCount > 0 && !allVisibleSelected;

  return (
    <div className="ink-split">
      <div className="ink-split-panel">
        <s-section accessibilityLabel={t('Tag rule configuration', '태그 규칙 설정')}>
          <div className="form-stack">
            <div className="table-toolbar-row">
              <s-heading>{t('Tag rule', '태그 규칙')}</s-heading>
              {recentTagJobs.length > 0 && onLoadJobConfig && (
                <>
                  <s-button
                    variant="secondary"
                    icon="clock-list"
                    commandFor="tag-recent-popover"
                    command="--toggle"
                  >
                    {t('Recent', '최근 규칙')}
                  </s-button>
                  <s-popover id="tag-recent-popover" inlineSize="280px">
                    <s-box padding="small">
                      <s-stack direction="block" gap="small-200">
                        <s-text type="strong">{t('Load previous tag edit', '이전 태그 작업 불러오기')}</s-text>
                        {recentTagJobs.map((job) => (
                          <s-button
                            key={job.id}
                            variant="tertiary"
                            inlineSize="fill"
                            commandFor="tag-recent-popover"
                            command="--hide"
                            onClick={() =>
                              onLoadJobConfig({
                                kind: job.kind,
                                title: job.title,
                                config: job.config,
                              })
                            }
                          >
                            {job.title}
                          </s-button>
                        ))}
                      </s-stack>
                    </s-box>
                  </s-popover>
                </>
              )}
            </div>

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
                <PolarisTextField
                  id="tag-from"
                  label={t('Existing tag to replace', '바꿀 기존 태그')}
                  value={rule.replaceFrom}
                  onChange={(replaceFrom) => setRule({ ...rule, replaceFrom })}
                />
                <PolarisTextField
                  id="tag-to"
                  label={t('Replacement tag (blank removes)', '새 태그 (비워두면 삭제)')}
                  value={rule.replaceTo}
                  onChange={(replaceTo) => setRule({ ...rule, replaceTo })}
                />
                {hasCommaInReplace && (
                  <s-text tone="critical">
                    {t(
                      'Individual tags cannot contain commas.',
                      '개별 태그에는 쉼표(,)를 포함할 수 없습니다.',
                    )}
                  </s-text>
                )}
              </>
            ) : (
              <PolarisTextField
                id="tag-list"
                label={t('Comma-separated tags', '쉼표로 구분된 태그')}
                placeholder="winter-sale, promo"
                value={rule.tagsInput}
                onChange={(tagsInput) => setRule({ ...rule, tagsInput })}
              />
            )}

            {(exceedsJobCap || exceedsMonthlyCap) && (
              <PolarisBanner
                tone="warning"
                action={{ content: t('View Plans', '플랜 보기'), onAction: onOpenPlans }}
              >
                <s-paragraph>
                  {exceedsJobCap
                    ? t(
                        `Your ${limits.name} plan allows up to ${limits.maxVariantsPerJob.toLocaleString()} variants per job (${targets.length.toLocaleString()} selected).`,
                        `현재 ${limits.name} 플랜은 작업당 최대 ${limits.maxVariantsPerJob.toLocaleString()}개 옵션까지 적용할 수 있습니다 (현재 ${targets.length.toLocaleString()}개 선택됨).`,
                      )
                    : t(
                        `Monthly edit limit reached (${monthlyVariantCount}/${limits.monthlyVariantLimit}). Upgrade for unlimited monthly edits.`,
                        `월간 수정 한도에 도달했습니다 (${monthlyVariantCount}/${limits.monthlyVariantLimit}). 업그레이드하여 무제한으로 수정하세요.`,
                      )}
                </s-paragraph>
              </PolarisBanner>
            )}

            <s-button
              variant="primary"
              inlineSize="fill"
              icon="check"
              loading={busy || undefined}
              disabled={
                (busy ||
                  targets.length === 0 ||
                  !hasValidInput ||
                  exceedsJobCap ||
                  exceedsMonthlyCap) ||
                undefined
              }
              onClick={() => setConfirmOpen(true)}
            >
              {t(`Apply to ${targetProductCount} products`, `${targetProductCount}개 상품에 적용`)}
            </s-button>
          </div>
        </s-section>
      </div>

      <div className="ink-split-main">
        <s-section
          padding="none"
          accessibilityLabel={t('Bulk tag preview table', '대량 태그 미리보기 테이블')}
        >
          <s-table variant="auto">
            <div slot="filters">
              <FilterBar
                embedded
                hideSelectAll
                variants={variants}
                filtered={filtered}
                selectedIds={selectedIds}
                filter={filter}
                onChange={handleFilterChange}
                onSelectAllFiltered={() => setSelectedIds(new Set(filtered.map((v) => v.id)))}
                onClearSelection={() => setSelectedIds(new Set())}
              />
              <div className="table-meta-bar">
                <s-text color="subdued" fontVariantNumeric="tabular-nums">
                  {ruleSummary} ·{' '}
                  {t(
                    `${targetProductCount} target products (${targets.length} variants)`,
                    `대상 상품 ${targetProductCount}개 (옵션 ${targets.length}개)`,
                  )}
                </s-text>
              </div>
            </div>

            {filteredProducts.length === 0 ? (
              <s-table-body>
                <s-table-row>
                  <s-table-cell>
                    <s-box padding="large">
                      <s-stack direction="block" gap="small-200" alignItems="center">
                        <s-heading>
                          {t('No products match the active filter', '조건에 맞는 상품이 없습니다')}
                        </s-heading>
                        <s-paragraph color="subdued">
                          {t(
                            'Adjust your filter above to preview tag updates.',
                            '위 필터를 조정해 태그 변경 미리보기를 확인하세요.',
                          )}
                        </s-paragraph>
                      </s-stack>
                    </s-box>
                  </s-table-cell>
                </s-table-row>
              </s-table-body>
            ) : (
              <>
                <s-table-header-row>
                  <s-table-header>
                    <PolarisCheckbox
                      label={t('Select all visible products', '표시된 상품 전체 선택')}
                      labelHidden
                      checked={allVisibleSelected}
                      indeterminate={someVisibleSelected}
                      onChange={(checked) =>
                        setSelectedIds(checked ? new Set(filtered.map((v) => v.id)) : new Set())
                      }
                    />
                  </s-table-header>
                  <s-table-header listSlot="primary">{t('Product', '상품')}</s-table-header>
                  <s-table-header>{t('Vendor / Collections', '공급업체 / 컬렉션')}</s-table-header>
                  <s-table-header>{t('Current Tags', '현재 태그')}</s-table-header>
                  <s-table-header>{t('New Tags', '변경 후 태그')}</s-table-header>
                </s-table-header-row>

                <s-table-body>
                  {visibleProducts.map((p) => {
                    const diff = computeTagChange(p, rule);
                    const prevLower = new Set(diff.prevTags.map((tag) => tag.toLowerCase()));
                    const nextLower = new Set(diff.newTags.map((tag) => tag.toLowerCase()));
                    const prodVariantIds = variantIdsByProduct.get(p.productId) ?? [];
                    const isChecked =
                      prodVariantIds.length > 0 &&
                      prodVariantIds.every((id) => selectedIds.has(id));

                    return (
                      <s-table-row key={p.productId}>
                        <s-table-cell>
                          <PolarisCheckbox
                            label={t(`Select ${p.productTitle}`, `${p.productTitle} 선택`)}
                            labelHidden
                            checked={isChecked}
                            onChange={(checked) => setProductSelected(p.productId, checked)}
                          />
                        </s-table-cell>

                        <s-table-cell>
                          <div className="product-cell">
                            <ProductThumb src={p.imageUrl} alt={p.productTitle} />
                            <div className="product-cell-text">
                              <s-text type="strong">{p.productTitle}</s-text>
                              <s-text color="subdued">{p.productType}</s-text>
                            </div>
                          </div>
                        </s-table-cell>

                        <s-table-cell>
                          <s-stack direction="block" gap="small-300">
                            <s-text>{p.vendor}</s-text>
                            <s-text color="subdued">{p.collections.join(', ')}</s-text>
                          </s-stack>
                        </s-table-cell>

                        <s-table-cell>
                          <s-stack direction="inline" gap="small-300">
                            {diff.prevTags.length > 0 ? (
                              diff.prevTags.map((tag) => (
                                <s-badge key={tag} tone={!nextLower.has(tag.toLowerCase()) ? 'critical' : 'neutral'}>
                                  {tag}
                                </s-badge>
                              ))
                            ) : (
                              <s-text color="subdued">—</s-text>
                            )}
                          </s-stack>
                        </s-table-cell>

                        <s-table-cell>
                          <s-stack direction="inline" gap="small-300">
                            {diff.newTags.length > 0 ? (
                              diff.newTags.map((tag) => (
                                <s-badge key={tag} tone={!prevLower.has(tag.toLowerCase()) ? 'success' : 'neutral'}>
                                  {tag}
                                </s-badge>
                              ))
                            ) : (
                              <s-text color="subdued">—</s-text>
                            )}
                          </s-stack>
                        </s-table-cell>
                      </s-table-row>
                    );
                  })}
                </s-table-body>
              </>
            )}
          </s-table>

          {remainingCount > 0 && (
            <div className="table-footer-bar">
              <s-text color="subdued" fontVariantNumeric="tabular-nums">
                {t(
                  `Showing ${visibleProducts.length} of ${filteredProducts.length} products`,
                  `${filteredProducts.length}개 중 ${visibleProducts.length}개 표시`,
                )}
              </s-text>
              <s-button
                variant="secondary"
                onClick={() => setVisibleCount((c) => c + PREVIEW_PAGE_SIZE)}
              >
                {t(
                  `Show more (+${Math.min(PREVIEW_PAGE_SIZE, remainingCount)})`,
                  `더 보기 (+${Math.min(PREVIEW_PAGE_SIZE, remainingCount)})`,
                )}
              </s-button>
            </div>
          )}
        </s-section>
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
          await onApply(ruleSummary, targets, rule, filter);
        }}
      />
    </div>
  );
}
