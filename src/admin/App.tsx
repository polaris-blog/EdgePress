import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { Loader } from "@cloudflare/kumo";
import { AppShell } from "./layouts/AppShell";
import { useAuth } from "./lib/auth";
import LoginPage from "./pages/Login";
import SetupPage from "./pages/Setup";

/**
 * Route-level code splitting: the login/setup screens are what a first-time
 * visitor loads, and they previously paid for all fourteen admin pages
 * (including the Markdown editor) in one chunk.
 */
const DashboardPage = lazy(() => import("./pages/Dashboard"));
const ContentListPage = lazy(() =>
  import("./pages/ContentList").then((module) => ({ default: module.ContentListPage })),
);
const ContentEditorPage = lazy(() =>
  import("./pages/ContentEditor").then((module) => ({ default: module.ContentEditorPage })),
);
const CategoriesPage = lazy(() => import("./pages/Categories"));
const TagsPage = lazy(() => import("./pages/Tags"));
const NavigationPage = lazy(() => import("./pages/Navigation"));
const CommentsPage = lazy(() => import("./pages/Comments"));
const MediaPage = lazy(() => import("./pages/Media"));
const ThemesPage = lazy(() => import("./pages/Themes"));
const PluginsPage = lazy(() => import("./pages/Plugins"));
const UsersPage = lazy(() => import("./pages/Users"));
const SettingsPage = lazy(() => import("./pages/Settings"));
const SystemPage = lazy(() => import("./pages/System"));
const NotFoundPage = lazy(() => import("./pages/NotFound"));

function FullScreenLoader() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-kumo-canvas text-sm text-kumo-subtle">
      <span className="grid h-10 w-10 place-items-center rounded-lg bg-kumo-brand text-lg font-extrabold text-white">
        E
      </span>
      <span className="flex items-center gap-2">
        <Loader size="sm" /> 正在验证会话…
      </span>
    </div>
  );
}

function Protected({ children }: { children: React.ReactNode }) {
  const { loading, initialized, user } = useAuth();
  if (loading) return <FullScreenLoader />;
  if (!initialized) return <Navigate to="/setup" replace />;
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function AdminOnly({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  if (user?.role !== "super_admin" && user?.role !== "administrator") {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

export default function App() {
  return (
    <Suspense fallback={<FullScreenLoader />}>
      <Routes>
        <Route path="/setup" element={<SetupPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route
          path="/"
          element={
            <Protected>
              <AppShell />
            </Protected>
          }
        >
          <Route index element={<DashboardPage />} />
          <Route path="posts" element={<ContentListPage type="post" />} />
          <Route path="posts/new" element={<ContentEditorPage type="post" />} />
          <Route path="posts/:id" element={<ContentEditorPage type="post" />} />
          <Route path="pages" element={<ContentListPage type="page" />} />
          <Route path="pages/new" element={<ContentEditorPage type="page" />} />
          <Route path="pages/:id" element={<ContentEditorPage type="page" />} />
          <Route path="categories" element={<CategoriesPage />} />
          <Route path="tags" element={<TagsPage />} />
          <Route
            path="navigation"
            element={
              <AdminOnly>
                <NavigationPage />
              </AdminOnly>
            }
          />
          <Route path="comments" element={<CommentsPage />} />
          <Route path="media" element={<MediaPage />} />
          <Route
            path="themes"
            element={
              <AdminOnly>
                <ThemesPage />
              </AdminOnly>
            }
          />
          <Route
            path="plugins"
            element={
              <AdminOnly>
                <PluginsPage />
              </AdminOnly>
            }
          />
          <Route
            path="users"
            element={
              <AdminOnly>
                <UsersPage />
              </AdminOnly>
            }
          />
          <Route
            path="settings"
            element={
              <AdminOnly>
                <SettingsPage />
              </AdminOnly>
            }
          />
          <Route
            path="system"
            element={
              <AdminOnly>
                <SystemPage />
              </AdminOnly>
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
