import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { cn } from '../../utils/cn';

export interface SearchSelectOption {
  value: string;
  label: string;
  /** A quieter second line, such as a code or an email. */
  hint?: string;
  /** Options with the same group are listed under one heading, in the order given. */
  group?: string;
}

interface SearchSelectProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  options: SearchSelectOption[];
  /** Shown when nothing is picked; picking it again clears the value. */
  placeholder?: string;
  /** Offer the placeholder as a first option so the value can be cleared. */
  clearable?: boolean;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  className?: string;
}

/** Lists with more options than this get a search box. */
const SEARCH_FROM = 6;
/** Rows drawn at once; the rest are reached by searching. */
const MAX_ROWS = 100;

export const matches = (option: SearchSelectOption, term: string) => {
  const t = term.trim().toLowerCase();
  return !t || option.label.toLowerCase().includes(t) || Boolean(option.hint?.toLowerCase().includes(t));
};

/**
 * A select with a search box: a button that shows the choice, and a short
 * scrolling list under it. Keyboard: Enter/Space/↓ opens, type to filter,
 * ↑ ↓ Home End move, Enter picks, Escape closes and returns focus.
 */
export const SearchSelect: React.FC<SearchSelectProps> = ({
  id, value, onChange, options, placeholder = 'Select…', clearable = true, searchPlaceholder = 'Search…',
  emptyText = 'Nothing matches', disabled, invalid, describedBy, className,
}) => {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  const [active, setActive] = useState(0);
  const wrapper = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const selected = options.find((o) => o.value === value);
  const showSearch = options.length > SEARCH_FROM;
  const filtered = useMemo(() => options.filter((o) => matches(o, term)), [options, term]);
  const rows = useMemo(
    () => [...(clearable && !term.trim() ? [{ value: '', label: placeholder } as SearchSelectOption] : []), ...filtered.slice(0, MAX_ROWS)],
    [clearable, term, placeholder, filtered],
  );
  const hidden = filtered.length - Math.min(filtered.length, MAX_ROWS);

  const close = (refocus: boolean) => {
    setOpen(false);
    setTerm('');
    if (refocus) button.current?.focus();
  };

  const openList = () => {
    if (disabled) return;
    const index = rows.findIndex((r) => r.value === value);
    setActive(index >= 0 ? index : 0);
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    (showSearch ? search.current : list.current)?.focus();
    const outside = (event: MouseEvent) => { if (!wrapper.current?.contains(event.target as Node)) close(false); };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open, showSearch]);

  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active, open]);

  const choose = (row: SearchSelectOption | undefined) => {
    if (!row) return;
    onChange(row.value);
    close(true);
  };

  const onListKey = (event: React.KeyboardEvent) => {
    const last = rows.length - 1;
    const move: Record<string, () => number> = {
      ArrowDown: () => Math.min(active + 1, last),
      ArrowUp: () => Math.max(active - 1, 0),
      Home: () => 0,
      End: () => last,
    };
    // In the search box, Home and End move the text cursor instead.
    const isTextKey = event.currentTarget === search.current && !event.key.startsWith('Arrow');
    if (move[event.key] && !isTextKey) {
      event.preventDefault();
      setActive(move[event.key]());
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(rows[active]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    } else if (event.key === 'Tab') {
      close(false);
    }
  };

  let lastGroup: string | undefined;
  return (
    <div ref={wrapper} className="relative">
      <button
        ref={button}
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onClick={() => (open ? close(false) : openList())}
        onKeyDown={(e) => { if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); openList(); } }}
        className={cn('flex items-center gap-2 text-left', className)}
      >
        <span className={cn('min-w-0 flex-1 truncate', !selected && 'text-slate-400')}>{selected?.label ?? placeholder}</span>
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-slate-400 transition-transform motion-reduce:transition-none', open && 'rotate-180')} aria-hidden="true" />
      </button>

      {open && (
        <div className="absolute left-0 right-0 z-40 mt-1 min-w-[14rem] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg dark:border-[#2B293E] dark:bg-[#1E1D2D]">
          {showSearch && (
            <div className="relative border-b border-slate-100 p-2 dark:border-[#2B293E]">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input
                ref={search}
                type="text"
                role="combobox"
                aria-label={searchPlaceholder}
                aria-controls={listId}
                aria-expanded="true"
                aria-autocomplete="list"
                aria-activedescendant={rows[active] ? `${listId}-${active}` : undefined}
                value={term}
                onChange={(e) => { setTerm(e.target.value); setActive(0); }}
                onKeyDown={onListKey}
                placeholder={searchPlaceholder}
                autoComplete="off"
                className="h-8 w-full rounded-md border border-slate-200 bg-slate-50 pl-7 pr-7 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/30 dark:border-[#2B293E] dark:bg-[#12111A] dark:text-slate-100"
              />
              {term && (
                <button type="button" onClick={() => { setTerm(''); search.current?.focus(); }} aria-label="Clear search" className="absolute right-3.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-600">
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
          <ul
            ref={list}
            id={listId}
            role="listbox"
            tabIndex={showSearch ? -1 : 0}
            aria-labelledby={id}
            aria-activedescendant={!showSearch && rows[active] ? `${listId}-${active}` : undefined}
            onKeyDown={showSearch ? undefined : onListKey}
            className="max-h-56 overflow-y-auto py-1 text-sm focus:outline-none"
          >
            {rows.length === 0 && <li className="px-3 py-3 text-center text-xs text-slate-500">{emptyText}</li>}
            {rows.map((row, index) => {
              const heading = row.group && row.group !== lastGroup ? row.group : null;
              lastGroup = row.group;
              const isSelected = row.value === value;
              return (
                <React.Fragment key={row.value || '__none'}>
                  {heading && <li role="presentation" className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400">{heading}</li>}
                  <li
                    id={`${listId}-${index}`}
                    data-index={index}
                    role="option"
                    aria-selected={isSelected}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => choose(row)}
                    className={cn(
                      'mx-1 flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5',
                      index === active ? 'bg-teal-50 text-teal-900 dark:bg-teal-500/15 dark:text-teal-100' : 'text-slate-800 dark:text-slate-200',
                      !row.value && 'text-slate-500',
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{row.label}</span>
                      {row.hint && <span className="block truncate text-[11px] text-slate-500">{row.hint}</span>}
                    </span>
                    {isSelected && <Check className="h-4 w-4 shrink-0 text-teal-600" aria-hidden="true" />}
                  </li>
                </React.Fragment>
              );
            })}
          </ul>
          {(hidden > 0 || (showSearch && !term)) && (
            <p className="border-t border-slate-100 px-3 py-1.5 text-[11px] text-slate-500 dark:border-[#2B293E]">
              {hidden > 0 ? `Showing ${MAX_ROWS} of ${filtered.length}. Type to narrow it down.` : `${options.length} options`}
            </p>
          )}
        </div>
      )}
    </div>
  );
};
