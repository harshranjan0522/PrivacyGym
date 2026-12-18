"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

export type Option<T extends string | number> = { value: T; label: string; hint?: string; group?: string };

export default function Select<T extends string | number>({
  id, value, options, onChange, placeholder = "Choose…", label, disabled = false, searchable = false,
}: {
  id?: string;
  value: T | null | undefined;
  options: Option<T>[];
  onChange: (v: T) => void;
  placeholder?: string;
  label?: string;
  disabled?: boolean;
  searchable?: boolean;
}) {
  const auto = useId();
  const base = id ?? auto;
  const [open, setOpen] = useState(false);
  const [above, setAbove] = useState(false);
  const [active, setActive] = useState(0);
  const [query, setQuery] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const current = options.find((option) => option.value === value);
  const menuOpen = open && !disabled && options.length > 0;
  const terms = query.toLowerCase().trim().split(/\s+/);
  const visible = options.filter((option) => {
    const haystack = [option.label, option.group, option.hint].join(" ").toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
  const index = Math.max(0, Math.min(active, visible.length - 1));
  const activeId = menuOpen && visible.length ? `${base}-o${index}` : undefined;
  const groups = new Map<string, { option: Option<T>; position: number }[]>();
  visible.forEach((option, position) => {
    const group = option.group ?? "";
    const items = groups.get(group) ?? [];
    items.push({ option, position });
    groups.set(group, items);
  });

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", close);
    if (searchable) search.current?.focus();
    return () => document.removeEventListener("pointerdown", close);
  }, [menuOpen, searchable]);

  useEffect(() => {
    if (!menuOpen || !list.current) return;
    const bounds = list.current.getBoundingClientRect();
    const item = list.current.querySelector(`[data-i="${index}"]`)?.getBoundingClientRect();
    if (item && item.bottom > bounds.bottom) list.current.scrollTop += item.bottom - bounds.bottom;
    else if (item && item.top < bounds.top) list.current.scrollTop -= bounds.top - item.top;
  }, [menuOpen, index, query]);

  function show() {
    if (disabled || !options.length) return;
    const bounds = trigger.current?.getBoundingClientRect();
    setAbove(Boolean(bounds && window.innerHeight - bounds.bottom < 310 && bounds.top > window.innerHeight - bounds.bottom));
    setQuery("");
    setActive(Math.max(0, options.findIndex((option) => option.value === value)));
    setOpen(true);
  }

  function pick(position: number) {
    const option = visible[position];
    if (option) {
      onChange(option.value);
      setOpen(false);
      trigger.current?.focus();
    }
  }

  function onKey(event: KeyboardEvent) {
    if (!menuOpen) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) { event.preventDefault(); show(); }
      return;
    }
    if (event.key === "ArrowDown") { event.preventDefault(); setActive(Math.min(visible.length - 1, index + 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive(Math.max(0, index - 1)); }
    else if (event.key === "Home" && event.target !== search.current) { event.preventDefault(); setActive(0); }
    else if (event.key === "End" && event.target !== search.current) { event.preventDefault(); setActive(visible.length - 1); }
    else if (event.key === "Enter" || (event.key === " " && event.target !== search.current)) { event.preventDefault(); pick(index); }
    else if (event.key === "Escape") { event.preventDefault(); setOpen(false); trigger.current?.focus(); }
  }

  function optionItem({ option, position }: { option: Option<T>; position: number }) {
    return (
      <li key={String(option.value)} id={`${base}-o${position}`} data-i={position} role="option"
          aria-selected={option.value === value} className={position === index ? "on" : ""}
          onMouseMove={() => setActive(position)} onMouseDown={(event) => event.preventDefault()} onClick={() => pick(position)}>
        <span>{option.label}</span>
        {option.hint && <small>{option.hint}</small>}
      </li>
    );
  }

  return (
    <div className="sel" ref={root} onBlur={(event) => {
      if (!root.current?.contains(event.relatedTarget)) setOpen(false);
    }}>
      <button type="button" id={base} ref={trigger} className="sel-btn" role="combobox" aria-label={label}
              disabled={disabled || !options.length} aria-haspopup="listbox" aria-expanded={menuOpen}
              aria-controls={menuOpen ? `${base}-list` : undefined} aria-activedescendant={searchable ? undefined : activeId}
              onClick={() => menuOpen ? setOpen(false) : show()} onKeyDown={onKey}>
        <span className={current ? "" : "muted"}>{current ? [current.label, current.group].filter(Boolean).join(" · ") : placeholder}</span>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden><path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
      </button>
      {menuOpen && (
        <div className={`sel-menu${above ? " sel-above" : ""}`}>
          {searchable && <div className="sel-search">
            <input ref={search} type="search" aria-label="Search models" placeholder="Search models…" value={query}
                   role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls={`${base}-list`} aria-activedescendant={activeId}
                   onChange={(event) => { setQuery(event.target.value); setActive(0); }} onKeyDown={onKey} />
          </div>}
          <ul className="sel-list" role="listbox" id={`${base}-list`} ref={list} aria-label={label ?? "Options"}>
            {[...groups].map(([group, items]) => group ? (
              <li key={group} role="presentation">
                <div className="sel-group-title" aria-hidden="true">{group}</div>
                <ul className="sel-group" role="group" aria-label={group}>{items.map(optionItem)}</ul>
              </li>
            ) : items.map(optionItem))}
            {!visible.length && <li className="sel-empty" role="presentation">No matching models</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
