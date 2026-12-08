import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  Badge,
  Banner,
  Button,
  Dialog,
  DropdownMenu,
  Input,
  InputArea,
  LayerCard,
  Loader,
  Select,
  Switch,
  Tabs,
  TagInput,
} from "@cloudflare/kumo";
import {
  ArrowLeft,
  ArrowSquareOut,
  CalendarBlank,
  ClockCounterClockwise,
  Copy,
  DotsThreeVertical,
  FloppyDisk,
  Image as ImageIcon,
  Trash,
  WarningCircle,
} from "@phosphor-icons/react";
import { marked } from "marked";
import { PageHeader } from "../components/PageHeader";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useToast } from "../components/useToast";
import { api, ApiError } from "../lib/api";
import { formatDateTime, formatNumber } from "../lib/format";
import type { Category, Post } from "../lib/types";

interface EditorForm {
  title: string;
  slug: string;
  content_md: string;
  excerpt: string;
  cover_image: string;
  status: "draft" | "published" | "scheduled";
  category_id: number | null;
  tags: string[];
  featured: boolean;
  allow_comments: boolean;
  published_at: string | null;
  seo_title: string;
  seo_description: string;
  seo_keywords: string;
  canonical_url: string;
  og_image: string;
}

const EMPTY_FORM: EditorForm = {
  title: "",
  slug: "",
  content_md: "",
  excerpt: "",
  cover_image: "",
  status: "draft",
  category_id: null,
  tags: [],
  featured: false,
  allow_comments: true,
  published_at: null,
  seo_title: "",
  seo_description: "",
  seo_keywords: "",
  canonical_url: "",
  og_image: "",
};

function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

const STATUS_ITEMS: Record<string, string> = {
  draft: "草稿",
  published: "已发布",
  scheduled: "定时发布",
};

/**
 * Autosave uploads the whole body every 2.5s; on very long articles that is
 * wasted bandwidth and Worker CPU. Past the limit the editor switches to manual
 * saving and says so, instead of silently hammering the API.
 */
const AUTOSAVE_MAX_CHARS = 120_000;
/** Advisory threshold: server-side Markdown rendering grows with body size. */
const LARGE_DOC_CHARS = 30_000;

const PREVIEW_CSS = `
  body { font-family: ui-sans-serif, -apple-system, "PingFang SC", sans-serif; font-size: 15px; line-height: 1.75; color: #1f2328; padding: 24px 30px; margin: 0; }
  h1,h2,h3 { line-height: 1.3; margin: 1.4em 0 .5em; }
  h1:first-child,h2:first-child { margin-top: 0; }
  p,ul,ol { margin: 0 0 1em; } blockquote { border-left: 3px solid #f6821f; margin: 1em 0; padding-left: 1em; color: #57606a; }
  pre { background: #0d1117; color: #e6edf3; padding: 14px; border-radius: 8px; overflow: auto; font-size: 12.5px; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .9em; }
  :not(pre) > code { background: #f0f1f3; padding: 2px 5px; border-radius: 4px; }
  img { max-width: 100%; border-radius: 8px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th,td { border: 1px solid #d8dee4; padding: 7px 9px; text-align: left; }
  a { color: #b45309; }
`;

