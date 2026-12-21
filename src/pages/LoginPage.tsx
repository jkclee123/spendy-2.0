import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/lib/auth";

export function LoginPage() {
  const [isLoading, setIsLoading] = useState(false);
  const { signInWithGoogle, user, isLoading: authLoading, authError } = useAuth();
  const navigate = useNavigate();

  // The signup trigger rejects unlisted emails, which Supabase surfaces as an
  // error in the OAuth redirect hash rather than as a session.
  const [redirectError] = useState(() => {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    return hash.has("error");
  });
  const isBlocked = authError === "not_allowed" || redirectError;

  // Redirect if already authenticated
  useEffect(() => {
    if (!authLoading && user) {
      void navigate("/transactions", { replace: true });
    }
  }, [user, authLoading, navigate]);

  const handleGoogleSignIn = async () => {
    setIsLoading(true);
    try {
      await signInWithGoogle();
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error("Sign in error:", error);
      setIsLoading(false);
    }
  };

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-gray-100 dark:bg-gray-950 p-6">
      <div className="w-full max-w-sm">
        {/* Logo and Title */}
        <div className="mb-8 text-center">
          <img
            src="/icons/icon-192x192.png"
            alt="Spendy"
            width={80}
            height={80}
            fetchPriority="high"
            className="mx-auto"
          />
          <h1 className="font-dancing-script text-3xl font-bold text-gray-900 dark:text-gray-200">
            Spendy
          </h1>
        </div>

        {isBlocked && (
          <p className="mb-6 text-center text-sm text-red-600 dark:text-red-400">
            This account is not authorized to use Spendy.
          </p>
        )}

        {/* Login Card */}
        <div className="flex justify-center">
          <button
            onClick={() => void handleGoogleSignIn()}
            disabled={isLoading}
            className="flex items-center justify-center gap-3 rounded-xl border border-gray-400 dark:border-gray-500 hover:border-black dark:hover:border-gray-400 bg-white dark:bg-gray-900 px-4 py-3 text-gray-700 dark:text-gray-200 shadow-sm transition-all hover:bg-gray-50 dark:hover:bg-gray-800 hover:shadow-md disabled:cursor-not-allowed disabled:opacity-20"
          >
            {isLoading ? (
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-gray-300 dark:border-gray-600 border-t-blue-500" />
            ) : (
              <svg className="h-5 w-5" viewBox="0 0 24 24">
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                />
              </svg>
            )}
            <span className="font-medium">
              {isLoading ? "Signing in..." : "Continue with Google"}
            </span>
          </button>
        </div>
      </div>
    </main>
  );
}
