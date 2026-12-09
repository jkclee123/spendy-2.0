import { lazy, Suspense, useEffect } from "react";
import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation } from "react-router-dom";
import { AuthProvider, ProtectedRoute, useAuth } from "@/lib/auth";
import { LanguageProvider } from "@/lib/LanguageProvider";
import { AuthenticatedClientWrapper } from "@/components/layout/AuthenticatedClientWrapper";
import { RootPage } from "@/pages/RootPage";
import { LoginPage } from "@/pages/LoginPage";

const TransactionsPage = lazy(() =>
  import("@/pages/TransactionsPage").then((m) => ({ default: m.TransactionsPage }))
);
const TransactionCreatePage = lazy(() =>
  import("@/pages/TransactionCreatePage").then((m) => ({ default: m.TransactionCreatePage }))
);
const TransactionUpdatePage = lazy(() =>
  import("@/pages/TransactionUpdatePage").then((m) => ({ default: m.TransactionUpdatePage }))
);
const ChartsPage = lazy(() =>
  import("@/pages/ChartsPage").then((m) => ({ default: m.ChartsPage }))
);
const CategoriesPage = lazy(() =>
  import("@/pages/CategoriesPage").then((m) => ({ default: m.CategoriesPage }))
);
const SettingsPage = lazy(() =>
  import("@/pages/SettingsPage").then((m) => ({ default: m.SettingsPage }))
);

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

function AuthenticatedLayout() {
  return (
    <ProtectedRoute>
      <AuthenticatedClientWrapper>
        <Outlet />
      </AuthenticatedClientWrapper>
    </ProtectedRoute>
  );
}

function SessionLanguageProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  return <LanguageProvider key={user?.id ?? "guest"}>{children}</LanguageProvider>;
}

export default function App() {
  return (
    <BrowserRouter>
      <ScrollToTop />
      <AuthProvider>
        <SessionLanguageProvider>
          <Suspense
            fallback={
              <div className="flex min-h-screen items-center justify-center bg-gray-100 dark:bg-gray-950">
                <div className="h-12 w-12 animate-spin rounded-full border-4 border-gray-300 border-t-accent-500 dark:border-gray-600 dark:border-t-accent-400" />
              </div>
            }
          >
            <Routes>
              <Route path="/" element={<RootPage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route element={<AuthenticatedLayout />}>
                <Route path="/transactions" element={<TransactionsPage />} />
                <Route path="/transactions/create" element={<TransactionCreatePage />} />
                <Route path="/transactions/update/:id" element={<TransactionUpdatePage />} />
                <Route path="/charts" element={<ChartsPage />} />
                <Route path="/categories" element={<CategoriesPage />} />
                <Route path="/settings" element={<SettingsPage />} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </SessionLanguageProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
