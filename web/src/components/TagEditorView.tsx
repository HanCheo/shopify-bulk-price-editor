import { useState } from 'react';
import { Check } from 'lucide-react';
import { computeTagChange, filterVariants, summarizeTagRule } from '../lib/priceEngine';
import type { FilterSpec, ProductVariant, TagRule } from '../types';
import { EMPTY_FILTER, FilterBar } from './FilterBar';

interface Props {
  variants: ProductVariant[];
  busy: boolean;
  onApply: (title: string, targets: ProductVariant[], rule: TagRule) => Promise<void>;
}

export function TagEditorView({ variants, busy, onApply }: Props) {
  const [filter, setFilter] = useState<FilterSpec>(EMPTY_FILTER);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [rule, setRule] = useState<TagRule>({
    op: 'add',
    tagsInput: 'flash-ready, seasonal-promo',
    replaceFrom: 'clearance',
    replaceTo: 'archive-sale',
  });

  const filtered = filterVariants(variants, filter);
  const targets = selectedIds.size > 0 ? filtered.filter((v) => selectedIds.has(v.id)) : filtered;

  // Deduplicate by productId since Shopify tags live on the Product resource
  const uniqueProducts: ProductVariant[] = [];
  const seenProd = new Set<string>();
  for (const v of targets) {
    if (!seenProd.has(v.productId)) {
      seenProd.add(v.productId);
      uniqueProducts.push(v);
    }
  }

  return (
    <div>
      <FilterBar
        variants={variants}
        filtered={filtered}
        selectedIds={selectedIds}
        filter={filter}
        onChange={setFilter}
        onSelectAllFiltered={() => setSelectedIds(new Set(filtered.map((v) => v.id)))}
        onClearSelection={() => setSelectedIds(new Set())}
      />

      <div className="workspace-grid">
        <aside className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Bulk Tag Editor</h2>
              <p className="panel-subtitle">Replaces standalone Rubix Bulk Tag Editor</p>
            </div>
          </div>

          <div className="panel-body rule-stack">
            <div className="field">
              <label className="field-label" htmlFor="tag-op">
                Tag operation
              </label>
              <select
                id="tag-op"
                className="select"
                value={rule.op}
                onChange={(e) => setRule({ ...rule, op: e.target.value as TagRule['op'] })}
              >
                <option value="add">Add tags</option>
                <option value="remove">Remove tags</option>
                <option value="replace">Replace tag (old → new)</option>
              </select>
            </div>

            {rule.op === 'replace' ? (
              <>
                <div className="field">
                  <label className="field-label" htmlFor="tag-from">
                    Existing tag to replace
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
                    Replacement tag (blank removes)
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
                  Comma-separated tags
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
              Apply to {uniqueProducts.length} products
            </button>
          </div>
        </aside>

        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Tag Before → After Preview</h2>
              <p className="panel-subtitle tabular">
                {uniqueProducts.length} unique products ({targets.length} variants)
              </p>
            </div>
          </div>

          {uniqueProducts.length === 0 ? (
            <div className="empty-state">
              <h3>No products match the active filter</h3>
              <p>Adjust your filter above to preview tag updates.</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Vendor / Collections</th>
                    <th>Current Tags</th>
                    <th>New Tags</th>
                  </tr>
                </thead>
                <tbody>
                  {uniqueProducts.map((p) => {
                    const diff = computeTagChange(p, rule);
                    const prevSet = new Set(diff.prevTags);
                    const nextSet = new Set(diff.newTags);

                    return (
                      <tr key={p.productId}>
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
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
