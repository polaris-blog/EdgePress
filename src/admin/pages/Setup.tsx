import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Banner,
  Button,
  Checkbox,
  Input,
  InputArea,
  LayerCard,
  Loader,
  Switch,
} from "@cloudflare/kumo";
import {
  ArrowRight,
  CheckCircle,
  CloudCheck,
  Database,
  HardDrives,
  PaintBrush,
  ShieldCheck,
  WarningCircle,
} from "@phosphor-icons/react";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Brand } from "../components/Brand";
import { useToast } from "../components/useToast";
import type { SetupStatus } from "../lib/types";

const STEPS = ["环境检查", "管理员账户", "站点信息", "完成"];

function CheckRow({
  label,
  ok,
  detail,
}: {
  label: string;
  ok: boolean;
  detail: string;
}) {
  return (
    <div className="flex items-start gap-3 border-b border-kumo-line py-3 last:border-0">
      <span
        className={`mt-0.5 grid h-6 w-6 flex-none place-items-center rounded-full ${
          ok ? "bg-kumo-success-tint text-kumo-success" : "bg-kumo-warning-tint text-kumo-warning"
        }`}
      >
        {ok ? <CheckCircle size={15} weight="fill" /> : <WarningCircle size={15} />}
      </span>
      <div className="min-w-0">
        <div className="text-sm font-medium text-kumo-strong">{label}</div>
        <div className="mt-0.5 text-xs leading-relaxed text-kumo-subtle">{detail}</div>
      </div>
    </div>
  );
}

const THEME_OPTIONS = [
  {
    id: "default",
    name: "EdgePress Default",
    description: "深色导航、橙色主视觉与卡片内容，参考 Cloudflare 官网。",
    color: "#f6821f",
  },
  {
    id: "paper",
    name: "Paper Journal",
    description: "米色纸张与衬线标题的编辑排版主题。",
    color: "#b45309",
  },
];

