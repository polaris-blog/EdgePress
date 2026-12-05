import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Dialog, Input, LayerCard, Select, Table } from "@cloudflare/kumo";
import { PencilSimple, Plus, Trash, Users as UsersIcon } from "@phosphor-icons/react";
import { PageHeader } from "../components/PageHeader";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EmptyState, ErrorState, LoadingRows } from "../components/TableState";
import { StatusBadge } from "../components/StatusBadge";
import { useToast } from "../components/useToast";
import { api, ApiError } from "../lib/api";
import { formatDateTime, ROLE_LABELS } from "../lib/format";
import { useAuth } from "../lib/auth";
import type { AdminUser, Role } from "../lib/types";

const ROLE_ITEMS: Record<string, string> = {
  super_admin: "Super Admin",
  administrator: "Administrator",
  editor: "Editor",
  author: "Author",
  contributor: "Contributor",
};

interface UserForm {
  username: string;
  email: string;
  displayName: string;
  password: string;
  role: Role;
  status: "active" | "suspended";
}

const EMPTY: UserForm = {
  username: "",
  email: "",
  displayName: "",
  password: "",
  role: "author",
  status: "active",
};

export default function UsersPage() {
  const toast = useToast();
  const { user: me } = useAuth();
  const [items, setItems] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<AdminUser | null>(null);
  const [form, setForm] = useState<UserForm>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<AdminUser | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setItems(await api<AdminUser[]>("/admin/users"));
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "加载用户失败。");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function openCreate() {
    setEditing(null);
    setForm(EMPTY);
    setDialogOpen(true);
  }

  function openEdit(user: AdminUser) {
    setEditing(user);
    setForm({
      username: user.username,
      email: user.email,
      displayName: user.display_name,
      password: "",
      role: user.role,
      status: (user.status as "active" | "suspended") ?? "active",
    });
    setDialogOpen(true);
  }

  async function submit() {
    setSaving(true);
    try {
      if (editing) {
        await api(`/admin/users/${editing.id}`, {
          method: "PUT",
          body: {
            displayName: form.displayName,
            role: form.role,
            status: form.status,
            ...(form.password ? { password: form.password } : {}),
          },
        });
        toast("用户已更新");
      } else {
        await api("/admin/users", {
          body: {
            username: form.username,
            email: form.email,
            displayName: form.displayName || form.username,
            password: form.password,
            role: form.role,
          },
        });
        toast("用户已创建");
      }
      setDialogOpen(false);
      await load();
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "保存失败", "error");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!deleteTarget) return;
    try {
      await api(`/admin/users/${deleteTarget.id}`, { method: "DELETE" });
      toast("用户已删除");
      setDeleteTarget(null);
      await load();
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "删除失败", "error");
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="用户与权限"
        description="RBAC 角色控制后台能力。作者只能编辑自己的内容，管理员可管理站点。"
        actions={
          <Button variant="primary" icon={<Plus size={15} />} onClick={openCreate}>
            新建用户
          </Button>
        }
      />

      {error && <ErrorState message={error} onRetry={load} />}

      <LayerCard className="overflow-hidden p-0">
        {loading ? (
          <LoadingRows />
        ) : items.length === 0 ? (
          <EmptyState icon={<UsersIcon size={40} />} title="没有用户" />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.Head>用户</Table.Head>
                  <Table.Head>角色</Table.Head>
                  <Table.Head>状态</Table.Head>
                  <Table.Head>最近登录</Table.Head>
                  <Table.Head>创建时间</Table.Head>
                  <Table.Head>操作</Table.Head>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {items.map((user) => (
                  <Table.Row key={user.id}>
                    <Table.Cell>
                      <div className="flex items-center gap-2">
                        <span className="grid h-8 w-8 place-items-center rounded-full bg-kumo-tint text-xs font-bold text-kumo-brand">
                          {user.display_name.slice(0, 1).toUpperCase()}
                        </span>
                        <div>
                          <div className="flex items-center gap-1.5 text-sm font-medium text-kumo-strong">
                            {user.display_name}
                            {user.id === me?.id && <Badge variant="info">你</Badge>}
                          </div>
                          <div className="text-[11px] text-kumo-subtle">
                            @{user.username} · {user.email}
                          </div>
                        </div>
                      </div>
                    </Table.Cell>
                    <Table.Cell>
                      <span className="text-xs text-kumo-default">{ROLE_LABELS[user.role] ?? user.role}</span>
                    </Table.Cell>
                    <Table.Cell>
                      <StatusBadge status={user.status ?? "active"} />
                    </Table.Cell>
                    <Table.Cell className="text-xs text-kumo-subtle">
                      {formatDateTime(user.last_login_at)}
                    </Table.Cell>
                    <Table.Cell className="text-xs text-kumo-subtle">
                      {formatDateTime(user.created_at)}
                    </Table.Cell>
                    <Table.Cell>
                      <div className="flex items-center gap-1">
                        <Button size="xs" variant="ghost" icon={<PencilSimple size={14} />} onClick={() => openEdit(user)}>
                          编辑
                        </Button>
                        {user.id !== me?.id && (
                          <Button size="xs" variant="ghost" icon={<Trash size={14} />} onClick={() => setDeleteTarget(user)}>
                            删除
                          </Button>
                        )}
                      </div>
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          </div>
        )}
      </LayerCard>

      <Dialog.Root open={dialogOpen} onOpenChange={setDialogOpen}>
        <Dialog size="lg" className="p-6">
          <Dialog.Title className="text-lg font-semibold text-kumo-strong">
            {editing ? "编辑用户" : "新建用户"}
          </Dialog.Title>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {!editing && (
              <>
                <Input
                  label="用户名"
                  value={form.username}
                  onChange={(event) => setForm({ ...form, username: event.target.value })}
                  placeholder="editor"
                />
                <Input
                  label="邮箱"
                  type="email"
                  value={form.email}
                  onChange={(event) => setForm({ ...form, email: event.target.value })}
                  placeholder="editor@example.com"
                />
              </>
            )}
            <Input
              label="显示名称"
              value={form.displayName}
              onChange={(event) => setForm({ ...form, displayName: event.target.value })}
              placeholder="编辑小王"
            />
            <Select
              label="角色"
              value={form.role}
              items={ROLE_ITEMS}
              onValueChange={(value) => setForm({ ...form, role: String(value) as Role })}
            />
            <Input
              label={editing ? "重置密码（可选）" : "密码"}
              type="password"
              value={form.password}
              onChange={(event) => setForm({ ...form, password: event.target.value })}
              placeholder={editing ? "留空则不修改" : "至少 8 个字符"}
            />
            {editing && (
              <Select
                label="状态"
                value={form.status}
                items={{ active: "正常", suspended: "已停用" }}
                onValueChange={(value) => setForm({ ...form, status: String(value) as UserForm["status"] })}
              />
            )}
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDialogOpen(false)}>
              取消
            </Button>
            <Button variant="primary" loading={saving} onClick={submit}>
              {editing ? "保存" : "创建"}
            </Button>
          </div>
        </Dialog>
      </Dialog.Root>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="删除用户"
        description={`确定删除用户“${deleteTarget?.display_name}”吗？其内容作者会显示为空，操作不可撤销。`}
        onConfirm={remove}
      />
    </div>
  );
}
