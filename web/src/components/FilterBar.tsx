import { useState } from 'react';
import { ChevronDown, ChevronUp, RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react';
import type { FilterSpec, ProductVariant } from '../types';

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
  const [showMore, setShowMore] = useState(false);

  const collections = Array.from(new Set(variants.flatMap((v) => v.collections))).sort();
  const vendors = Array.from(new Set(variants.map((v) => v.vendor))).sort();
  const productTypes = Array.from(
    new Set(variants.map((v) => v.productType).filter(Boolean)),
  ).sort();
  const tags = Array.from(new Set(variants.flatMap((v) => v.tags))).sort();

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
            Search product, SKU, or tag
          </label>
          <div className="input-icon-wrap">
            <Search size={14} className="input-icon" aria-hidden="true" />
            <input
              id="filter-search"
              className="input with-icon"
              type="search"
              placeholder="Merino, PP-101, winter-25..."
              value={filter.search}
              onChange={(e) => onChange({ ...filter, search: e.target.value })}
            />
          </div>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="filter-collection">
            Collection
          </label>
          <select
            id="filter-collection"
            className="select"
            value={filter.collection}
            onChange={(e) => onChange({ ...filter, collection: e.target.value })}
          >
            <option value="">All collections</option>
            {collections.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="filter-vendor">
            Vendor
          </label>
          <select
            id="filter-vendor"
            className="select"
            value={filter.vendor}
            onChange={(e) => onChange({ ...filter, vendor: e.target.value })}
          >
            <option value="">All vendors</option>
            {vendors.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="filter-tag">
            Tag
          </label>
          <select
            id="filter-tag"
            className="select"
            value={filter.tag}
            onChange={(e) => onChange({ ...filter, tag: e.target.value })}
          >
            <option value="">All tags</option>
            {tags.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="filter-min">
            Min $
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
            Max $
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
          title="Clear all filters"
        >
          <RotateCcw size={13} aria-hidden="true" />
          Clear
        </button>
      </div>

      {showMore && (
        <div className="filter-advanced">
          <div className="filter-advanced-grid">
            <div className="field">
              <label className="field-label" htmlFor="filter-type">
                Product type
              </label>
              <select
                id="filter-type"
                className="select"
                value={filter.productType}
                onChange={(e) => onChange({ ...filter, productType: e.target.value })}
              >
                <option value="">All types</option>
                {productTypes.map((pt) => (
                  <option key={pt} value={pt}>
                    {pt}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="filter-status">
                Status
              </label>
              <select
                id="filter-status"
                className="select"
                value={filter.status}
                onChange={(e) =>
                  onChange({ ...filter, status: e.target.value as FilterSpec['status'] })
                }
              >
                <option value="">All statuses</option>
                <option value="ACTIVE">Active</option>
                <option value="DRAFT">Draft</option>
                <option value="ARCHIVED">Archived</option>
              </select>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="filter-compare-at">
                Compare-at
              </label>
              <select
                id="filter-compare-at"
                className="select"
                value={filter.hasCompareAt}
                onChange={(e) =>
                  onChange({
                    ...filter,
                    hasCompareAt: e.target.value as FilterSpec['hasCompareAt'],
                  })
                }
              >
                <option value="">Any</option>
                <option value="yes">Has compare-at</option>
                <option value="no">No compare-at</option>
              </select>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="filter-exclude-tag">
                Exclude tag (NOT)
              </label>
              <select
                id="filter-exclude-tag"
                className="select"
                value={filter.excludeTag}
                onChange={(e) => onChange({ ...filter, excludeTag: e.target.value })}
              >
                <option value="">None</option>
                {tags.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="filter-min-inv">
                Min inv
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
                Max inv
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
                Min margin %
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
                Max margin %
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
                Multi-tag filter
              </label>
              <select
                id="filter-multi-tag"
                className="select"
                value=""
                onChange={(e) => {
                  const tag = e.target.value;
                  if (tag && !filter.tags.includes(tag)) {
                    onChange({ ...filter, tags: [...filter.tags, tag] });
                  }
                }}
              >
                <option value="">Add tag...</option>
                {tags
                  .filter((t) => !filter.tags.includes(t))
                  .map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
              </select>
            </div>

            <div className="field">
              <span className="field-label">Tag match</span>
              <div className="interval-toggle" role="group" aria-label="Tag match mode">
                <button
                  type="button"
                  className={`interval-btn ${filter.tagMatchMode === 'any' ? 'active' : ''}`}
                  aria-pressed={filter.tagMatchMode === 'any'}
                  onClick={() => onChange({ ...filter, tagMatchMode: 'any' })}
                >
                  ANY
                </button>
                <button
                  type="button"
                  className={`interval-btn ${filter.tagMatchMode === 'all' ? 'active' : ''}`}
                  aria-pressed={filter.tagMatchMode === 'all'}
                  onClick={() => onChange({ ...filter, tagMatchMode: 'all' })}
                >
                  ALL
                </button>
              </div>
            </div>

            {filter.tags.length > 0 && (
              <div className="tag-list" style={{ alignSelf: 'end', paddingBottom: 4 }}>
                {filter.tags.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className="tag-chip tag-chip-removable"
                    aria-label={`Remove tag ${t}`}
                    onClick={() =>
                      onChange({ ...filter, tags: filter.tags.filter((item) => item !== t) })
                    }
                  >
                    {t}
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
            Showing <strong>{filtered.length}</strong> of <strong>{variants.length}</strong> variants
          </span>
          <span>
            Selected: <strong>{selectedIds.size}</strong>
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
            More filters{advancedCount > 0 ? ` (${advancedCount})` : ''}
            {showMore ? <ChevronUp size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
          </button>
          <button type="button" className="btn btn-sm" onClick={onSelectAllFiltered}>
            Select all matched ({filtered.length})
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={selectedIds.size === 0}
            onClick={onClearSelection}
          >
            Clear selection
          </button>
        </div>
      </div>
    </div>
  );
}
