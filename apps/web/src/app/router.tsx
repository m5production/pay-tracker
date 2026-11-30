import { createBrowserRouter } from 'react-router-dom';

import { AcceptInvitationPage } from '../pages/accept-invitation';
import { HomePage } from '../pages/home';
import { LoginPage } from '../pages/login';
import { ProfilePage } from '../pages/profile';
import { ResetPasswordPage } from '../pages/reset-password';
import { NotFoundPage, PublicOnly, RequireAuth } from './guards';
import { ProtectedShell } from './protected-shell';

export const appRouter = createBrowserRouter([
  {
    element: <PublicOnly />,
    children: [
      { path: '/login', element: <LoginPage /> },
      { path: '/reset-password', element: <ResetPasswordPage /> },
      { path: '/accept-invitation', element: <AcceptInvitationPage /> },
    ],
  },
  {
    element: <RequireAuth />,
    children: [
      {
        element: <ProtectedShell />,
        children: [
          { path: '/', element: <HomePage /> },
          { path: '/profile', element: <ProfilePage /> },
        ],
      },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
]);
