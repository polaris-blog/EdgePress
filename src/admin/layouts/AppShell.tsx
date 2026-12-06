import { useMemo, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Breadcrumbs,
  Button,
  DropdownMenu,
  Input,
  Sidebar,
  useSidebar,
} from "@cloudflare/kumo";
import {
  ArrowSquareOut,
  ChatCircleDots,
  Check,
  Desktop,
  FileText,
  Files,
  FolderOpen,
  GearSix,
  Images,
  List,
  ListBullets,
  MagnifyingGlass,
  Moon,
  PaintBrush,
  PuzzlePiece,
  Pulse,
  SignOut,
  SquaresFour,
  Sun,
  Tag,
  Users,
} from "@phosphor-icons/react";
import { Brand } from "../components/Brand";
import { useAuth } from "../lib/auth";
import { COLOR_MODE_LABELS, useColorMode, type ColorMode } from "../lib/color-mode";

interface NavItem {
  label: string;
  to: string;
  icon: React.ReactNode;
  adminOnly?: boolean;
  badge?: string;
}

const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "概览",
    items: [{ label: "控制台", to: "/", icon: <SquaresFour size={18} /> }],
  },
  {
    label: "内容",
    items: [
      { label: "文章", to: "/posts", icon: <FileText size={18} /> },
      { label: "页面", to: "/pages", icon: <Files size={18} /> },
      { label: "分类", to: "/categories", icon: <FolderOpen size={18} /> },
      { label: "标签", to: "/tags", icon: <Tag size={18} /> },
      { label: "评论", to: "/comments", icon: <ChatCircleDots size={18} /> },
    ],
  },
  {
    label: "站点",
    items: [
      { label: "媒体", to: "/media", icon: <Images size={18} /> },
      { label: "导航菜单", to: "/navigation", icon: <ListBullets size={18} />, adminOnly: true },
      { label: "主题", to: "/themes", icon: <PaintBrush size={18} />, adminOnly: true },
      { label: "插件", to: "/plugins", icon: <PuzzlePiece size={18} />, adminOnly: true },
    ],
  },
  {
    label: "系统",
    items: [
      { label: "用户与权限", to: "/users", icon: <Users size={18} />, adminOnly: true },
      { label: "设置", to: "/settings", icon: <GearSix size={18} />, adminOnly: true },
      { label: "系统状态", to: "/system", icon: <Pulse size={18} />, adminOnly: true },
    ],
  },
];

const ALL_ITEMS = NAV_GROUPS.flatMap((group) => group.items);
/** Longest path first so `/posts/new` resolves before `/posts`. Sorted once. */
const ITEMS_BY_DEPTH = [...ALL_ITEMS].sort((a, b) => b.to.length - a.to.length);

function isActive(pathname: string, to: string): boolean {
  if (to === "/") return pathname === "/";
  return pathname === to || pathname.startsWith(`${to}/`);
}

function currentLabel(pathname: string): string {
  return ITEMS_BY_DEPTH.find((item) => isActive(pathname, item.to))?.label ?? "控制台";
}

export function AppShell() {
  return (
    // The shell owns the viewport height and each column scrolls on its own:
    // the sidebar must never scroll away with the page content.
    <Sidebar.Provider
      defaultOpen
      collapsible="icon"
      mobileBreakpoint={900}
      className="h-svh min-h-0 overflow-hidden"
    >
      <DashboardSidebar />
      <div className="flex h-svh min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-kumo-canvas">
        <Topbar />
        <main className="ep-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto w-full max-w-[1280px]">
            <Outlet />
          </div>
        </main>
      </div>
    </Sidebar.Provider>
  );
}

