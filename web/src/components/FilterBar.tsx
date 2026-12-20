import { RotateCcw, Search } from 'lucide-react';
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
  tag: '',
  minPrice: '',
  maxPrice: '',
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
  const collections = Array.from(new Set(variants.flatMap((v) => v.collections))).sort();
  const vendors = Array.from(new Set(variants.map((v) => v.vendor))).sort();
  const tags = Array.from(new Set(variants.flatMap((v) => v.tags))).sort();

  const hasFilters =
    filter.search ||
    filter.collection ||
    filter.vendor ||
    filter.tag ||
    filter.minPrice ||
    filter.maxPrice;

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
