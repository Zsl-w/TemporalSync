import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { 
  Plus, 
  Trash2, 
  Loader2, 
  Upload, 
  Search, 
  LogOut, 
  Lock, 
  Eye, 
  Check,
  CircleAlert,
  RefreshCw,
  X
} from 'lucide-react';
import { cn } from '../lib/utils';
import { useSettings } from '../context/SettingsContext';
import { 
  addDocument, 
  updateDocument, 
  deleteDocument,
  loginAdmin,
  logoutAdmin,
  getCurrentAdminUser
} from '../lib/supabase';
import { usePosts } from '../hooks/usePosts';
import { parseStoredPosts, type BlogPost } from '../lib/blogPosts';
import { parseMarkdownFile } from '../lib/frontmatter';
import { formatDate, getReadTime, renderSafeMarkdown } from '../lib/markdown';

type Editor = {
  id: string | null;
  title: string;
  summary: string;
  tags: string;
  content: string;
  createdAt: string;
};

type AdminUser = NonNullable<Awaited<ReturnType<typeof getCurrentAdminUser>>>;
type Status = { kind: 'success' | 'warning' | 'error'; message: string };
const emptyEditor: Editor = { id: null, title: '', summary: '', tags: '', content: '', createdAt: '' };
const statusAccents = {
  success: 'border-s-ts-success',
  warning: 'border-s-ts-warning',
  error: 'border-s-ts-error',
};
const statusPanel = 'flex shrink-0 items-center justify-between gap-3 rounded-xl border-s-4 px-4 py-2 text-sm text-ts-ink';
const localPostsKey = 'ts-local-blogs';

function uniqueTags(tags: string[]) {
  return [...new Set(tags.map(tag => tag.trim()).filter(Boolean))];
}

function isEditor(value: unknown): value is Editor {
  if (!value || typeof value !== 'object') return false;
  const draft = value as Partial<Editor>;
  return (draft.id === null || (typeof draft.id === 'string' && draft.id.trim() !== ''))
    && typeof draft.title === 'string' && typeof draft.summary === 'string'
    && typeof draft.tags === 'string' && typeof draft.content === 'string'
    && typeof draft.createdAt === 'string';
}