function DashboardSidebar() {
  const { state } = useSidebar();
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [query, setQuery] = useState("");
  const collapsed = state === "collapsed";
  const isAdmin = user?.role === "super_admin" || user?.role === "administrator";

  const groups = useMemo(
    () =>
      NAV_GROUPS.map((group) => ({
        ...group,
        items: group.items.filter(
          (item) =>
            (!item.adminOnly || isAdmin) &&
            (!query || item.label.toLowerCase().includes(query.toLowerCase())),
        ),
      })).filter((group) => group.items.length > 0),
    [isAdmin, query],
  );

  return (
    <Sidebar className="bg-kumo-recessed">
      <Sidebar.Header>
        <div className="flex w-full items-center justify-between gap-2">
          {collapsed ? (
            <span
              aria-hidden="true"
              className="grid h-7 w-7 place-items-center rounded-md bg-kumo-brand text-[15px] font-extrabold text-white"
            >
              E
            </span>
          ) : (
            <Brand subtitle="Cloudflare Native CMS" />
          )}
        </div>
      </Sidebar.Header>

      <Sidebar.Content>
        {/* Inside the scrolling body: as a sibling of the sidebar slots it was
            clipped on mobile, where the drawer only lays out its own children. */}
        {!collapsed && (
          <div className="min-w-0 px-3 pb-2">
            <div className="relative min-w-0">
              <MagnifyingGlass
                size={14}
                className="pointer-events-none absolute top-1/2 left-2.5 z-10 -translate-y-1/2 text-kumo-subtle"
              />
              <Input
                aria-label="搜索导航"
                size="sm"
                placeholder="快速搜索…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="w-full pl-8"
              />
            </div>
          </div>
        )}
        <Sidebar.Group>
          <Sidebar.GroupLabel>账户</Sidebar.GroupLabel>
          <Sidebar.Menu>
            <Sidebar.MenuItem>
              <DropdownMenu>
                <DropdownMenu.Trigger
                  render={
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-kumo-default hover:bg-kumo-tint"
                    >
                      <span className="grid h-6 w-6 flex-none place-items-center rounded-full bg-kumo-brand text-[11px] font-bold text-white">
                        {(user?.display_name || "E").slice(0, 1).toUpperCase()}
                      </span>
                      {!collapsed && (
                        <span className="min-w-0 flex-1 truncate">
                          {user?.display_name ?? "EdgePress"}
                          <span className="block truncate text-[11px] text-kumo-subtle">
                            {user?.role === "super_admin" ? "Super Admin" : user?.role}
                          </span>
                        </span>
                      )}
                      {!collapsed && <List size={14} className="text-kumo-subtle" />}
                    </button>
                  }
                />
                <DropdownMenu.Content>
                  <DropdownMenu.Label>{user?.email}</DropdownMenu.Label>
                  <DropdownMenu.Separator />
                  <DropdownMenu.Item onClick={() => navigate("/settings")}>账户与设置</DropdownMenu.Item>
                  <DropdownMenu.Item onClick={() => window.open("/", "_blank")}>查看前台</DropdownMenu.Item>
                  <DropdownMenu.Separator />
                  <DropdownMenu.Item
                    variant="danger"
                    onClick={async () => {
                      await fetch("/api/auth/logout", {
                        method: "POST",
                        credentials: "same-origin",
                        headers: {
                          "x-csrf-token":
                            document.cookie.match(/(?:^|;\s*)ep_csrf=([^;]+)/)?.[1] ?? "",
                        },
                      });
                      navigate("/login");
                    }}
                  >
                    退出登录
                  </DropdownMenu.Item>
                </DropdownMenu.Content>
              </DropdownMenu>
            </Sidebar.MenuItem>
          </Sidebar.Menu>
        </Sidebar.Group>

        {groups.map((group) => (
          <Sidebar.Group key={group.label}>
            <Sidebar.GroupLabel>{group.label}</Sidebar.GroupLabel>
            <Sidebar.Menu>
              {group.items.map((item) => (
                <Sidebar.MenuButton
                  key={item.to}
                  icon={item.icon}
                  tooltip={item.label}
                  active={isActive(location.pathname, item.to)}
                  href={item.to}
                  onClick={(event) => {
                    event.preventDefault();
                    navigate(item.to);
                  }}
                >
                  {item.label}
                </Sidebar.MenuButton>
              ))}
            </Sidebar.Menu>
          </Sidebar.Group>
        ))}
      </Sidebar.Content>

      {/* Kumo's footer is a fixed 48px with overflow-hidden; letting it grow
          keeps the colour menu from being clipped, and "查看前台" already
          exists in the topbar and the account menu. */}
      <Sidebar.Footer className="h-auto min-h-12 py-1.5">
        <div className="flex w-full flex-col gap-0.5">
          <ModeMenu collapsed={collapsed} />
        </div>
      </Sidebar.Footer>
    </Sidebar>
  );
}

function ModeMenu({ collapsed }: { collapsed: boolean }) {
  const { mode, setMode } = useColorMode();
  const icons: Record<ColorMode, React.ReactNode> = {
    light: <Sun size={15} />,
    dark: <Moon size={15} />,
    system: <Desktop size={15} />,
  };
  return (
    <DropdownMenu>
      <DropdownMenu.Trigger
        render={
          <button
            type="button"
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-xs text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-default"
          >
            {icons[mode]}
            {!collapsed && <span>外观：{COLOR_MODE_LABELS[mode]}</span>}
          </button>
        }
      />
      <DropdownMenu.Content>
        {(["light", "dark", "system"] as ColorMode[]).map((option) => (
          <DropdownMenu.Item
            key={option}
            icon={mode === option ? <Check size={14} /> : icons[option]}
            onClick={() => setMode(option)}
          >
            {COLOR_MODE_LABELS[option]}
          </DropdownMenu.Item>
        ))}
      </DropdownMenu.Content>
    </DropdownMenu>
  );
}

function Topbar() {
  const location = useLocation();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const label = currentLabel(location.pathname);

  return (
    <header className="z-30 flex h-14 shrink-0 items-center gap-3 border-b border-kumo-line bg-kumo-elevated px-4 sm:px-6">
      <Sidebar.Trigger />
      <Breadcrumbs size="sm" className="hidden sm:flex">
        <Breadcrumbs.Link href="/admin">EdgePress</Breadcrumbs.Link>
        <Breadcrumbs.Separator />
        <Breadcrumbs.Current>{label}</Breadcrumbs.Current>
      </Breadcrumbs>
      <div className="flex-1" />
      <div className="hidden items-center gap-1.5 rounded-md bg-kumo-tint px-2 py-1 text-[11px] text-kumo-subtle md:flex">
        Cloudflare Workers
      </div>
      <Button
        size="sm"
        variant="ghost"
        icon={<ArrowSquareOut size={15} />}
        onClick={() => window.open("/", "_blank")}
      >
        查看站点
      </Button>
      <DropdownMenu>
        <DropdownMenu.Trigger
          render={
            <button
              type="button"
              className="grid h-8 w-8 place-items-center rounded-full bg-kumo-brand text-xs font-bold text-white"
              aria-label="账户菜单"
            >
              {(user?.display_name || "E").slice(0, 1).toUpperCase()}
            </button>
          }
        />
        <DropdownMenu.Content>
          <DropdownMenu.Label>{user?.display_name ?? "未登录"}</DropdownMenu.Label>
          <DropdownMenu.Item onClick={() => navigate("/settings")}>设置</DropdownMenu.Item>
          <DropdownMenu.Separator />
          <DropdownMenu.Item
            variant="danger"
            icon={<SignOut size={14} />}
            onClick={async () => {
              await logout();
              navigate("/login");
            }}
          >
            退出登录
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu>
    </header>
  );
}
