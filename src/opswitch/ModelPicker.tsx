import { useState } from "react";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Button } from "./ui";

const pageSize = 24;

export function ModelPicker({
  ids,
  selected,
  onSelect,
  label,
  activeId,
}: {
  ids: string[];
  selected?: Set<string>;
  onSelect: (id: string) => void;
  label: string;
  activeId?: string;
}) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [onlySelected, setOnlySelected] = useState(false);
  const terms = query.trim().toLowerCase().split(/\s+/);
  const rows = ids.filter(
    (id) =>
      (!onlySelected || selected?.has(id)) &&
      terms.every((term) => id.toLowerCase().includes(term)),
  );
  const last = Math.max(0, Math.ceil(rows.length / pageSize) - 1);
  const current = Math.min(page, last);
  return (
    <section className="op-picker" aria-label={label}>
      <div className="op-picker-toolbar">
        <label className="op-search">
          <Search size={15} />
          <input
            type="search"
            aria-label={`搜索${label}`}
            placeholder={`搜索${label}`}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(0);
            }}
          />
        </label>
        {selected && (
          <Button
            type="button"
            variant={onlySelected ? "neutral" : "ghost"}
            aria-pressed={onlySelected}
            onClick={() => {
              setOnlySelected(!onlySelected);
              setPage(0);
            }}
          >
            已选 {selected.size}
          </Button>
        )}
      </div>
      <div className="op-model-list">
        {rows.slice(current * pageSize, (current + 1) * pageSize).map((id) =>
          selected ? (
            <label key={id} title={id}>
              <input
                type="checkbox"
                checked={selected.has(id)}
                onChange={() => onSelect(id)}
              />
              <span>{id}</span>
            </label>
          ) : (
            <button
              key={id}
              type="button"
              title={id}
              aria-pressed={
                activeId === undefined ? undefined : activeId === id
              }
              onClick={() => onSelect(id)}
            >
              {id}
            </button>
          ),
        )}
        {!rows.length && <div className="op-empty">没有匹配的模型</div>}
      </div>
      <div className="op-picker-footer">
        <small>
          {rows.length} 个模型
          {last > 0 && ` · 第 ${current + 1} / ${last + 1} 页`}
        </small>
        {last > 0 && (
          <div className="op-actions">
            <Button
              type="button"
              variant="ghost"
              size="icon-compact"
              aria-label="上一页"
              disabled={!current}
              onClick={() => setPage(current - 1)}
            >
              <ChevronLeft size={16} />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-compact"
              aria-label="下一页"
              disabled={current === last}
              onClick={() => setPage(current + 1)}
            >
              <ChevronRight size={16} />
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

export function EffortChoices({
  options,
  checked,
  change,
}: {
  options: string[];
  checked: (value: string) => boolean;
  change: (value: string, selected: boolean) => void;
}) {
  return (
    <fieldset className="op-efforts">
      <legend>可选思考档位</legend>
      <div className="op-actions">
        {options.map((effort) => (
          <label key={effort}>
            <input
              type="checkbox"
              checked={checked(effort)}
              onChange={(event) => change(effort, event.target.checked)}
            />{" "}
            {effort}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