export const AdminPage = () => {
  const { language } = useSettings();
  const zh = language === 'zh';
  const [user, setUser] = useState<AdminUser | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authChecking, setAuthChecking] = useState(true);
  const { posts, loading: postsLoading, fetchPosts } = usePosts();
  const [searchQuery, setSearchQuery] = useState('');
  const [editor, setEditor] = useState(emptyEditor);
  const [savedEditor, setSavedEditor] = useState(emptyEditor);
  const { id: activePostId, title, summary, tags, content, createdAt } = editor;
  const isDirty = title !== savedEditor.title || summary !== savedEditor.summary
    || tags !== savedEditor.tags || content !== savedEditor.content || createdAt !== savedEditor.createdAt
    || activePostId !== savedEditor.id;
  const parsedTags = useMemo(() => uniqueTags(tags.split(/[,，]/)), [tags]);
  const [saving, setSaving] = useState(false);
  const [mobileTab, setMobileTab] = useState<'edit' | 'preview'>('edit');
  const [status, setStatus] = useState<Status | null>(null);
  const [storageWarning, setStorageWarning] = useState(false);
  const [recovered, setRecovered] = useState(false);
  const toastTimer = useRef<number | null>(null);
  const toastActive = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const hasStoredDraft = useRef(false);
  const draftKey = user ? `ts-admin-draft:${user.id}` : null;

  const dismissStatus = () => {
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = null;
    setStatus(null);
  };

  const showStatus = (kind: Status['kind'], message: string) => {
    if (!toastActive.current) return;
    dismissStatus();
    setStatus({ kind, message });
    if (kind === 'success') {
      toastTimer.current = window.setTimeout(() => {
        setStatus(null);
        toastTimer.current = null;
      }, 4500);
    }
  };

  useEffect(() => {
    toastActive.current = true;
    return () => {
      toastActive.current = false;
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
      toastTimer.current = null;
    };
  }, []);

  const activateUser = useCallback((nextUser: AdminUser) => {
    setEditor(emptyEditor);
    setSavedEditor(emptyEditor);
    setRecovered(false);
    setStorageWarning(false);
    setMobileTab('edit');
    hasStoredDraft.current = false;
    try {
      const raw = localStorage.getItem(`ts-admin-draft:${nextUser.id}`);
      if (raw) {
        const draft = JSON.parse(raw) as { editor?: unknown; baseline?: unknown } | null;
        if (isEditor(draft?.editor) && isEditor(draft?.baseline) && draft.editor.id === draft.baseline.id) {
          hasStoredDraft.current = true;
          setEditor(draft.editor);
          setSavedEditor(draft.baseline);
          setRecovered(true);
        }
      }
    } catch {
      setStorageWarning(true);
    }
    setUser(nextUser);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const checkSession = async () => {
      try {
        const currentUser = await getCurrentAdminUser();
        if (!cancelled && currentUser) activateUser(currentUser);
      } catch {
        if (!cancelled) setUser(null);
      } finally {
        if (!cancelled) setAuthChecking(false);
      }
    };
    void checkSession();
    return () => { cancelled = true; };
  }, [activateUser]);

  useEffect(() => {
    if (!draftKey) return;
    try {
      if (isDirty) {
        localStorage.setItem(draftKey, JSON.stringify({ editor, baseline: savedEditor }));
        hasStoredDraft.current = true;
      } else if (hasStoredDraft.current) {
        localStorage.removeItem(draftKey);
        hasStoredDraft.current = false;
      }
    } catch {
      setStorageWarning(true);
    }
  }, [draftKey, editor, savedEditor, isDirty]);

  useEffect(() => {
    if (user) void fetchPosts();
  }, [user, fetchPosts]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setAuthError('');
    try {
      activateUser(await loginAdmin(email, password));
      setPassword('');
    } catch (err: unknown) {
      const fallback = zh ? '登录失败或账号没有管理员权限' : 'Login failed or this account is not an administrator';
      setAuthError(err instanceof Error ? err.message : fallback);
    } finally {
      setSaving(false);
    }
  };

  const handleLogout = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await logoutAdmin();
      dismissStatus();
      setUser(null);
      setEditor(emptyEditor);
      setSavedEditor(emptyEditor);
    } catch {
      showStatus('error', zh ? '退出登录失败，请重试。' : 'Sign out failed. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const loadEditor = (next: Editor) => {
    setEditor(next);
    setSavedEditor(next);
    setRecovered(false);
    setMobileTab('edit');
  };

  const confirmDiscard = () => !isDirty || window.confirm(zh
    ? '当前文章有未保存的修改。放弃修改并继续？'
    : 'This post has unsaved changes. Discard them and continue?');

  const handleSelectPost = (post: BlogPost) => {
    if (saving || post.id === activePostId || !confirmDiscard()) return;
    loadEditor({
      id: post.id,
      title: post.title,
      summary: post.summary,
      tags: uniqueTags(post.tags).join(', '),
      content: post.content,
      createdAt: post.createdAt,
    });
  };

  const handleNewPost = () => {
    if (!saving && confirmDiscard()) loadEditor(emptyEditor);
  };

  const handleImportClick = () => {
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || saving || !confirmDiscard()) return;

    setSaving(true);
    try {
      const parsed = parseMarkdownFile(file.name, await file.text());
      setEditor(current => ({
        ...current,
        ...parsed,
        tags: uniqueTags(parsed.tags).join(', '),
      }));
    } catch {
      showStatus('error', zh ? '无法读取 Markdown 文件。' : 'Could not read the Markdown file.');
    } finally {
      setSaving(false);
    }
  };

  const handleSavePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || !user) return;
    if (!title.trim() || !content.trim()) {
      showStatus('error', zh ? '请填写标题和正文。' : 'Enter a title and post content.');
      return;
    }

    setSaving(true);
    const updatedAt = new Date().toISOString();
    const postData = {
      title: title.trim(),
      summary: summary.trim() || `${content.slice(0, 120)}${content.length > 120 ? '...' : ''}`,
      tags: parsedTags,
      content,
      userId: user.id,
      userName: user.email || 'Admin',
      updatedAt,
    };

    const wasLocal = activePostId?.startsWith('local_') ?? false;
    const savedDate = createdAt || updatedAt;
    try {
      let id: string;
      let savedLocally = false;
      if (activePostId && !wasLocal) {
        await updateDocument('blogs', activePostId, postData);
        id = activePostId;
      } else {
        const newPost = { ...postData, createdAt: savedDate };
        try {
          const inserted = await addDocument('blogs', newPost);
          if (!inserted.id?.trim()) throw new Error('Cloud insert returned no post ID.');
          id = inserted.id;
        } catch {
          id = activePostId ?? `local_${crypto.randomUUID()}`;
          try {
            const localPosts = parseStoredPosts(localStorage.getItem(localPostsKey));
            localStorage.setItem(localPostsKey, JSON.stringify([{ ...newPost, id }, ...localPosts.filter(post => post.id !== id)]));
            savedLocally = true;
          } catch {
            setStorageWarning(true);
            throw new Error('Local fallback could not be written.');
          }
        }

        if (wasLocal && !savedLocally) {
          try {
            const localPosts = parseStoredPosts(localStorage.getItem(localPostsKey));
            localStorage.setItem(localPostsKey, JSON.stringify(localPosts.filter(post => post.id !== activePostId)));
          } catch {
            setStorageWarning(true);
          }
        }
      }

      loadEditor({ id, title: postData.title, summary: postData.summary, tags: parsedTags.join(', '), content, createdAt: savedDate });
      if (savedLocally) {
        showStatus('warning', zh ? '文章仅保存在此浏览器，尚未发布到 Supabase。' : 'Saved in this browser only. The post is unpublished on Supabase.');
      } else if (activePostId && !wasLocal) {
        showStatus('success', zh ? '云端文章已更新。' : 'Cloud post updated.');
      } else {
        showStatus('success', zh ? '文章已发布到 Supabase。' : 'Post published to Supabase.');
      }
      await fetchPosts();
    } catch {
      showStatus('error', activePostId && !wasLocal
        ? (zh ? '云端更新失败，编辑内容已保留。' : 'Cloud update failed. Your edits are still open.')
        : (zh ? '发布及本地保存均失败，编辑内容已保留。' : 'Publishing and local save failed. Your edits are still open.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePost = async (id: string) => {
    if (saving || (activePostId === id && !confirmDiscard())) return;
    if (!window.confirm(zh ? '确定要删除这篇文章吗？此操作无法撤销。' : 'Delete this post permanently?')) return;

    setSaving(true);
    const isLocal = id.startsWith('local_');
    try {
      if (isLocal) {
        try {
          const localPosts = parseStoredPosts(localStorage.getItem(localPostsKey));
          localStorage.setItem(localPostsKey, JSON.stringify(localPosts.filter(post => post.id !== id)));
        } catch {
          setStorageWarning(true);
          throw new Error('Local post could not be deleted.');
        }
      } else {
        await deleteDocument('blogs', id);
      }

      if (activePostId === id) loadEditor(emptyEditor);
      showStatus('success', isLocal
        ? (zh ? '本地文章已删除。' : 'Local post deleted.')
        : (zh ? '云端文章已删除。' : 'Cloud post deleted.'));
      await fetchPosts();
    } catch {
      showStatus('error', zh ? '删除文章失败，请重试。' : 'Could not delete the post. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  // Filter posts
  const filteredPosts = useMemo(() => {
    if (!searchQuery.trim()) return posts;
    const q = searchQuery.toLowerCase().trim();
    return posts.filter(p => 
      p.title.toLowerCase().includes(q) ||
      p.summary.toLowerCase().includes(q) ||
      p.tags.some(t => t.toLowerCase().includes(q))
    );
  }, [posts, searchQuery]);

  const previewHtml = useMemo(() => renderSafeMarkdown(content, { stripFirstImage: true, cleanCodeFences: true }), [content]);
  const readTime = useMemo(() => getReadTime(content, zh), [content, zh]);

  if (authChecking) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center min-h-[calc(100vh-4rem)] bg-transparent px-6">
        <Loader2 size={32} className="animate-spin text-ts-primary-ink" />
      </div>
    );
  }

  // === LOGIN UI ===
  if (!user) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center min-h-[calc(100vh-4rem)] px-4 py-8 sm:px-6">
        <form 
          onSubmit={handleLogin}
          className="liquid-card liquid-glass-thick w-full max-w-sm space-y-6 rounded-3xl p-6 text-left sm:p-8"
        >
          <div className="space-y-2 text-center">
            <div className="liquid-glass-thin mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl text-ts-primary-ink">
              <Lock size={23} strokeWidth={1.75} aria-hidden="true" />
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-ts-ink">
              {language === 'zh' ? '管理员后台' : 'Admin Console'}
            </h1>
          </div>

          <div className="space-y-4">
            <div className="space-y-1">
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-label={zh ? '邮箱' : 'Email'}
                autoComplete="username"
                placeholder={zh ? '邮箱' : 'Email'}
                className="liquid-input h-11 w-full rounded-xl px-4 text-base text-ts-ink placeholder:text-ts-muted"
                autoFocus
              />
            </div>
            
            <div className="space-y-1">
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-label={zh ? '密码' : 'Password'}
                autoComplete="current-password"
                placeholder={zh ? '密码' : 'Password'}
                className="liquid-input h-11 w-full rounded-xl px-4 text-base text-ts-ink placeholder:text-ts-muted"
              />
              {authError && (
                <p role="alert" className={cn('liquid-glass-thin mt-3', statusPanel, statusAccents.error)}>
                  <CircleAlert aria-hidden="true" size={16} className="mt-0.5 shrink-0 text-red-800 dark:text-red-200" />
                  <span className="min-w-0 flex-1 break-words">{authError}</span>
                </p>
              )}
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="liquid-btn-primary flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-full text-sm font-semibold disabled:opacity-50"
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : null}
            <span>{language === 'zh' ? '解锁控制台' : 'Unlock Dashboard'}</span>
          </button>
        </form>
      </div>
    );
  }

  // === DASHBOARD UI ===
  return (
    <div className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-6 flex flex-col gap-3 lg:h-[calc(100vh-5rem)] min-h-0 text-left">
      {status && (
        <div role={status.kind === 'error' ? 'alert' : 'status'} className={cn(
          'liquid-popover', statusPanel, statusAccents[status.kind],
        )}>
          <span>{status.message}</span>
          <button type="button" onClick={dismissStatus} aria-label={zh ? '关闭提示' : 'Dismiss message'} className="liquid-btn flex size-8 min-h-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-ts-ink"><X size={16} /></button>
        </div>
      )}
      {storageWarning && (
        <div role="alert" className={cn('liquid-glass-thin', statusPanel, statusAccents.warning)}>
          <span>{zh ? '无法访问或写入本地存储，请检查浏览器权限或空间。' : 'Browser storage could not be accessed or written. Check storage permissions and available space.'}</span>
          <button type="button" onClick={() => setStorageWarning(false)} aria-label={zh ? '关闭存储提示' : 'Dismiss storage warning'} className="liquid-btn flex size-8 min-h-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-ts-ink"><X size={16} /></button>
        </div>
      )}
      {recovered && (
        <div role="status" className={cn('liquid-glass-thin', statusPanel, 'border-s-ts-primary-ink')}>
          <span>{zh ? '已恢复此浏览器中的未保存草稿。' : 'Recovered your unsaved draft from this browser.'}</span>
          <button type="button" onClick={() => setRecovered(false)} aria-label={zh ? '关闭草稿提示' : 'Dismiss draft message'} className="liquid-btn flex size-8 min-h-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-ts-ink"><X size={16} /></button>
        </div>
      )}
      <header className="liquid-glass flex shrink-0 items-center gap-2 rounded-2xl p-2.5 sm:px-3">
        <button
          onClick={handleNewPost}
          disabled={saving}
          className="liquid-btn-primary mr-auto flex h-11 cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 text-sm font-semibold disabled:opacity-50"
        >
          <Plus size={14} />
          {language === 'zh' ? '新建博客' : 'New Post'}
        </button>

        <button
          onClick={fetchPosts}
          disabled={saving}
          title={language === 'zh' ? '刷新列表' : 'Refresh'}
          className="liquid-btn flex size-11 cursor-pointer items-center justify-center rounded-full text-ts-ink disabled:opacity-50"
        >
          <RefreshCw size={14} className={cn(postsLoading && "animate-spin")} />
        </button>

        <button
          onClick={handleLogout}
          disabled={saving}
          title={language === 'zh' ? '退出登录' : 'Logout'}
          className="liquid-btn flex size-11 cursor-pointer items-center justify-center rounded-full text-ts-ink disabled:opacity-50"
        >
          <LogOut size={14} />
        </button>
      </header>

      <div className="flex flex-col gap-4 lg:min-h-0 lg:flex-1 lg:flex-row">
      {/* Post List */}
      <div className="liquid-glass flex max-h-72 min-h-0 w-full flex-col overflow-hidden rounded-2xl lg:w-56 lg:max-h-none lg:shrink-0 xl:w-64">
        {/* Search */}
        <div className="p-3 border-b border-ts-hairline relative">
          <Search className="pointer-events-none absolute left-6 top-1/2 z-10 -translate-y-1/2 text-ts-muted" size={14} />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label={zh ? '搜索博客' : 'Search posts'}
            className="liquid-input h-10 w-full rounded-full pr-3 pl-9 text-base text-ts-ink placeholder:text-ts-muted lg:text-sm"
            placeholder={language === 'zh' ? '搜索博客...' : 'Search...'}
          />
        </div>

        {/* List items */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2.5 scrollbar-thin">
          {postsLoading && posts.length === 0 ? (
            <div className="py-20 flex flex-col items-center justify-center opacity-50">
              <Loader2 className="animate-spin text-ts-muted" size={20} />
            </div>
          ) : filteredPosts.length === 0 ? (
            <div className="px-3 py-10 text-center text-sm text-ts-muted">
              {language === 'zh' ? '无博客内容' : 'Empty List'}
            </div>
          ) : (
            filteredPosts.map(p => {
              const isActive = p.id === activePostId;
              return (
                <div
                  key={p.id}
                  onClick={() => handleSelectPost(p)}
                  className={cn(
                    "flex cursor-pointer items-start justify-between gap-2 rounded-xl border p-3 text-left transition-colors",
                    isActive
                      ? "liquid-glass-thin border-ts-primary-ink/60 ring-1 ring-inset ring-ts-primary-ink/25"
                      : "border-transparent hover:border-ts-hairline hover:bg-ts-surface-elevated/60"
                  )}
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <h4 className="line-clamp-1 text-sm leading-tight font-semibold text-ts-ink">
                      {p.title}
                    </h4>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-ts-muted">
                      <span>{formatDate(p.createdAt, language)}</span>
                      {p.tags.length > 0 && (
                        <span className="liquid-glass-thin max-w-full truncate rounded-full px-2 py-0.5 text-ts-body">{p.tags[0]}</span>
                      )}
                      {p.id.startsWith('local_') && (
                        <span className="liquid-glass-thin rounded-full px-2 py-0.5 text-ts-ink">{zh ? '本地' : 'Local'}</span>
                      )}
                    </div>
                  </div>

                  <button
                    disabled={saving}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeletePost(p.id);
                    }}
                    className="liquid-btn flex size-8 min-h-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-red-800 hover:bg-red-700/10 dark:text-red-200 dark:hover:bg-red-400/15 disabled:opacity-50"
                    title={language === 'zh' ? '删除文章' : 'Delete'}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="liquid-segment flex gap-1 rounded-full p-1 lg:hidden" role="group" aria-label={zh ? '编辑器视图' : 'Editor view'}>
        {(['edit', 'preview'] as const).map(tab => (
          <button
            key={tab}
            type="button"
            aria-pressed={mobileTab === tab}
            onClick={() => setMobileTab(tab)}
            className={cn('liquid-pill flex-1 rounded-full px-3 py-2 text-sm font-semibold text-ts-ink',
              mobileTab === tab && 'liquid-pill-active')}
          >
            {tab === 'edit' ? (zh ? '编辑' : 'Edit') : (zh ? '预览' : 'Preview')}
          </button>
        ))}
      </div>

      <div className={cn('liquid-glass-thick flex-1 min-w-0 flex-col overflow-hidden rounded-2xl lg:min-h-0',
        mobileTab === 'edit' ? 'flex' : 'hidden lg:flex')}>
        <form onSubmit={handleSavePost} className="flex-1 flex flex-col lg:min-h-0">
          
          {/* Form Header */}
          <div className="liquid-glass-thin flex min-h-16 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-ts-hairline px-4 py-3">
            <h2 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ts-ink">
              <span>{activePostId ? (language === 'zh' ? '编辑文章' : 'Edit Post') : (language === 'zh' ? '撰写新文章' : 'New Post')}</span>
              {isDirty && <span className="liquid-glass-thin rounded-full border-s-2 border-s-ts-warning px-2 py-0.5 text-xs text-ts-ink">{zh ? '未保存' : 'Unsaved'}</span>}
            </h2>

            <div className="flex items-center gap-2">
              {/* MD Import button */}
              <button
                type="button"
                onClick={handleImportClick}
                disabled={saving}
                className="liquid-btn flex h-11 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-ts-ink disabled:opacity-50"
              >
                <Upload size={12} />
                <span>{language === 'zh' ? '导入 MD' : 'Import MD'}</span>
              </button>

              {/* Publish button */}
              <button
                type="submit"
                disabled={saving}
                className="liquid-btn-primary flex h-11 cursor-pointer items-center gap-1.5 rounded-full px-4 text-xs font-semibold disabled:opacity-50"
              >
                {saving ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                <span>{activePostId && !activePostId.startsWith('local_') ? (zh ? '更新' : 'Save') : (language === 'zh' ? '发布' : 'Publish')}</span>
              </button>
            </div>
          </div>

          {/* Form Fields container */}
          <fieldset disabled={saving} className="min-w-0 flex-1 p-4 space-y-4 lg:overflow-y-auto scrollbar-thin">
            {/* Title */}
            <div className="space-y-1.5">
              <label htmlFor="admin-title" className="block text-xs font-medium text-ts-body">{language === 'zh' ? '文章标题' : 'Post Title'}</label>
              <input
                type="text"
                required
                id="admin-title"
                value={title}
                onChange={(e) => setEditor(current => ({ ...current, title: e.target.value }))}
                placeholder="Title..."
                className="liquid-input h-10 w-full rounded-xl px-3.5 text-base text-ts-ink placeholder:text-ts-muted lg:text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Tags */}
              <div className="space-y-1.5 col-span-1">
                <label htmlFor="admin-tags" className="block text-xs font-medium text-ts-body">{language === 'zh' ? '标签 (逗号隔开)' : 'Tags (comma separated)'}</label>
                <input
                  type="text"
                  id="admin-tags"
                  value={tags}
                  onChange={(e) => setEditor(current => ({ ...current, tags: e.target.value }))}
                  placeholder="e.g. Apple, Wallpapers, Guide"
                  className="liquid-input h-10 w-full rounded-xl px-3.5 text-base text-ts-ink placeholder:text-ts-muted lg:text-sm"
                />
              </div>

              {/* Summary */}
              <div className="space-y-1.5 col-span-1">
                <label htmlFor="admin-summary" className="block text-xs font-medium text-ts-body">{language === 'zh' ? '博客摘要 (一行)' : 'Summary Description'}</label>
                <input
                  type="text"
                  id="admin-summary"
                  value={summary}
                  onChange={(e) => setEditor(current => ({ ...current, summary: e.target.value }))}
                  placeholder="Summary..."
                  className="liquid-input h-10 w-full rounded-xl px-3.5 text-base text-ts-ink placeholder:text-ts-muted lg:text-sm"
                />
              </div>
            </div>

            {/* Markdown Textarea */}
            <div className="space-y-1.5 flex-1 flex flex-col h-72 lg:h-[calc(100vh-25rem)] min-h-48">
              <label htmlFor="admin-content" className="block text-xs font-medium text-ts-body">{language === 'zh' ? '正文内容 (支持 Markdown)' : 'Content (Markdown)'}</label>
              <textarea
                required
                id="admin-content"
                value={content}
                onChange={(e) => setEditor(current => ({ ...current, content: e.target.value }))}
                placeholder="# Header 1\nType your content here..."
                className="liquid-input w-full flex-1 resize-none rounded-xl p-4 font-mono text-base leading-relaxed text-ts-ink placeholder:text-ts-muted lg:text-sm"
              />
            </div>
          </fieldset>
        </form>

        <input
          type="file"
          ref={fileInputRef}
          onChange={handleFileChange}
          accept=".md"
          className="hidden"
        />
      </div>

      {/* 3. RIGHT PANEL: Live Preview */}
      <div className={cn('liquid-glass-thick min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl',
        mobileTab === 'preview' ? 'flex' : 'hidden lg:flex')}>
        {/* Preview Header */}
        <div className="liquid-glass-thin flex min-h-16 shrink-0 items-center justify-between gap-2 border-b border-ts-hairline px-4 py-3">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-ts-ink">
            <Eye size={12} />
            <span>{language === 'zh' ? '实时效果预览' : 'Live Preview'}</span>
          </h2>
          <span className="text-xs text-ts-muted">
            {readTime}
          </span>
        </div>

        {/* Preview Body */}
        <div className="flex-1 overflow-x-auto p-4 select-text break-words sm:p-6 lg:overflow-y-auto">
          <div className="max-w-2xl mx-auto space-y-6">
            
            {/* Title Render */}
            <div className="space-y-3 pb-5 border-b border-ts-hairline">
              <h1 className="text-2xl font-bold tracking-tight text-ts-ink">
                {title || (language === 'zh' ? '文章标题预览' : 'Post Title Preview')}
              </h1>
              {parsedTags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {parsedTags.map(tag => (
                    <span 
                      key={tag}
                      className="liquid-glass-thin rounded-full px-2.5 py-0.5 text-xs text-ts-body"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div 
              className="blog-content max-w-none space-y-4 text-left text-sm leading-relaxed text-ts-ink [&_a]:text-ts-ink [&_a]:underline [&_a]:decoration-ts-primary-ink [&_a]:underline-offset-2
                [&_h1]:text-lg [&_h1]:font-bold [&_h1]:text-ts-ink [&_h1]:mt-6 [&_h1]:mb-2 [&_h1]:border-b [&_h1]:border-ts-hairline [&_h1]:pb-1.5
                [&_h2]:text-base [&_h2]:font-bold [&_h2]:text-ts-ink [&_h2]:mt-5 [&_h2]:mb-2
                [&_h3]:text-sm [&_h3]:font-bold [&_h3]:text-ts-ink [&_h3]:mt-3 [&_h3]:mb-1
                [&_p]:mb-3
                [&_ul]:list-disc [&_ul]:pl-4 [&_ul]:mb-3 [&_ul]:space-y-1
                [&_ol]:list-decimal [&_ol]:pl-4 [&_ol]:mb-3 [&_ol]:space-y-1
                [&_blockquote]:border-l-4 [&_blockquote]:border-ts-primary [&_blockquote]:pl-3 [&_blockquote]:italic [&_blockquote]:text-ts-body [&_blockquote]:my-3
                [&_pre]:bg-ts-surface-elevated [&_pre]:p-3 [&_pre]:rounded-lg [&_pre]:overflow-x-auto [&_pre]:my-3 [&_pre]:font-mono [&_pre]:text-xs [&_pre]:border [&_pre]:border-ts-hairline
                [&_code]:font-mono [&_code]:bg-ts-surface-elevated [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded [&_code]:text-ts-ink"
              dangerouslySetInnerHTML={{ __html: previewHtml }}
            />
          </div>
        </div>
      </div>
      </div>
    </div>
  );
};
