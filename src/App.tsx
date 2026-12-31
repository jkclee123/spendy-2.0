import { Suspense, useEffect } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { AuthProvider, ProtectedRoute, useAuth } from "@/lib/auth";
import { DataEventsProvider } from "@/lib/DataEvents";
import { LanguageProvider } from "@/lib/LanguageProvider";
import { AuthenticatedClientWrapper } from "@/components/layout/AuthenticatedClientWrapper";
import { isAuthenticatedPath } from "@/components/layout/authenticatedPages";
import { TransactionDeletionProvider } from "@/components/transactions/TransactionDeletionProvider";
import { TransactionDraftProvider } from "@/components/transactions/TransactionDraftProvider";
import { RootPage } from "@/pages/RootPage";
import { LoginPage } from "@/pages/LoginPage";

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

function AuthenticatedLayout() {
  const { pathname } = useLocation();
  if (!isAuthenticatedPath(pathname)) return <Navigate to="/" replace />;

  return (
    <ProtectedRoute>
      <AuthenticatedClientWrapper />
    </ProtectedRoute>
  );
}

function SessionLanguageProvider({ children }: { children: React.ReactNode }) {
  const { user, offlineUserId } = useAuth();
  return (
    <DataEventsProvider
      key={user?.id ?? (offlineUserId ? `offline:${offlineUserId}` : "guest")}
      userId={user?.id}
    >
      <LanguageProvider>
        {user ? (
          <TransactionDeletionProvider userId={user.id}>
            <TransactionDraftProvider userId={user.id}>{children}</TransactionDraftProvider>
          </TransactionDeletionProvider>
        ) : (
          children
        )}
      </LanguageProvider>
    </DataEventsProvider>
  );
}

function AppRoutes() {
  const { offlineUserId } = useAuth();
  const { pathname } = useLocation();
  if (offlineUserId) {
    return isAuthenticatedPath(pathname) ? (
      <AuthenticatedClientWrapper />
    ) : (
      <Navigate to="/transactions" replace />
    );
  }
  return (
    <Routes>
      <Route path="/" element={<RootPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/*" element={<AuthenticatedLayout />} />
    </Routes>
  );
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
            <AppRoutes />
          </Suspense>
        </SessionLanguageProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
