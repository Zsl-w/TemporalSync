import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Plus,
  Trash2,
  Loader2,
  Upload,
  ImagePlus,
  Search,
  LogOut,
  Lock,
  Eye,
  Check,
  CircleAlert,
  RefreshCw,
  X,
} from 'lucide-react';
import { m, useReducedMotion } from 'motion/react';
import { cardRiseProps } from '../lib/motion';
import { cn } from '../lib/utils';
import { useSettings } from '../context/SettingsContext';
import {
  invalidateBlogCache,
  usePosts,
  type BlogPostSummary,
} from '../hooks/usePosts';
import {
  BlogApiError,
  createBlogPost,
  deleteBlogPost,
  fetchBlogPost,
  getBlogAdminAuth,
  loginBlogAdmin,
  logoutBlogAdmin,
  updateBlogPost,
  uploadBlogImage,
} from '../services/blogService';
import { formatViewCount, parseStoredPosts } from '../lib/blogPosts';
import { parseMarkdownFile } from '../lib/frontmatter';
import { extractSafeCoverUrl, formatDate, getReadTime, markdownToPlainText, renderSafeMarkdown } from '../lib/markdown';

type Editor = {
  id: string | null;
  title: string;
  summary: string;
  tags: string;
  content: string;
  createdAt: string;
};

type Status = { kind: 'success' | 'warning' | 'error'; message: string };
const emptyEditor: Editor = { id: null, title: '', summary: '', tags: '', content: '', createdAt: '' };
const statusAccents = {
  success: 'border-s-ts-success',
  warning: 'border-s-ts-warning',
  error: 'border-s-ts-error',
};
const statusPanel = 'flex shrink-0 items-center justify-between gap-3 rounded-xl border-s-4 px-4 py-2 text-sm text-ts-ink';
const localPostsKey = 'ts-local-blogs';
const draftStorageKey = 'ts-admin-draft:edgeone';
const maxImageBytes = 4 * 1024 * 1024;
const allowedImageTypes = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
]);
const existingImagePattern = /!\[[^\]]*\]\([^)]+\)|<img\b[^>]*>/i;

function uniqueTags(tags: string[]) {
  return [...new Set(tags.map(tag => tag.trim()).filter(Boolean))];
}

function shouldFallbackToLocal(err: unknown): boolean {
  if (err instanceof BlogApiError) {
    return err.status >= 500;
  }
  return true;
}

function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.trim() ? err.message : fallback;
}

function isEditor(value: unknown): value is Editor {
  if (!value || typeof value !== 'object') return false;
  const draft = value as Partial<Editor>;
  return (draft.id === null || (typeof draft.id === 'string' && draft.id.trim() !== ''))
    && typeof draft.title === 'string' && typeof draft.summary === 'string'
    && typeof draft.tags === 'string' && typeof draft.content === 'string'
    && typeof draft.createdAt === 'string';
}