export function ContentEditorPage({ type }: { type: "post" | "page" }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const isNew = !id;
  const [form, setForm] = useState<EditorForm>(EMPTY_FORM);
  const [post, setPost] = useState<Post | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [tab, setTab] = useState("write");
  const [error, setError] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [revisionsOpen, setRevisionsOpen] = useState(false);
  const [revisions, setRevisions] = useState<{ id: number; title: string; created_at: string; author_name: string | null }[]>([]);
  const [revisionBusy, setRevisionBusy] = useState(false);
  const dirtyRef = useRef(false);
  const savingRef = useRef(false);
  /**
   * Counts user edits so a save that resolves after further typing does not
   * clear the dirty flag: those newer edits would never be autosaved and the
   * beforeunload guard would stay silent, losing them on navigation.
   */
  const editSeqRef = useRef(0);

  const base = type === "page" ? "/pages" : "/posts";
  const categoryItems = useMemo(() => {
    const map: Record<string, string> = { "0": "未分类" };
    for (const category of categories) map[String(category.id)] = category.name;
    return map;
  }, [categories]);

  const previewHtml = useMemo(() => {
    // Parsing the whole article on every keystroke is wasted work while the
    // editor is on the write tab, so it only runs when the preview is visible.
    if (tab !== "preview") return "";
    const body = marked.parse(form.content_md || "") as string;
    return `<!doctype html><html><head><meta charset="utf-8"><style>${PREVIEW_CSS}</style></head><body>${body}</body></html>`;
  }, [form.content_md, tab]);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError("");
    try {
      const data = await api<Post>(`/admin/posts/${id}`);
      setPost(data);
      setForm({
        title: data.title,
        slug: data.slug,
        content_md: data.content_md ?? "",
        excerpt: data.excerpt,
        cover_image: data.cover_image,
        status: data.status === "trash" ? "draft" : (data.status as EditorForm["status"]),
        category_id: data.category_id,
        tags: data.tags.map((tag) => tag.name),
        featured: data.featured === 1,
        allow_comments: data.allow_comments === 1,
        published_at: data.published_at,
        seo_title: data.seo_title ?? "",
        seo_description: data.seo_description ?? "",
        seo_keywords: data.seo_keywords ?? "",
        canonical_url: data.canonical_url ?? "",
        og_image: data.og_image ?? "",
      });
      setSavedAt(data.updated_at);
      setDirty(false);
      dirtyRef.current = false;
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "加载内容失败。");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    api<Category[]>("/admin/categories").then(setCategories).catch(() => setCategories([]));
  }, []);

  const patch = useCallback((partial: Partial<EditorForm>) => {
    setForm((current) => ({ ...current, ...partial }));
    editSeqRef.current += 1;
    setDirty(true);
    dirtyRef.current = true;
  }, []);

  const payload = useCallback(
    (statusOverride?: EditorForm["status"]) => ({
      type,
      title: form.title,
      slug: form.slug,
      content_md: form.content_md,
      excerpt: form.excerpt,
      cover_image: form.cover_image,
      status: statusOverride ?? form.status,
      category_id: form.category_id,
      tags: form.tags,
      featured: form.featured,
      allow_comments: form.allow_comments,
      published_at: form.status === "scheduled" || form.status === "published" ? form.published_at : form.published_at,
      seo_title: form.seo_title,
      seo_description: form.seo_description,
      seo_keywords: form.seo_keywords,
      canonical_url: form.canonical_url,
      og_image: form.og_image,
      template: type === "page" ? "page" : "post",
    }),
    [form, type],
  );

  const save = useCallback(
    async (statusOverride?: EditorForm["status"], silent = false) => {
      if (!form.title.trim()) {
        toast("请先填写标题", "error");
        return;
      }
      if (form.status === "scheduled" && !form.published_at) {
        toast("定时发布需要设置发布时间", "error");
        return;
      }
      setSaving(true);
      savingRef.current = true;
      const editSeq = editSeqRef.current;
      try {
        const body = payload(statusOverride);
        if (id) {
          // The response carries the final slug/status/url, so no second GET of
          // the whole article is needed after a save.
          const saved = await api<{ slug: string; status: string; updated_at: string; url?: string }>(
            `/admin/posts/${id}${silent ? "?autosave=1" : ""}`,
            { method: "PUT", body },
          );
          setPost((current) =>
            current
              ? {
                  ...current,
                  slug: saved.slug,
                  status: saved.status as Post["status"],
                  updated_at: saved.updated_at,
                  url: saved.url ?? current.url,
                }
              : current,
          );
        } else {
          const created = await api<{ id: number; slug: string }>("/admin/posts", { body });
          toast("内容已创建");
          navigate(`${base}/${created.id}`, { replace: true });
        }
        if (statusOverride) setForm((current) => ({ ...current, status: statusOverride }));
        // Only mark the editor clean when nothing changed while the request
        // was in flight; otherwise the autosave effect re-arms for the newer text.
        if (editSeqRef.current === editSeq) {
          setDirty(false);
          dirtyRef.current = false;
        }
        setSavedAt(new Date().toISOString());
        if (!silent) toast(statusOverride === "published" ? "已发布" : "已保存");
      } catch (cause) {
        toast(cause instanceof ApiError ? cause.message : "保存失败", "error");
      } finally {
        setSaving(false);
        savingRef.current = false;
      }
    },
    [form, id, payload, base, navigate, toast],
  );

  // Autosave for existing drafts / published posts, 2.5s after the last edit.
  useEffect(() => {
    if (!id || !dirty || saving || form.status === "scheduled") return;
    if (form.content_md.length > AUTOSAVE_MAX_CHARS) return;
    const timer = setTimeout(() => {
      if (!dirtyRef.current || savingRef.current) return;
      void save(undefined, true);
    }, 2500);
    return () => clearTimeout(timer);
  }, [dirty, form, id, save, saving]);

  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, []);

  async function openRevisions() {
    if (!id) return;
    setRevisionsOpen(true);
    setRevisionBusy(true);
    try {
      setRevisions(await api(`/admin/posts/${id}/revisions`));
    } catch {
      setRevisions([]);
    } finally {
      setRevisionBusy(false);
    }
  }

  async function restoreRevision(revisionId: number) {
    if (!id) return;
    try {
      const revision = await api<{ title: string; content_md: string }>(`/admin/posts/${id}/revisions/${revisionId}`);
      patch({ title: revision.title, content_md: revision.content_md });
      setRevisionsOpen(false);
      toast("已载入历史版本，保存后生效");
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "读取版本失败", "error");
    }
  }

  async function remove() {
    if (!id) return;
    try {
      await api(`/admin/posts/${id}`, { method: "DELETE" });
      toast("内容已删除");
      navigate(base);
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "删除失败", "error");
    }
  }

  // `post.url` comes from the API and follows the permalink pattern.
  const publishUrl = post ? (post.url ?? (type === "page" ? `/${post.slug}` : `/post/${post.slug}`)) : null;
  const previewUrl = id ? `/admin/preview/${id}` : null;

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-3 py-24 text-sm text-kumo-subtle">
        <Loader /> 加载内容…
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title="无法打开内容" />
        <p className="text-sm text-kumo-danger">{error}</p>
        <Button variant="secondary" onClick={() => navigate(base)}>
          返回列表
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={isNew ? (type === "page" ? "新建页面" : "新建文章") : "编辑内容"}
        description={
          <>
            {dirty ? "有未保存的修改" : savedAt ? `已保存 · ${formatDateTime(savedAt)}` : "尚未保存"}
            {post && <span className="ml-2 ep-mono text-[11px]">/{post.slug}</span>}
          </>
        }
        crumbs={[{ label: type === "page" ? "页面" : "文章", href: base }, { label: isNew ? "新建" : "编辑" }]}
        actions={
          <>
            <Button variant="ghost" icon={<ArrowLeft size={15} />} onClick={() => navigate(base)}>
              返回
            </Button>
            {previewUrl && (
              <Button
                variant="secondary"
                icon={<ArrowSquareOut size={15} />}
                onClick={() => window.open(previewUrl, "_blank")}
              >
                预览
              </Button>
            )}
            <Button variant="secondary" loading={saving} onClick={() => save()}>
              保存
            </Button>
            {form.status !== "published" && (
              <Button variant="primary" loading={saving} onClick={() => save("published")}>
                发布
              </Button>
            )}
            {form.status === "published" && (
              <Button variant="primary" loading={saving} onClick={() => save("published")}>
                更新
              </Button>
            )}
            {!isNew && (
              <DropdownMenu>
                <DropdownMenu.Trigger
                  render={
                    <Button
                      variant="secondary"
                      shape="square"
                      icon={<DotsThreeVertical size={16} />}
                      aria-label="更多操作"
                    />
                  }
                />
                <DropdownMenu.Content>
                  <DropdownMenu.Item icon={<ClockCounterClockwise size={14} />} onClick={openRevisions}>
                    版本记录
                  </DropdownMenu.Item>
                  <DropdownMenu.Item icon={<Copy size={14} />} onClick={() => navigator.clipboard.writeText(publishUrl ?? "")}>
                    复制链接
                  </DropdownMenu.Item>
                  <DropdownMenu.Separator />
                  <DropdownMenu.Item variant="danger" icon={<Trash size={14} />} onClick={() => setDeleteOpen(true)}>
                    删除内容
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu>
            )}
          </>
        }
      />

      {form.content_md.length > LARGE_DOC_CHARS && (
        <Banner
          variant="alert"
          icon={<WarningCircle size={18} />}
          title={`正文 ${formatNumber(form.content_md.length)} 字符，属于超长文章`}
          description={
            form.content_md.length > AUTOSAVE_MAX_CHARS
              ? "自动保存已关闭（避免每 2.5 秒上传整篇正文），请使用「保存」按钮手动保存。发布时服务端需要完整渲染 Markdown，免费计划可能超出 CPU 配额。"
              : "保存/发布会完整渲染 Markdown（免费计划 10ms CPU 上限，建议控制在约 3 万字符以内）；正文还会每 2.5 秒自动上传一次，长文建议改用「保存」按钮。"
          }
        />
      )}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_330px]">
        <div className="flex flex-col gap-4">
          <LayerCard className="p-5">
            <Input
              aria-label="标题"
              placeholder={type === "page" ? "页面标题" : "文章标题"}
              value={form.title}
              onChange={(event) => patch({ title: event.target.value })}
              className="w-full border-0 bg-transparent text-2xl font-semibold shadow-none"
            />
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Input
                label="URL Slug"
                placeholder="留空自动生成"
                value={form.slug}
                onChange={(event) => patch({ slug: event.target.value })}
                description={type === "page" ? "页面路径：/your-slug" : "文章路径：/post/your-slug"}
              />
              <Input
                label="摘要"
                placeholder="用于列表与 SEO 描述"
                value={form.excerpt}
                onChange={(event) => patch({ excerpt: event.target.value })}
              />
            </div>
            <div className="mt-4">
              <Tabs
                tabs={[
                  { value: "write", label: "Markdown" },
                  { value: "preview", label: "预览" },
                ]}
                value={tab}
                onValueChange={setTab}
                variant="underline"
                size="sm"
              />
            </div>
            {tab === "write" ? (
              <InputArea
                aria-label="正文 Markdown"
                value={form.content_md}
                onChange={(event) => patch({ content_md: event.target.value })}
                minRows={16}
                maxRows={46}
                autoResize
                placeholder={"开始写作…\n\n支持 Markdown：标题、列表、代码块、表格、引用与图片。"}
                className="mt-3 min-h-[440px] w-full font-mono text-[13px]"
              />
            ) : (
              <iframe
                title="Markdown 预览"
                sandbox=""
                srcDoc={previewHtml}
                className="mt-3 h-[560px] w-full rounded-lg border border-kumo-line bg-white"
              />
            )}
            <p className="mt-2 text-[11px] text-kumo-subtle">
              正文以 Markdown 保存，发布时在服务端安全渲染为 HTML。每 2.5 秒自动保存（草稿与已发布内容）。
            </p>
          </LayerCard>

          <LayerCard className="p-5">
            <h2 className="text-sm font-semibold text-kumo-strong">SEO 与社交</h2>
            <p className="mb-4 text-xs text-kumo-subtle">留空时自动使用标题、摘要与站点默认值。</p>
            <div className="grid gap-4">
              <Input
                label="SEO 标题"
                value={form.seo_title}
                onChange={(event) => patch({ seo_title: event.target.value })}
                placeholder={`${form.title || "文章标题"} · 站点名称`}
              />
              <InputArea
                label="Meta Description"
                value={form.seo_description}
                onChange={(event) => patch({ seo_description: event.target.value })}
                minRows={2}
                placeholder={form.excerpt || "用于搜索结果摘要"}
              />
              <div className="grid gap-4 sm:grid-cols-2">
                <Input
                  label="关键词"
                  value={form.seo_keywords}
                  onChange={(event) => patch({ seo_keywords: event.target.value })}
                  placeholder="用逗号分隔"
                />
                <Input
                  label="Canonical URL"
                  value={form.canonical_url}
                  onChange={(event) => patch({ canonical_url: event.target.value })}
                  placeholder="https://…（可选）"
                />
              </div>
              <Input
                label="社交分享图片"
                value={form.og_image}
                onChange={(event) => patch({ og_image: event.target.value })}
                placeholder="https://…/cover.jpg"
              />
            </div>
          </LayerCard>
        </div>

        <aside className="flex flex-col gap-4">
          <LayerCard className="p-4">
            <h2 className="mb-3 text-xs font-semibold tracking-wide text-kumo-subtle uppercase">发布</h2>
            <div className="flex flex-col gap-3">
              <Select
                label="状态"
                value={form.status}
                onValueChange={(value) => patch({ status: String(value) as EditorForm["status"] })}
                items={STATUS_ITEMS}
                className="w-full"
              />
              <div>
                <label className="mb-1 block text-xs font-medium text-kumo-default" htmlFor="publish-at">
                  发布时间
                </label>
                <input
                  id="publish-at"
                  type="datetime-local"
                  value={toLocalInput(form.published_at)}
                  onChange={(event) => patch({ published_at: fromLocalInput(event.target.value) })}
                  className="h-9 w-full rounded-md border border-kumo-line bg-kumo-control px-2.5 text-xs text-kumo-default outline-none focus:ring-2 focus:ring-kumo-focus"
                />
                <p className="mt-1 text-[11px] text-kumo-subtle">定时发布需要未来时间。</p>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-kumo-line pt-3">
                <span className="text-xs text-kumo-default">设为精选</span>
                <Switch checked={form.featured} onClick={() => patch({ featured: !form.featured })} aria-label="设为精选" />
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-kumo-default">允许评论</span>
                <Switch
                  checked={form.allow_comments}
                  onClick={() => patch({ allow_comments: !form.allow_comments })}
                  aria-label="允许评论"
                />
              </div>
              <div className="mt-1 flex items-center gap-2 text-[11px] text-kumo-subtle">
                {saving ? (
                  <>
                    <Loader size="sm" /> 保存中…
                  </>
                ) : dirty ? (
                  <>
                    <FloppyDisk size={13} /> 等待自动保存
                  </>
                ) : (
                  <>
                    <CalendarBlank size={13} /> {savedAt ? `已保存 ${formatDateTime(savedAt)}` : "未保存"}
                  </>
                )}
              </div>
            </div>
          </LayerCard>

          <LayerCard className="p-4">
            <h2 className="mb-3 text-xs font-semibold tracking-wide text-kumo-subtle uppercase">组织</h2>
            <div className="flex flex-col gap-3">
              {type === "post" && (
                <Select
                  label="分类"
                  value={String(form.category_id ?? 0)}
                  onValueChange={(value) =>
                    patch({ category_id: Number(value) > 0 ? Number(value) : null })
                  }
                  items={categoryItems}
                  className="w-full"
                />
              )}
              {type === "post" && (
                <TagInput
                  label="标签"
                  description="回车添加，最多 20 个"
                  value={form.tags}
                  onValueChange={(value) => patch({ tags: value })}
                  placeholder="添加标签"
                  maxValues={20}
                />
              )}
              <div className="flex items-center gap-2 text-[11px] text-kumo-subtle">
                <Badge variant="neutral">{formatNumber(form.content_md.length)} 字符</Badge>
                <Badge variant="neutral">{form.tags.length} 标签</Badge>
              </div>
            </div>
          </LayerCard>

          <LayerCard className="p-4">
            <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold tracking-wide text-kumo-subtle uppercase">
              <ImageIcon size={14} /> 特色图片
            </h2>
            {form.cover_image ? (
              <img
                src={form.cover_image}
                alt="封面预览"
                className="mb-2 h-32 w-full rounded-lg border border-kumo-line object-cover"
              />
            ) : (
              <div className="mb-2 grid h-24 place-items-center rounded-lg border border-dashed border-kumo-line text-[11px] text-kumo-subtle">
                粘贴图片 URL 或从媒体库复制
              </div>
            )}
            <Input
              aria-label="封面图片 URL"
              placeholder="https://…/cover.jpg"
              value={form.cover_image}
              onChange={(event) => patch({ cover_image: event.target.value })}
            />
          </LayerCard>
        </aside>
      </div>

      <Dialog.Root open={revisionsOpen} onOpenChange={setRevisionsOpen}>
        <Dialog size="lg" className="p-6">
          <Dialog.Title className="text-lg font-semibold text-kumo-strong">版本记录</Dialog.Title>
          <Dialog.Description className="mt-1 text-xs text-kumo-subtle">
            保留最近 20 个版本。载入版本后可继续编辑并保存。
          </Dialog.Description>
          <div className="mt-4 max-h-[420px] overflow-y-auto rounded-lg border border-kumo-line">
            {revisionBusy ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-kumo-subtle">
                <Loader size="sm" /> 加载中…
              </div>
            ) : revisions.length === 0 ? (
              <div className="py-10 text-center text-xs text-kumo-subtle">还没有历史版本。</div>
            ) : (
              revisions.map((revision) => (
                <button
                  key={revision.id}
                  type="button"
                  onClick={() => restoreRevision(revision.id)}
                  className="flex w-full items-center justify-between gap-3 border-b border-kumo-line px-4 py-3 text-left last:border-0 hover:bg-kumo-tint"
                >
                  <span>
                    <span className="block text-sm text-kumo-default">{revision.title}</span>
                    <span className="block text-[11px] text-kumo-subtle">
                      {formatDateTime(revision.created_at)} · {revision.author_name ?? "未知作者"}
                    </span>
                  </span>
                  <Badge variant="neutral">载入</Badge>
                </button>
              ))
            )}
          </div>
          <div className="mt-4 flex justify-end">
            <Button variant="secondary" onClick={() => setRevisionsOpen(false)}>
              关闭
            </Button>
          </div>
        </Dialog>
      </Dialog.Root>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="永久删除内容"
        description={`将永久删除《${form.title}》及其评论与版本记录，无法撤销。`}
        onConfirm={remove}
      />
    </div>
  );
}
