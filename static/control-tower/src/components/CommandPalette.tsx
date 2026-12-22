import { useEffect, useMemo, useRef, useState } from 'react';
import type { CommandPaletteItem } from '../types/controlTower';
import { filterCommandItems } from '../utils/dashboardModel';

export interface CommandPaletteProps {
  readonly open: boolean;
  readonly items: ReadonlyArray<CommandPaletteItem>;
  readonly onClose: () => void;
  readonly onSelectItem: (item: CommandPaletteItem) => void;
}

export function CommandPalette({
  open,
  items,
  onClose,
  onSelectItem,
}: CommandPaletteProps) {
  const [query, setQuery] = useState<string>('');
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => filterCommandItems(items, query), [items, query]);

  useEffect(() => {
    if (!open) {
      return;
    }
    setQuery('');
    setActiveIndex(0);
    const id = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 10);
    return () => window.clearTimeout(id);
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) {
    return null;
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0,
      );
      return;
    }
    if (e.key === 'Enter') {
      const selected = filtered[activeIndex];
      if (selected) {
        e.preventDefault();
        onSelectItem(selected);
      }
    }
  };

  return (
    <div
      className="sp-modal-backdrop"
      onClick={onClose}
      onKeyDown={handleKeyDown}
    >
      <div
        className="sp-modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="SupplyPulse Command Palette"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sp-modal-search-row">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="7" cy="7" r="4.8" stroke="currentColor" strokeWidth="1.5" />
            <path d="M10.7 10.7L13.8 13.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <input
            ref={inputRef}
            type="text"
            className="sp-modal-input"
            placeholder="Jump to incident, BOM part, workflow step, or action..."
            aria-label="Command palette search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <kbd className="sp-kbd">ESC</kbd>
        </div>

        <div className="sp-modal-list" role="listbox" aria-label="Command results">
          {filtered.length === 0 ? (
            <div style={{ padding: '20px', textAlign: 'center', color: 'var(--sp-text-subtle)' }}>
              No matching incidents, parts, steps, or actions.
            </div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={idx === activeIndex}
                className={`sp-cmd-item ${idx === activeIndex ? 'sp-cmd-item-active' : ''}`}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => onSelectItem(item)}
              >
                <span className="sp-cmd-main">
                  <span className="sp-cmd-title">{item.title}</span>
                  <span className="sp-cmd-subtitle">{item.subtitle}</span>
                </span>
                {item.badge ? <span className="sp-lozenge">{item.badge}</span> : null}
              </button>
            ))
          )}
        </div>

        <div className="sp-modal-footer">
          <span>↑↓ Navigate · Enter to jump</span>
          <span>Zero-Egress Forge Workspace</span>
        </div>
      </div>
    </div>
  );
}
