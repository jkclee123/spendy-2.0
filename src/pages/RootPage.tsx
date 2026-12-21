import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/lib/auth";

export function RootPage() {
  const { user, isLoading } = useAuth();
  const navigate = useNavigate();
  const { hash } = useLocation();

  useEffect(() => {
    if (!isLoading) {
      void navigate(user ? "/transactions" : { pathname: "/login", hash }, { replace: true });
    }
  }, [user, isLoading, navigate, hash]);

  return null;
}
