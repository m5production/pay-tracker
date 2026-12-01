import { lazy, type ReactNode, Suspense } from 'react';
import { createBrowserRouter } from 'react-router-dom';

import { FullPageLoader, NotFoundPage, PublicOnly, RequireAuth } from './guards';
import { ProtectedShell } from './protected-shell';

const AdminAuditPage = lazy(() =>
  import('../pages/admin-audit').then(({ AdminAuditPage }) => ({ default: AdminAuditPage })),
);
const AdminInvitationsPage = lazy(() =>
  import('../pages/admin-invitations').then(({ AdminInvitationsPage }) => ({
    default: AdminInvitationsPage,
  })),
);
const AdminUserPage = lazy(() =>
  import('../pages/admin-user').then(({ AdminUserPage }) => ({ default: AdminUserPage })),
);
const AdminUsersPage = lazy(() =>
  import('../pages/admin-users').then(({ AdminUsersPage }) => ({ default: AdminUsersPage })),
);
const AcceptInvitationPage = lazy(() =>
  import('../pages/accept-invitation').then(({ AcceptInvitationPage }) => ({
    default: AcceptInvitationPage,
  })),
);
const CollectionPage = lazy(() =>
  import('../pages/collection').then(({ CollectionPage }) => ({ default: CollectionPage })),
);
const CollectionAuditPage = lazy(() =>
  import('../pages/collection-audit').then(({ CollectionAuditPage }) => ({
    default: CollectionAuditPage,
  })),
);
const CollectionCreatePage = lazy(() =>
  import('../pages/collection-create').then(({ CollectionCreatePage }) => ({
    default: CollectionCreatePage,
  })),
);
const CollectionEditPage = lazy(() =>
  import('../pages/collection-edit').then(({ CollectionEditPage }) => ({
    default: CollectionEditPage,
  })),
);
const CollectionsListPage = lazy(() =>
  import('../pages/collections-list').then(({ CollectionsListPage }) => ({
    default: CollectionsListPage,
  })),
);
const LoginPage = lazy(() =>
  import('../pages/login').then(({ LoginPage }) => ({ default: LoginPage })),
);
const ProfilePage = lazy(() =>
  import('../pages/profile').then(({ ProfilePage }) => ({ default: ProfilePage })),
);
const ResetPasswordPage = lazy(() =>
  import('../pages/reset-password').then(({ ResetPasswordPage }) => ({
    default: ResetPasswordPage,
  })),
);
const StatisticsPage = lazy(() =>
  import('../pages/statistics').then(({ StatisticsPage }) => ({ default: StatisticsPage })),
);

function withPageLoader(children: ReactNode) {
  return <Suspense fallback={<FullPageLoader label="Загружаем страницу" />}>{children}</Suspense>;
}

export const appRouter = createBrowserRouter([
  {
    element: <PublicOnly />,
    children: [
      { path: '/login', element: withPageLoader(<LoginPage />) },
      { path: '/reset-password', element: withPageLoader(<ResetPasswordPage />) },
      { path: '/accept-invitation', element: withPageLoader(<AcceptInvitationPage />) },
    ],
  },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <ProtectedShell />,
        children: [
          { path: '/', element: withPageLoader(<CollectionsListPage />) },
          { path: '/collections/new', element: withPageLoader(<CollectionCreatePage />) },
          { path: '/collections/:collectionId', element: withPageLoader(<CollectionPage />) },
          {
            path: '/collections/:collectionId/edit',
            element: withPageLoader(<CollectionEditPage />),
          },
          {
            path: '/collections/:collectionId/audit',
            element: withPageLoader(<CollectionAuditPage />),
          },
          { path: '/statistics', element: withPageLoader(<StatisticsPage />) },
          { path: '/profile', element: withPageLoader(<ProfilePage />) },
          { path: '/admin/users', element: withPageLoader(<AdminUsersPage />) },
          { path: '/admin/users/:userId', element: withPageLoader(<AdminUserPage />) },
          { path: '/admin/invitations', element: withPageLoader(<AdminInvitationsPage />) },
          { path: '/admin/audit', element: withPageLoader(<AdminAuditPage />) },
        ],
      },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
]);
