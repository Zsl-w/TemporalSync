import React, { useState } from 'react';
import { Pencil, Plus, Trash2, Check, X } from 'lucide-react';
import {
  COLLECTION_COLOR_HEX,
  COLLECTION_COLOR_LIST,
  type LibrarySidebarCounts,
  type LibraryViewKey,
} from '../libraryFilter';
import type { CollectionColor, PaperCollection } from '../types';

interface LibrarySidebarProps {
  collections: PaperCollection[];
  counts: LibrarySidebarCounts;
  activeView: LibraryViewKey;
  activeTag: string | null;
  onSelectView: (view: LibraryViewKey) => void;
  onSelectTag: (tag: string | null) => void;
  onCreateCollection: (name: string, color: CollectionColor) => void;
  onRenameCollection: (id: string, name: string, color: CollectionColor) => void;
  onDeleteCollection: (collection: PaperCollection) => void;
}

export const LibrarySidebar: React.FC<LibrarySidebarProps> = ({
  collections,
  counts,
  activeView,
  activeTag,
  onSelectView,
  onSelectTag,
  onCreateCollection,
  onRenameCollection,
  onDeleteCollection,
}) => {
  const [isAdding, setIsAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState<CollectionColor>(
    COLLECTION_COLOR_LIST[collections.length % COLLECTION_COLOR_LIST.length] ?? 'cobalt',
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editColor, setEditColor] = useState<CollectionColor>('cobalt');

  const views: { key: LibraryViewKey; label: string; count: number }[] = [
    { key: 'all', label: '全部', count: counts.all },
    { key: 'starred', label: '星标', count: counts.starred },
    { key: 'reading', label: '在读', count: counts.reading },
    { key: 'unread', label: '未读', count: counts.unread },
    { key: 'read', label: '已读', count: counts.read },
    { key: 'hifi', label: '双语精译', count: counts.hifi },
  ];

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    onCreateCollection(trimmed, newColor);
    setNewName('');
    setNewColor(COLLECTION_COLOR_LIST[(collections.length + 1) % COLLECTION_COLOR_LIST.length] ?? 'cobalt');
    setIsAdding(false);
  };

  const startEdit = (col: PaperCollection) => {
    setEditingId(col.id);
    setEditName(col.name);
    setEditColor(col.color);
  };

  const commitEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingId) return;
    const trimmed = editName.trim();
    if (trimmed) {
      onRenameCollection(editingId, trimmed, editColor);
    }
    setEditingId(null);
  };

  return (
    <div className="space-y-4">
      <div>
        <p className="px-2 pb-1.5 text-xs font-semibold text-ts-muted">视图</p>
        <nav className="space-y-0.5" aria-label="视图筛选">
          {views.map((item) => {
            const active = activeView === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onSelectView(item.key)}
                className={[
                  'flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-xs transition-colors',
                  active
                    ? 'bg-[var(--ts-accent-soft)] font-semibold text-[var(--ts-accent)]'
                    : 'font-medium text-ts-body hover:bg-ts-surface-elevated/60 hover:text-ts-ink',
                ].join(' ')}
              >
                <span>{item.label}</span>
                <span className="tabular-nums opacity-75">{item.count}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="border-t border-ts-hairline/60" />

      <div>
        <div className="flex items-center justify-between px-2 pb-1.5">
          <p className="text-xs font-semibold text-ts-muted">分组</p>
          <button
            type="button"
            onClick={() => setIsAdding((v) => !v)}
            className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-xs font-medium text-[var(--ts-accent)] hover:bg-[var(--ts-accent-soft)]"
          >
            <Plus size={12} aria-hidden="true" />
            <span>新建</span>
          </button>
        </div>

        {isAdding && (
          <form onSubmit={handleAddSubmit} className="mb-2 space-y-2 rounded-xl border border-ts-hairline/70 bg-ts-surface-elevated/50 p-2">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="分组名称"
              maxLength={32}
              autoFocus
              className="liquid-input w-full rounded-lg px-2.5 py-1 text-xs text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
            />
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                {COLLECTION_COLOR_LIST.map((color) => (
                  <button
                    key={color}
                    type="button"
                    aria-label={color}
                    onClick={() => setNewColor(color)}
                    className={`size-4 rounded-full transition ${newColor === color ? 'ring-2 ring-ts-ink ring-offset-1 ring-offset-ts-surface' : 'opacity-70 hover:opacity-100'}`}
                    style={{ backgroundColor: COLLECTION_COLOR_HEX[color] }}
                  />
                ))}
              </div>
              <button type="submit" className="liquid-btn-primary rounded-lg px-2.5 py-1 text-xs font-semibold">
                添加
              </button>
            </div>
          </form>
        )}

        <nav className="space-y-0.5" aria-label="专题分组">
          {collections.map((col) => {
            const viewKey: LibraryViewKey = `col:${col.id}`;
            const active = activeView === viewKey;
            const count = counts.byCollection[col.id] ?? 0;

            if (editingId === col.id) {
              return (
                <form key={col.id} onSubmit={commitEdit} className="space-y-1.5 rounded-xl border border-ts-hairline/70 bg-ts-surface-elevated/50 p-2">
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    maxLength={32}
                    autoFocus
                    className="liquid-input w-full rounded-lg px-2 py-1 text-xs text-ts-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary"
                  />
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1">
                      {COLLECTION_COLOR_LIST.map((color) => (
                        <button
                          key={color}
                          type="button"
                          aria-label={color}
                          onClick={() => setEditColor(color)}
                          className={`size-3.5 rounded-full ${editColor === color ? 'ring-2 ring-ts-ink ring-offset-1 ring-offset-ts-surface' : 'opacity-65'}`}
                          style={{ backgroundColor: COLLECTION_COLOR_HEX[color] }}
                        />
                      ))}
                    </div>
                    <div className="flex items-center gap-1">
                      <button type="submit" aria-label="保存" className="grid size-6 place-items-center rounded-md text-[var(--ts-accent-2)] hover:bg-ts-surface">
                        <Check size={12} />
                      </button>
                      <button type="button" onClick={() => setEditingId(null)} aria-label="取消" className="grid size-6 place-items-center rounded-md text-ts-muted hover:bg-ts-surface">
                        <X size={12} />
                      </button>
                    </div>
                  </div>
                </form>
              );
            }

            return (
              <div
                key={col.id}
                className={[
                  'group flex items-center gap-1 rounded-xl pr-1 transition-colors',
                  active
                    ? 'bg-[var(--ts-accent-soft)] text-[var(--ts-accent)]'
                    : 'text-ts-body hover:bg-ts-surface-elevated/60 hover:text-ts-ink',
                ].join(' ')}
              >
                <button
                  type="button"
                  onClick={() => onSelectView(viewKey)}
                  className={`flex min-w-0 flex-1 items-center justify-between gap-2 px-2.5 py-1.5 text-xs ${active ? 'font-semibold' : 'font-medium'}`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className="size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: COLLECTION_COLOR_HEX[col.color] }}
                    />
                    <span className="truncate">{col.name}</span>
                  </span>
                  <span className="tabular-nums opacity-75 group-hover:hidden">{count}</span>
                </button>
                <div className="hidden shrink-0 items-center group-hover:flex">
                  <button
                    type="button"
                    onClick={() => startEdit(col)}
                    aria-label={`重命名 ${col.name}`}
                    className="grid size-6 place-items-center rounded-md text-ts-muted hover:text-ts-ink"
                  >
                    <Pencil size={11} />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteCollection(col)}
                    aria-label={`删除 ${col.name}`}
                    className="grid size-6 place-items-center rounded-md text-ts-muted hover:text-rose-500"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              </div>
            );
          })}

          <button
            type="button"
            onClick={() => onSelectView('uncategorized')}
            className={[
              'flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-xs transition-colors',
              activeView === 'uncategorized'
                ? 'bg-[var(--ts-accent-soft)] font-semibold text-[var(--ts-accent)]'
                : 'font-medium text-ts-muted hover:bg-ts-surface-elevated/60 hover:text-ts-ink',
            ].join(' ')}
          >
            <span>未分组</span>
            <span className="tabular-nums opacity-75">{counts.uncategorized}</span>
          </button>
        </nav>
      </div>

      {counts.tags.length > 0 && (
        <>
          <div className="border-t border-ts-hairline/60" />
          <div>
            <p className="px-2 pb-2 text-xs font-semibold text-ts-muted">标签</p>
            <div className="flex flex-wrap gap-1.5 px-1">
              {counts.tags.map(({ tag, count }) => {
                const active = activeTag === tag;
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => onSelectTag(active ? null : tag)}
                    className={[
                      'rounded-full px-2.5 py-0.5 text-xs font-medium transition-colors',
                      active
                        ? 'bg-[var(--ts-accent)] text-white'
                        : 'bg-ts-surface-elevated/70 text-ts-body hover:text-ts-ink',
                    ].join(' ')}
                  >
                    #{tag} <span className="opacity-70">{count}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