function sanitizeImageAlt(filename: string): string {
  const withoutExt = filename.replace(/\.[^.]+$/, '');
  const cleaned = withoutExt.replace(/[\[\]()\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned || 'image';
}

function insertImageMarkdown(
  content: string,
  markdownImage: string,
  cursorStart: number,
  cursorEnd: number,
): string {
  if (!existingImagePattern.test(content)) {
    const trimmed = content.trimStart();
    return trimmed ? `${markdownImage}\n\n${trimmed}` : `${markdownImage}\n\n`;
  }
  const safeStart = Math.max(0, Math.min(cursorStart, content.length));
  const safeEnd = Math.max(safeStart, Math.min(cursorEnd, content.length));
  const before = content.slice(0, safeStart);
  const after = content.slice(safeEnd);
  const prefix = before.length === 0 || before.endsWith('\n') ? '' : '\n';
  const suffix = after.length === 0 || after.startsWith('\n') ? '' : '\n';
  return `${before}${prefix}${markdownImage}${suffix}${after}`;
}

export const AdminPage = () => {
  const reduceMotion = useReducedMotion();
  const { language } = useSettings();
  const zh = language === 'zh';
  const [authenticated, setAuthenticated] = useState(false);
  const [authConfigured, setAuthConfigured] = useState<boolean | null>(null);
  const [passcode, setPasscode] = useState('');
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
  const [uploadingImage, setUploadingImage] = useState(false);
  const [loadingPostId, setLoadingPostId] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<'edit' | 'preview'>('edit');
  const [status, setStatus] = useState<Status | null>(null);
  const [storageWarning, setStorageWarning] = useState(false);
  const [recovered, setRecovered] = useState(false);
  const toastTimer = useRef<number | null>(null);
  const toastActive = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const contentTextareaRef = useRef<HTMLTextAreaElement>(null);
  const hasStoredDraft = useRef(false);
  const postRequestSeq = useRef(0);
  const draftKey = authenticated ? draftStorageKey : null;
  const busy = saving || uploadingImage;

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
      postRequestSeq.current += 1;
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
      toastTimer.current = null;
    };
  }, []);

  const activateSession = useCallback(() => {
    setEditor(emptyEditor);
    setSavedEditor(emptyEditor);
    setRecovered(false);
    setStorageWarning(false);
    setMobileTab('edit');
    hasStoredDraft.current = false;
    try {
      const raw = localStorage.getItem(draftStorageKey);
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
    setAuthenticated(true);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const checkSession = async () => {
      try {
        const session = await getBlogAdminAuth();
        if (cancelled) return;
        setAuthConfigured(session.configured);
        if (session.authenticated) activateSession();
      } catch {
        if (!cancelled) {
          setAuthenticated(false);
          setAuthConfigured(null);
        }
      } finally {
        if (!cancelled) setAuthChecking(false);
      }
    };
    void checkSession();
    return () => { cancelled = true; };
  }, [activateSession]);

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
    if (!isDirty || !storageWarning) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty, storageWarning]);

  useEffect(() => {
    if (authenticated) void fetchPosts({ fresh: true });
  }, [authenticated, fetchPosts]);

  const handleSessionExpired = useCallback(() => {
    try {
      if (isDirty) {
        localStorage.setItem(draftStorageKey, JSON.stringify({ editor, baseline: savedEditor }));
        hasStoredDraft.current = true;
      }
    } catch {
      setStorageWarning(true);
    }
    postRequestSeq.current += 1;
    setLoadingPostId(null);
    dismissStatus();
    setAuthError(zh ? '登录已过期，请重新输入口令。草稿已保留在本地。' : 'Session expired. Please sign in again. Your draft is saved locally.');
    setAuthenticated(false);
  }, [editor, savedEditor, isDirty, zh]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || authConfigured === false) return;
    setSaving(true);
    setAuthError('');
    try {
      await loginBlogAdmin(passcode);
      setPasscode('');
      setAuthConfigured(true);
      activateSession();
    } catch (err: unknown) {
      if (err instanceof BlogApiError && err.status === 503) {
        setAuthConfigured(false);
      }
      const fallback = zh ? '口令错误或无法解锁控制台' : 'Invalid passcode or unable to unlock console';
      setAuthError(err instanceof Error ? err.message : fallback);
    } finally {
      setSaving(false);
    }
  };

  const handleLogout = async () => {
    if (busy) return;
    setSaving(true);
    try {
      await logoutBlogAdmin();
      postRequestSeq.current += 1;
      setLoadingPostId(null);
      dismissStatus();
      setAuthenticated(false);
      setPasscode('');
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

  const handleSelectPost = async (postSummary: BlogPostSummary) => {
    if (busy || postSummary.id === activePostId || !confirmDiscard()) return;

    const requestId = ++postRequestSeq.current;
    if (postSummary.id.startsWith('local_')) {
      setLoadingPostId(null);
      try {
        const localPost = parseStoredPosts(localStorage.getItem(localPostsKey))
          .find((item) => item.id === postSummary.id);
        if (!localPost) {
          showStatus('error', zh ? '未找到该本地文章。' : 'Local post could not be found.');
          return;
        }
        loadEditor({
          id: localPost.id,
          title: localPost.title,
          summary: localPost.summary,
          tags: uniqueTags(localPost.tags).join(', '),
          content: localPost.content,
          createdAt: localPost.createdAt,
        });
      } catch {
        setStorageWarning(true);
        showStatus('error', zh ? '读取本地文章失败。' : 'Could not read the local post.');
      }
      return;
    }

    setLoadingPostId(postSummary.id);
    try {
      const fullPost = await fetchBlogPost(postSummary.id, { fresh: true });
      if (postRequestSeq.current !== requestId) return;
      loadEditor({
        id: fullPost.id,
        title: fullPost.title,
        summary: fullPost.summary,
        tags: uniqueTags(fullPost.tags).join(', '),
        content: fullPost.content,
        createdAt: fullPost.createdAt,
      });
    } catch (err: unknown) {
      if (postRequestSeq.current !== requestId) return;
      if (err instanceof BlogApiError && err.status === 401) {
        handleSessionExpired();
      } else {
        showStatus('error', getErrorMessage(err, zh ? '无法加载文章内容。' : 'Could not load post content.'));
      }
    } finally {
      if (postRequestSeq.current === requestId) {
        setLoadingPostId(null);
      }
    }
  };

  const handleNewPost = () => {
    if (busy || !confirmDiscard()) return;
    postRequestSeq.current += 1;
    setLoadingPostId(null);
    loadEditor(emptyEditor);
  };

  const handleImportClick = () => {
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || busy || !confirmDiscard()) return;

    setSaving(true);
    try {
      const parsed = parseMarkdownFile(file.name, await file.text());
      postRequestSeq.current += 1;
      setLoadingPostId(null);
      setRecovered(false);
      setEditor({
        id: null,
        title: parsed.title,
        summary: parsed.summary,
        tags: uniqueTags(parsed.tags).join(', '),
        content: parsed.content,
        createdAt: '',
      });
    } catch {
      showStatus('error', zh ? '无法读取 Markdown 文件。' : 'Could not read the Markdown file.');
    } finally {
      setSaving(false);
    }
  };

  const handleImageUploadClick = () => {
    if (imageInputRef.current) {
      imageInputRef.current.value = '';
      imageInputRef.current.click();
    }
  };

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || busy || loadingPostId) return;

    if (!allowedImageTypes.has(file.type.toLowerCase())) {
      showStatus(
        'error',
        zh
          ? '仅支持 PNG、JPEG、WebP、GIF 或 AVIF 图片格式。'
          : 'Only PNG, JPEG, WebP, GIF, or AVIF images are supported.',
      );
      return;
    }

    if (file.size > maxImageBytes) {
      showStatus(
        'error',
        zh ? '图片大小不能超过 4 MB。' : 'Image size must be 4 MB or smaller.',
      );
      return;
    }

    const textarea = contentTextareaRef.current;
    const cursorStart = textarea?.selectionStart ?? content.length;
    const cursorEnd = textarea?.selectionEnd ?? content.length;

    setUploadingImage(true);
    try {
      const uploaded = await uploadBlogImage(file);
      const alt = sanitizeImageAlt(file.name);
      const markdownImage = `![${alt}](${uploaded.url})`;
      setEditor(current => ({
        ...current,
        content: insertImageMarkdown(current.content, markdownImage, cursorStart, cursorEnd),
      }));
      showStatus(
        'success',
        zh ? '图片已上传到 EdgeOne 并插入正文。' : 'Image uploaded to EdgeOne and inserted.',
      );
    } catch (err: unknown) {
      if (err instanceof BlogApiError && err.status === 401) {
        handleSessionExpired();
      } else {
        showStatus(
          'error',
          getErrorMessage(err, zh ? '图片上传失败，请重试。' : 'Image upload failed. Please try again.'),
        );
      }
    } finally {
      setUploadingImage(false);
    }
  };

  const handleSavePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || loadingPostId || !authenticated) return;
    if (!title.trim() || !content.trim()) {
      showStatus('error', zh ? '请填写标题和正文。' : 'Enter a title and post content.');
      return;
    }

    setSaving(true);
    const updatedAt = new Date().toISOString();
    const wasLocal = activePostId?.startsWith('local_') ?? false;
    const savedDate = createdAt || updatedAt;
    const plainSummary = markdownToPlainText(content).replace(/\s+/g, ' ').trim();
    const fallbackSummary = plainSummary.length > 120
      ? `${plainSummary.slice(0, 120).trimEnd()}...`
      : plainSummary;
    const postInput = {
      title: title.trim(),
      summary: summary.trim() || fallbackSummary,
      tags: parsedTags,
      content,
      createdAt: savedDate,
      userName: 'Admin',
    };

    try {
      let id: string;
      let savedLocally = false;
      if (activePostId && !wasLocal) {
        const updated = await updateBlogPost(activePostId, postInput);
        id = updated.id;
      } else {
        try {
          const inserted = await createBlogPost(postInput);
          id = inserted.id;
        } catch (err: unknown) {
          if (!shouldFallbackToLocal(err)) {
            throw err;
          }
          id = activePostId ?? `local_${crypto.randomUUID()}`;
          try {
            const localPosts = parseStoredPosts(localStorage.getItem(localPostsKey));
            const localPost = {
              ...postInput,
              id,
              userId: 'local-admin',
              coverUrl: null,
              readTime: getReadTime(content, false),
              updatedAt,
            };
            localStorage.setItem(
              localPostsKey,
              JSON.stringify([localPost, ...localPosts.filter(post => post.id !== id)]),
            );
            savedLocally = true;
          } catch {
            setStorageWarning(true);
            throw new Error(zh ? '本地保存失败，编辑内容已保留。' : 'Local fallback could not be written.');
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

      loadEditor({
        id,
        title: postInput.title,
        summary: postInput.summary,
        tags: parsedTags.join(', '),
        content,
        createdAt: savedDate,
      });
      invalidateBlogCache(id);
      if (wasLocal && !savedLocally && activePostId) {
        invalidateBlogCache(activePostId);
      }

      if (savedLocally) {
        showStatus(
          'warning',
          zh ? '文章仅保存在此浏览器，尚未发布到 EdgeOne。' : 'Saved in this browser only. Not yet published to EdgeOne.',
        );
      } else if (activePostId && !wasLocal) {
        showStatus('success', zh ? 'EdgeOne 云端文章已更新。' : 'EdgeOne post updated.');
      } else {
        showStatus('success', zh ? '文章已发布到 EdgeOne。' : 'Post published to EdgeOne.');
      }
      await fetchPosts({ fresh: true });
    } catch (err: unknown) {
      if (err instanceof BlogApiError && err.status === 401) {
        handleSessionExpired();
        return;
      }
      const fallback = activePostId && !wasLocal
        ? (zh ? 'EdgeOne 更新失败，编辑内容已保留。' : 'EdgeOne update failed. Your edits are still open.')
        : (zh ? '发布失败，编辑内容已保留。' : 'Publish failed. Your edits are still open.');
      showStatus('error', getErrorMessage(err, fallback));
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePost = async (id: string) => {
    if (busy || (loadingPostId !== null && loadingPostId !== id) || (activePostId === id && !confirmDiscard())) return;
    if (!window.confirm(zh ? '确定要删除这篇文章吗？此操作无法撤销。' : 'Delete this post permanently?')) return;

    if (loadingPostId === id) {
      postRequestSeq.current += 1;
      setLoadingPostId(null);
    }

    setSaving(true);
    const isLocal = id.startsWith('local_');
    try {
      if (isLocal) {
        try {
          const localPosts = parseStoredPosts(localStorage.getItem(localPostsKey));
          localStorage.setItem(localPostsKey, JSON.stringify(localPosts.filter(post => post.id !== id)));
        } catch {
          setStorageWarning(true);
          throw new Error(zh ? '无法删除本地文章。' : 'Local post could not be deleted.');
        }
      } else {
        await deleteBlogPost(id);
      }

      if (activePostId === id) {
        postRequestSeq.current += 1;
        setLoadingPostId(null);
        loadEditor(emptyEditor);
      }
      invalidateBlogCache(id);
      showStatus(
        'success',
        isLocal
          ? (zh ? '本地文章已删除。' : 'Local post deleted.')
          : (zh ? 'EdgeOne 云端文章已删除。' : 'EdgeOne post deleted.'),
      );
      await fetchPosts({ fresh: true });
    } catch (err: unknown) {
      if (err instanceof BlogApiError && err.status === 401) {
        handleSessionExpired();
        return;
      }
      showStatus('error', getErrorMessage(err, zh ? '删除文章失败，请重试。' : 'Could not delete the post. Please try again.'));
    } finally {
      setSaving(false);
    }
  };

  // Filter posts
  const filteredPosts = useMemo(() => {
    if (!searchQuery.trim()) return posts;
    const q = searchQuery.toLowerCase().trim();
    return posts.filter(p =>
      p.title.toLowerCase().includes(q)
      || p.summary.toLowerCase().includes(q)
      || p.tags.some(t => t.toLowerCase().includes(q)),
    );
  }, [posts, searchQuery]);

  const previewCover = useMemo(() => extractSafeCoverUrl(content), [content]);
  const previewHtml = useMemo(
    () => renderSafeMarkdown(content, {
      stripFirstImage: Boolean(previewCover),
      stripCoverUrl: previewCover,
      cleanCodeFences: true,
    }),
    [content, previewCover],
  );
  const readTime = useMemo(() => getReadTime(content, zh), [content, zh]);

  if (authChecking) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center min-h-[calc(100vh-4rem)] bg-transparent px-6">
        <Loader2 size={32} className="animate-spin text-ts-primary-ink" />
      </div>
    );
  }

  // === PASSCODE UNLOCK UI ===
  if (!authenticated) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center min-h-[calc(100vh-4rem)] px-4 py-8 sm:px-6">
        <m.form
          {...cardRiseProps(reduceMotion, 0)}
          onSubmit={handleLogin}
          className="liquid-card liquid-glass-thick w-full max-w-sm space-y-6 rounded-3xl p-6 text-left sm:p-8"
        >
          <div className="space-y-2 text-center">
            <div className="liquid-glass-thin mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl text-ts-primary-ink">
              <Lock size={23} strokeWidth={1.75} aria-hidden="true" />
            </div>
            <h1 className="text-2xl font-semibold tracking-tight text-ts-ink">
              {zh ? '管理员后台' : 'Admin Console'}
            </h1>
            <p className="text-xs text-ts-muted">
              {zh ? '输入管理员口令以管理 EdgeOne 博客' : 'Enter the admin passcode to manage EdgeOne posts'}
            </p>
          </div>

          {authConfigured === false && (
            <div role="alert" className={cn('liquid-glass-thin items-start', statusPanel, statusAccents.warning)}>
              <CircleAlert aria-hidden="true" size={16} className="mt-0.5 shrink-0 text-amber-800 dark:text-amber-200" />
              <span className="min-w-0 flex-1 break-words text-xs leading-relaxed">
                {zh
                  ? '服务端尚未配置 BLOG_ADMIN_PASSCODE 环境变量，请配置后再解锁控制台。'
                  : 'Server BLOG_ADMIN_PASSCODE is not configured yet. Set it on the server before unlocking.'}
              </span>
            </div>
          )}

          <div className="space-y-1">
            <input
              type="password"
              required
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              aria-label={zh ? '管理员口令' : 'Admin passcode'}
              autoComplete="current-password"
              placeholder={zh ? '管理员口令' : 'Admin passcode'}
              disabled={saving || authConfigured === false}
              className="liquid-input h-11 w-full rounded-xl px-4 text-base text-ts-ink placeholder:text-ts-muted disabled:opacity-50"
              autoFocus
            />
            {authError && (
              <p role="alert" className={cn('liquid-glass-thin mt-3 items-start', statusPanel, statusAccents.error)}>
                <CircleAlert aria-hidden="true" size={16} className="mt-0.5 shrink-0 text-red-800 dark:text-red-200" />
                <span className="min-w-0 flex-1 break-words">{authError}</span>
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={saving || authConfigured === false}
            className="liquid-btn-primary flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-full text-sm font-semibold disabled:opacity-50"
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : null}
            <span>{zh ? '解锁控制台' : 'Unlock Console'}</span>
          </button>
        </m.form>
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
      <m.header
        {...cardRiseProps(reduceMotion, 0, { distance: 14, duration: 0.36 })}
        className="liquid-glass flex shrink-0 items-center gap-2 rounded-2xl p-2.5 sm:px-3"
      >
        <button
          type="button"
          onClick={handleNewPost}
          disabled={busy}
          className="liquid-btn-primary mr-auto flex h-11 cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 text-sm font-semibold disabled:opacity-50"
        >
          <Plus size={14} />
          {zh ? '新建博客' : 'New Post'}
        </button>

        <button
          type="button"
          onClick={() => void fetchPosts({ fresh: true })}
          disabled={busy}
          aria-label={zh ? '刷新列表' : 'Refresh'}
          title={zh ? '刷新列表' : 'Refresh'}
          className="liquid-btn flex size-11 cursor-pointer items-center justify-center rounded-full text-ts-ink disabled:opacity-50"
        >
          <RefreshCw size={14} className={cn(postsLoading && 'animate-spin')} />
        </button>

        <button
          type="button"
          onClick={handleLogout}
          disabled={busy}
          aria-label={zh ? '退出登录' : 'Logout'}
          title={zh ? '退出登录' : 'Logout'}
          className="liquid-btn flex size-11 cursor-pointer items-center justify-center rounded-full text-ts-ink disabled:opacity-50"
        >
          <LogOut size={14} />
        </button>
      </m.header>

      <div className="flex flex-col gap-4 lg:min-h-0 lg:flex-1 lg:flex-row">
      {/* Post List */}
      <m.div
        {...cardRiseProps(reduceMotion, 1, { distance: 16 })}
        className="liquid-glass flex max-h-72 min-h-0 w-full flex-col overflow-hidden rounded-2xl lg:w-56 lg:max-h-none lg:shrink-0 xl:w-64"
      >
        {/* Search */}
        <div className="p-3 border-b border-ts-hairline relative">
          <Search className="pointer-events-none absolute left-6 top-1/2 z-10 -translate-y-1/2 text-ts-muted" size={14} />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label={zh ? '搜索博客' : 'Search posts'}
            className="liquid-input h-10 w-full rounded-full pr-3 pl-9 text-base text-ts-ink placeholder:text-ts-muted lg:text-sm"
            placeholder={zh ? '搜索博客...' : 'Search...'}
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
              {zh ? '无博客内容' : 'Empty List'}
            </div>
          ) : (
            filteredPosts.map(p => {
              const isActive = p.id === activePostId;
              const isLoadingItem = loadingPostId === p.id;
              return (
                <div
                  key={p.id}
                  className={cn(
                    'flex items-start justify-between gap-2 rounded-xl border p-3 text-left transition-colors',
                    isActive
                      ? 'liquid-glass-thin border-ts-primary-ink/60 ring-1 ring-inset ring-ts-primary-ink/25'
                      : 'border-transparent hover:border-ts-hairline hover:bg-ts-surface-elevated/60',
                  )}
                >
                  <button
                    type="button"
                    disabled={busy}
                    aria-current={isActive ? 'true' : undefined}
                    onClick={() => void handleSelectPost(p)}
                    className="min-w-0 flex-1 cursor-pointer space-y-1 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ts-primary disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <h4 className="flex items-center gap-1.5 text-sm leading-tight font-semibold text-ts-ink">
                      <span className="line-clamp-1 flex-1">{p.title}</span>
                      {isLoadingItem && (
                        <Loader2 size={12} className="shrink-0 animate-spin text-ts-primary-ink" aria-label={zh ? '加载中' : 'Loading'} />
                      )}
                    </h4>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-ts-muted">
                      <span>{formatDate(p.createdAt, language)}</span>
                      {typeof p.views === 'number' && !p.id.startsWith('local_') && (
                        <span
                          className="inline-flex items-center gap-0.5 tabular-nums"
                          aria-label={`${p.views} views`}
                        >
                          <Eye size={11} aria-hidden="true" />
                          <span>{formatViewCount(p.views)}</span>
                        </span>
                      )}
                      {p.tags.length > 0 && (
                        <span className="liquid-glass-thin max-w-full truncate rounded-full px-2 py-0.5 text-ts-body">{p.tags[0]}</span>
                      )}
                      {p.id.startsWith('local_') && (
                        <span className="liquid-glass-thin rounded-full px-2 py-0.5 text-ts-ink">{zh ? '本地' : 'Local'}</span>
                      )}
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={busy || (loadingPostId !== null && loadingPostId !== p.id)}
                    onClick={() => void handleDeletePost(p.id)}
                    className="liquid-btn flex size-8 min-h-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-red-800 hover:bg-red-700/10 dark:text-red-200 dark:hover:bg-red-400/15 disabled:opacity-50"
                    aria-label={zh ? `删除文章：${p.title}` : `Delete ${p.title}`}
                    title={zh ? '删除文章' : 'Delete'}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </m.div>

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

      <m.div
        {...cardRiseProps(reduceMotion, 2, { distance: 16 })}
        className={cn('liquid-glass-thick flex-1 min-w-0 flex-col overflow-hidden rounded-2xl lg:min-h-0',
          mobileTab === 'edit' ? 'flex' : 'hidden lg:flex')}
      >
        <form onSubmit={handleSavePost} className="flex-1 flex flex-col lg:min-h-0">

          {/* Form Header */}
          <div className="liquid-glass-thin flex min-h-16 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-ts-hairline px-4 py-3">
            <h2 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ts-ink">
              <span>{activePostId ? (zh ? '编辑文章' : 'Edit Post') : (zh ? '撰写新文章' : 'New Post')}</span>
              {loadingPostId && (
                <Loader2 size={13} className="animate-spin text-ts-primary-ink" aria-label={zh ? '正在读取文章' : 'Loading post'} />
              )}
              {isDirty && <span className="liquid-glass-thin rounded-full border-s-2 border-s-ts-warning px-2 py-0.5 text-xs text-ts-ink">{zh ? '未保存' : 'Unsaved'}</span>}
            </h2>

            <div className="flex flex-wrap items-center gap-2">
              {/* Image Upload button */}
              <button
                type="button"
                onClick={handleImageUploadClick}
                disabled={busy || Boolean(loadingPostId)}
                className="liquid-btn flex h-11 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-ts-ink disabled:opacity-50"
              >
                {uploadingImage ? <Loader2 size={12} className="animate-spin" /> : <ImagePlus size={12} />}
                <span>{uploadingImage ? (zh ? '上传中...' : 'Uploading...') : (zh ? '上传图片' : 'Upload Image')}</span>
              </button>

              {/* MD Import button */}
              <button
                type="button"
                onClick={handleImportClick}
                disabled={busy || Boolean(loadingPostId)}
                className="liquid-btn flex h-11 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-ts-ink disabled:opacity-50"
              >
                <Upload size={12} />
                <span>{zh ? '导入 MD' : 'Import MD'}</span>
              </button>

              {/* Publish button */}
              <button
                type="submit"
                disabled={busy || Boolean(loadingPostId)}
                className="liquid-btn-primary flex h-11 cursor-pointer items-center gap-1.5 rounded-full px-4 text-xs font-semibold disabled:opacity-50"
              >
                {saving ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                <span>{activePostId && !activePostId.startsWith('local_') ? (zh ? '更新' : 'Save') : (zh ? '发布' : 'Publish')}</span>
              </button>
            </div>
          </div>

          {/* Form Fields container */}
          <fieldset disabled={busy || Boolean(loadingPostId)} className="min-w-0 flex-1 p-4 space-y-4 lg:overflow-y-auto scrollbar-thin">
            {/* Title */}
            <div className="space-y-1.5">
              <label htmlFor="admin-title" className="block text-xs font-medium text-ts-body">{zh ? '文章标题' : 'Post Title'}</label>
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
                <label htmlFor="admin-tags" className="block text-xs font-medium text-ts-body">{zh ? '标签 (逗号隔开)' : 'Tags (comma separated)'}</label>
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
                <label htmlFor="admin-summary" className="block text-xs font-medium text-ts-body">{zh ? '博客摘要 (一行)' : 'Summary Description'}</label>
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
              <label htmlFor="admin-content" className="block text-xs font-medium text-ts-body">{zh ? '正文内容 (支持 Markdown)' : 'Content (Markdown)'}</label>
              <textarea
                ref={contentTextareaRef}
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
        <input
          type="file"
          ref={imageInputRef}
          onChange={handleImageFileChange}
          accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
          className="hidden"
        />
      </m.div>

      {/* 3. RIGHT PANEL: Live Preview */}
      <m.div
        {...cardRiseProps(reduceMotion, 3, { distance: 16 })}
        className={cn('liquid-glass-thick min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl',
          mobileTab === 'preview' ? 'flex' : 'hidden lg:flex')}
      >
        {/* Preview Header */}
        <div className="liquid-glass-thin flex min-h-16 shrink-0 items-center justify-between gap-2 border-b border-ts-hairline px-4 py-3">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-ts-ink">
            <Eye size={12} />
            <span>{zh ? '实时效果预览' : 'Live Preview'}</span>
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
                {title || (zh ? '文章标题预览' : 'Post Title Preview')}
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

            {previewCover && (
              <div className="overflow-hidden rounded-[22px] border border-ts-hairline/70 shadow-md">
                <img src={previewCover} alt="" decoding="async" className="max-h-[420px] w-full object-cover" />
              </div>
            )}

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
      </m.div>
      </div>
    </div>
  );
};
