import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';
import { useLocale } from '../lib/i18n';

export interface SelectOption {
  value: string;
  label: string;
  keywords?: string;
}

interface Props {
  id?: string;
  ariaLabel?: string;
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  emptyText?: string;
  disabled?: boolean;
  clearable?: boolean;
  clearValueOnSelect?: boolean;
}

export function SearchableSelect({
  id,
  ariaLabel,
  options,
  value,
  onChange,
  placeholder,
  emptyText,
  disabled = false,
  clearable = false,
  clearValueOnSelect = false,
}: Props) {
  const { t } = useLocale();
  const autoId = useId();
  const inputId = id ?? `combo-${autoId}`;
  const listboxId = `${inputId}-listbox`;
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value],
  );

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [isFiltering, setIsFiltering] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const filtered = useMemo(() => {
    const q = isFiltering ? query.trim().toLowerCase() : '';
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        opt.value.toLowerCase().includes(q) ||
        (opt.keywords ? opt.keywords.toLowerCase().includes(q) : false),
    );
  }, [options, query, isFiltering]);

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
        setIsFiltering(false);
        setQuery('');
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.children[activeIndex] as HTMLElement | undefined;
    el?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  function openMenu() {
    if (disabled) return;
    const currentIdx = Math.max(
      0,
      options.findIndex((o) => o.value === value),
    );
    setActiveIndex(currentIdx);
    setIsFiltering(false);
    setQuery(clearValueOnSelect ? '' : (selectedOption?.label ?? ''));
    setOpen(true);
  }

  function closeMenu() {
    setOpen(false);
    setIsFiltering(false);
    setQuery('');
  }

  function selectOption(opt: SelectOption) {
    onChange(opt.value);
    closeMenu();
  }

  const displayValue = open
    ? query
    : clearValueOnSelect
      ? ''
      : (selectedOption?.label ?? '');

  const showClear = clearable && !disabled && value !== '';

  return (
    <div className={`combobox ${open ? 'open' : ''}`} ref={rootRef}>
      <input
        ref={inputRef}
        id={inputId}
        type="text"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={listboxId}
        aria-autocomplete="list"
        aria-activedescendant={
          open && filtered[activeIndex] ? `${listboxId}-opt-${activeIndex}` : undefined
        }
        autoComplete="off"
        disabled={disabled}
        className={`input combobox-input ${showClear ? 'has-clear' : ''}`}
        placeholder={placeholder ?? selectedOption?.label ?? t('Search…', '검색…')}
        value={displayValue}
        onFocus={(e) => {
          openMenu();
          e.currentTarget.select();
        }}
        onClick={(e) => {
          if (!open) {
            openMenu();
            e.currentTarget.select();
          }
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setIsFiltering(true);
          setActiveIndex(0);
          if (!open) setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (!open) {
              openMenu();
            } else {
              setActiveIndex((prev) => (filtered.length === 0 ? 0 : (prev + 1) % filtered.length));
            }
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (!open) {
              openMenu();
            } else {
              setActiveIndex((prev) =>
                filtered.length === 0 ? 0 : (prev - 1 + filtered.length) % filtered.length,
              );
            }
          } else if (e.key === 'Enter') {
            if (open) {
              e.preventDefault();
              const target = filtered[activeIndex];
              if (target) selectOption(target);
            }
          } else if (e.key === 'Escape') {
            if (open) {
              e.preventDefault();
              closeMenu();
            }
          } else if (e.key === 'Tab') {
            closeMenu();
          }
        }}
      />

      <div className="combobox-actions">
        {showClear && (
          <button
            type="button"
            className="combobox-icon-btn"
            aria-label={t('Clear selection', '선택 초기화')}
            tabIndex={-1}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onChange('');
              closeMenu();
              inputRef.current?.focus();
            }}
          >
            <X size={14} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          className="combobox-icon-btn"
          aria-label={open ? t('Close options', '옵션 닫기') : t('Open options', '옵션 열기')}
          tabIndex={-1}
          disabled={disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (open) {
              closeMenu();
            } else {
              inputRef.current?.focus();
              openMenu();
            }
          }}
        >
          <ChevronDown size={14} className={`combobox-chevron ${open ? 'open' : ''}`} aria-hidden="true" />
        </button>
      </div>

      {open && (
        <ul id={listboxId} role="listbox" className="combobox-list" ref={listRef}>
          {filtered.length === 0 ? (
            <li className="combobox-empty" role="option" aria-disabled="true">
              {emptyText ?? t('No matching options', '일치하는 항목이 없습니다')}
            </li>
          ) : (
            filtered.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isActive = idx === activeIndex;
              return (
                <li
                  key={`${opt.value}-${idx}`}
                  id={`${listboxId}-opt-${idx}`}
                  role="option"
                  aria-selected={isSelected}
                  className={`combobox-option ${isSelected ? 'selected' : ''} ${isActive ? 'active' : ''}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    selectOption(opt);
                  }}
                >
                  <span className="combobox-option-label">{opt.label}</span>
                  {isSelected && <Check size={14} className="combobox-check" aria-hidden="true" />}
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}