export default function SetupPage() {
  const { refresh, initialized } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [statusError, setStatusError] = useState("");
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [installError, setInstallError] = useState("");
  const [done, setDone] = useState(false);

  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [siteTitle, setSiteTitle] = useState("");
  const [siteDescription, setSiteDescription] = useState("");
  const [siteUrl, setSiteUrl] = useState(typeof window !== "undefined" ? window.location.origin : "");
  const [themeId, setThemeId] = useState("default");
  const [seedContent, setSeedContent] = useState(true);

  const loadStatus = useCallback(async () => {
    setStatusError("");
    try {
      const data = await api<SetupStatus>("/setup/status");
      setStatus(data);
      if (!data.initialized) {
        if (!siteTitle) setSiteTitle(data.siteUrl === window.location.origin ? "EdgePress" : "EdgePress");
        if (data.siteUrl) setSiteUrl(data.siteUrl);
      }
    } catch (error) {
      setStatusError(error instanceof ApiError ? error.message : "无法读取系统状态。");
    }
  }, [siteTitle]);

  useEffect(() => {
    void loadStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ready = Boolean(status?.database.ok && status?.schema.schemaExists);

  const canNext = (() => {
    if (step === 0) return ready;
    if (step === 1)
      return username.length >= 3 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && password.length >= 8 && password === confirm;
    if (step === 2) return siteTitle.trim().length > 0;
    return true;
  })();

  async function install() {
    setBusy(true);
    setInstallError("");
    try {
      await api("/setup/install", {
        body: {
          adminUsername: username,
          adminEmail: email,
          adminPassword: password,
          siteTitle: siteTitle.trim(),
          siteDescription,
          siteUrl,
          themeId,
          seedContent,
        },
      });
      setDone(true);
      await refresh();
      toast("EdgePress 初始化完成", "success");
    } catch (error) {
      setInstallError(error instanceof ApiError ? error.message : "初始化失败，请检查日志。");
    } finally {
      setBusy(false);
    }
  }

  if (initialized && !done) {
    return (
      <CenteredCard>
        <CheckCircle size={44} weight="fill" className="mx-auto text-kumo-success" />
        <h1 className="mt-4 text-center text-xl font-semibold text-kumo-strong">站点已经初始化</h1>
        <p className="mt-2 text-center text-sm text-kumo-subtle">初始化入口已锁定，请登录管理后台。</p>
        <Button variant="primary" className="mt-6 w-full" onClick={() => navigate("/login")}>
          前往登录
        </Button>
      </CenteredCard>
    );
  }

  if (done) {
    return (
      <CenteredCard>
        <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-kumo-success-tint text-kumo-success">
          <ShieldCheck size={30} weight="duotone" />
        </span>
        <h1 className="mt-5 text-center text-2xl font-semibold tracking-tight text-kumo-strong">EdgePress 已就绪</h1>
        <p className="mt-2 text-center text-sm leading-relaxed text-kumo-subtle">
          管理员账户已创建，数据库迁移已记录。现在登录后台开始写作。
        </p>
        <div className="mt-6 flex flex-col gap-2">
          <Button variant="primary" size="lg" onClick={() => navigate("/login")}>
            登录管理后台
          </Button>
          <Button variant="ghost" onClick={() => window.open("/", "_blank")}>
            查看前台页面
          </Button>
        </div>
      </CenteredCard>
    );
  }

  return (
    <div className="min-h-screen bg-kumo-canvas px-4 py-8">
      <div className="mx-auto w-full max-w-[880px]">
        <div className="mb-8 flex items-center justify-between">
          <Brand subtitle="浏览器初始化向导" />
          <a href="/" className="text-xs text-kumo-subtle hover:text-kumo-default">
            返回站点
          </a>
        </div>

        <div className="mb-6 flex items-center gap-2">
          {STEPS.map((label, index) => (
            <div key={label} className="flex flex-1 items-center gap-2">
              <span
                className={`grid h-7 w-7 flex-none place-items-center rounded-full text-xs font-semibold ${
                  index < step
                    ? "bg-kumo-success text-white"
                    : index === step
                      ? "bg-kumo-brand text-white"
                      : "bg-kumo-tint text-kumo-subtle"
                }`}
              >
                {index < step ? <CheckCircle size={14} weight="fill" /> : index + 1}
              </span>
              <span
                className={`hidden text-xs sm:block ${index === step ? "font-semibold text-kumo-strong" : "text-kumo-subtle"}`}
              >
                {label}
              </span>
              {index < STEPS.length - 1 && <span className="h-px flex-1 bg-kumo-line" />}
            </div>
          ))}
        </div>

        <LayerCard className="p-6">
          {!status && !statusError && (
            <div className="flex items-center justify-center gap-3 py-16 text-sm text-kumo-subtle">
              <Loader /> 正在检查 Cloudflare 资源绑定…
            </div>
          )}
          {statusError && (
            <Banner
              variant="error"
              title="无法读取初始化状态"
              description={statusError}
              action={<Button size="sm" onClick={loadStatus}>重试</Button>}
            />
          )}

          {status && step === 0 && (
            <div>
              <h2 className="text-lg font-semibold text-kumo-strong">环境检查</h2>
              <p className="mt-1 mb-4 text-sm text-kumo-subtle">
                初始化前会验证绑定与数据库结构。数据库迁移由 Worker 在浏览器请求中自动执行。
              </p>
              <div className="rounded-lg border border-kumo-line px-4">
                <CheckRow
                  label="D1 数据库"
                  ok={status.database.ok}
                  detail={
                    status.database.ok
                      ? `连接正常，延迟 ${status.database.latencyMs} ms`
                      : `连接失败：${status.database.error ?? "请检查 Dashboard 中的 DB 绑定"}`
                  }
                />
                <CheckRow
                  label="数据库结构"
                  ok={Boolean(status.schema.schemaExists && status.schema.pending.length === 0)}
                  detail={
                    status.schema.schemaExists
                      ? `已应用 ${status.schema.applied.length} 个迁移${status.schema.pending.length ? `，待执行 ${status.schema.pending.join(", ")}` : "，结构完整"}`
                      : "尚未创建表结构，刷新页面会自动执行迁移。"
                  }
                />
                <CheckRow
                  label="KV 缓存（可选）"
                  ok={status.kv.bound}
                  detail={status.kv.bound ? "已绑定 CACHE，页面与配置可缓存。" : "未绑定，系统会自动降级为无 KV 模式。"}
                />
                <CheckRow
                  label="R2 存储（可选）"
                  ok={status.r2.bound}
                  detail={status.r2.bound ? "已绑定 STORAGE，可上传媒体文件。" : "未绑定，媒体上传将不可用并给出绑定指引。"}
                />
                <CheckRow
                  label="QuickJS 插件运行时（内置）"
                  ok={status.pluginRuntime.available}
                  detail="插件源码在 Wasm 沙箱中执行，无需额外绑定。"
                />
              </div>
              {!ready && (
                <Banner
                  variant="alert"
                  className="mt-4"
                  title="需要先修复数据库"
                  description="请确认已在 Cloudflare Dashboard 中为 Worker 绑定名为 DB 的 D1 数据库，然后重试。"
                  action={<Button size="sm" onClick={loadStatus}>重新检查</Button>}
                />
              )}
            </div>
          )}

          {status && step === 1 && (
            <div>
              <h2 className="text-lg font-semibold text-kumo-strong">创建管理员账户</h2>
              <p className="mt-1 mb-4 text-sm text-kumo-subtle">
                第一个账户将拥有 Super Admin 权限。密码使用 PBKDF2-SHA256 加盐哈希存储。
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <Input label="用户名" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="admin" />
                <Input label="邮箱" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
                <Input label="密码" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="至少 8 个字符" />
                <Input
                  label="确认密码"
                  type="password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  error={confirm && password !== confirm ? "两次输入不一致" : undefined}
                />
              </div>
            </div>
          )}

          {status && step === 2 && (
            <div>
              <h2 className="text-lg font-semibold text-kumo-strong">站点信息</h2>
              <p className="mt-1 mb-4 text-sm text-kumo-subtle">这些信息用于前台标题、SEO 与 Sitemap。</p>
              <div className="grid gap-4">
                <Input label="站点名称" value={siteTitle} onChange={(e) => setSiteTitle(e.target.value)} placeholder="我的博客" />
                <InputArea
                  label="站点描述"
                  value={siteDescription}
                  onChange={(e) => setSiteDescription(e.target.value)}
                  placeholder="一句话介绍你的博客"
                  minRows={2}
                />
                <Input
                  label="站点 URL"
                  value={siteUrl}
                  onChange={(e) => setSiteUrl(e.target.value)}
                  description="用于 Canonical、RSS 和 Sitemap。部署后通常是你的 Worker 域名。"
                />
                <div>
                  <p className="mb-2 text-sm font-medium text-kumo-strong">默认主题</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {THEME_OPTIONS.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => setThemeId(option.id)}
                        className={`rounded-lg border p-4 text-left transition ${
                          themeId === option.id
                            ? "border-kumo-brand ring-1 ring-kumo-brand"
                            : "border-kumo-line hover:border-kumo-fill-hover"
                        }`}
                      >
                        <span className="mb-3 block h-10 rounded" style={{ background: option.color }} />
                        <span className="flex items-center gap-2 text-sm font-medium text-kumo-strong">
                          <PaintBrush size={15} /> {option.name}
                        </span>
                        <span className="mt-1 block text-xs leading-relaxed text-kumo-subtle">{option.description}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <label className="flex items-center gap-3 rounded-lg border border-kumo-line p-3 text-sm">
                  <Switch checked={seedContent} onClick={() => setSeedContent((value) => !value)} aria-label="载入示例内容" />
                  <span>
                    载入示例内容
                    <span className="block text-xs text-kumo-subtle">创建 3 个分类、5 篇示例文章和 1 个关于页面。</span>
                  </span>
                </label>
                <div>
                  <Checkbox checked disabled label="我已了解初始化完成后入口将被锁定" />
                  <p className="mt-1 text-xs text-kumo-subtle">如需重新安装，需要手动清空 D1 数据库。</p>
                </div>
              </div>
            </div>
          )}

          {status && step === 3 && (
            <div>
              <h2 className="text-lg font-semibold text-kumo-strong">准备完成</h2>
              <p className="mt-1 mb-4 text-sm text-kumo-subtle">点击初始化后将创建管理员、写入设置并锁定安装入口。</p>
              <div className="grid gap-2 rounded-lg border border-kumo-line p-4 text-sm">
                <Row label="管理员" value={`${username} · ${email}`} />
                <Row label="站点名称" value={siteTitle} />
                <Row label="站点 URL" value={siteUrl} />
                <Row label="默认主题" value={themeId} />
                <Row label="示例内容" value={seedContent ? "创建" : "跳过"} />
                <Row label="D1" value={`${status.schema.applied.length} 个迁移已应用`} />
              </div>
              {installError && (
                <Banner variant="error" className="mt-4" title="初始化失败" description={installError} />
              )}
              <div className="mt-5 flex items-center gap-2">
                <Button variant="ghost" onClick={() => setStep(2)} disabled={busy}>
                  上一步
                </Button>
                <Button variant="primary" size="lg" loading={busy} onClick={install}>
                  初始化 EdgePress
                </Button>
              </div>
            </div>
          )}
        </LayerCard>

        <div className="mt-4 flex items-center justify-between gap-2">
          <div className="text-[11px] text-kumo-subtle">
            <Database size={12} className="mr-1 inline" />
            D1 · <CloudCheck size={12} className="mr-1 ml-2 inline" />
            KV · <HardDrives size={12} className="mr-1 ml-2 inline" />
            R2 可选
          </div>
          {status && step < 3 && (
            <div className="flex items-center gap-2">
              {step > 0 && (
                <Button variant="ghost" onClick={() => setStep((value) => value - 1)}>
                  上一步
                </Button>
              )}
              <Button variant="primary" disabled={!canNext} onClick={() => setStep((value) => value + 1)}>
                下一步 <ArrowRight size={15} />
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 border-b border-kumo-line py-1.5 last:border-0">
      <span className="text-kumo-subtle">{label}</span>
      <span className="truncate font-medium text-kumo-default">{value}</span>
    </div>
  );
}

function CenteredCard({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-kumo-canvas px-4">
      <div className="w-full max-w-[440px] rounded-xl border border-kumo-line bg-kumo-base p-8 shadow-xl">
        {children}
      </div>
    </div>
  );
}
