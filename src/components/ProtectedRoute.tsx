import React from 'react';

interface ProtectedRouteProps {
  isAuthenticated: boolean;
  isLoading?: boolean;
  loadingFallback: React.ReactNode;
  unauthenticatedFallback: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Guards authenticated application routes. Renders loadingFallback while auth
 * initializes, redirects unauthenticated users to unauthenticatedFallback, and
 * renders children only when signed in.
 */
export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({
  isAuthenticated,
  isLoading = false,
  loadingFallback,
  unauthenticatedFallback,
  children,
}) => {
  if (isLoading) {
    return <>{loadingFallback}</>;
  }
  if (!isAuthenticated) {
    return <>{unauthenticatedFallback}</>;
  }
  return <>{children}</>;
};
