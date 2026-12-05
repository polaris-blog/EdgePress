import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Banner, Button, Input } from "@cloudflare/kumo";
import { ArrowLeft, LockKey, WarningCircle } from "@phosphor-icons/react";
import { Brand } from "../components/Brand";
import { useAuth } from "../lib/auth";
import { ApiError } from "../lib/api";

export default function LoginPage() {
  const { user, initialized, login } = useAuth();
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!initialized) navigate("/setup", { replace: true });
  }, [initialized, navigate]);

  useEffect(() => {
    if (user) navigate("/", { replace: true });
  }, [user, navigate]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      await login(identifier, password);
      navigate("/", { replace: true });
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "登录失败，请稍后重试。");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-kumo-canvas px-4 py-10">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-70"
        style={{
          backgroundImage:
            "radial-gradient(ellipse at 50% -10%, color-mix(in oklab, var(--color-kumo-brand) 35%, transparent), transparent 55%)",
        }}
      />
      <div className="relative w-full max-w-[400px]">
        <div className="mb-6 flex items-center justify-between">
          <Brand subtitle="Cloudflare Native CMS" />
          <a href="/" className="flex items-center gap-1 text-xs text-kumo-subtle hover:text-kumo-default">
            <ArrowLeft size={13} /> 返回站点
          </a>
        </div>
        <div className="rounded-xl border border-kumo-line bg-kumo-base p-6 shadow-xl">
          <div className="mb-5 flex items-center gap-2">
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-kumo-tint text-kumo-brand">
              <LockKey size={20} />
            </span>
            <div>
              <h1 className="text-lg font-semibold text-kumo-strong">登录 EdgePress</h1>
              <p className="text-xs text-kumo-subtle">使用管理员账户进入控制台</p>
            </div>
          </div>
          {error && (
            <Banner
              variant="error"
              icon={<WarningCircle size={18} />}
              title="无法登录"
              description={error}
              className="mb-4"
            />
          )}
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <Input
              label="用户名或邮箱"
              autoComplete="username"
              placeholder="admin 或 you@example.com"
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              required
            />
            <Input
              label="密码"
              type="password"
              autoComplete="current-password"
              placeholder="输入密码"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
            <Button type="submit" variant="primary" size="lg" loading={loading} className="mt-1 w-full">
              登录
            </Button>
          </form>
          <p className="mt-4 text-center text-[11px] leading-relaxed text-kumo-subtle">
            登录失败会被限流。会话保存在 HttpOnly Cookie 中，7 天后过期。
          </p>
        </div>
        <p className="mt-5 text-center text-[11px] text-kumo-subtle">
          EdgePress · Cloudflare Workers · D1 · KV
        </p>
      </div>
    </div>
  );
}
