import {
  getAdminUser,
  type ListAdminUsersData,
  listAdminUsers,
  type User,
} from '@pay-tracker/contracts';
import { type QueryClient, useQuery } from '@tanstack/react-query';

import { unwrapApiResult } from '../../../shared/api';

export type AdminUsersListParams = NonNullable<ListAdminUsersData['query']>;

export const adminUserQueryKeys = {
  all: ['admin', 'users'] as const,
  lists: () => [...adminUserQueryKeys.all, 'list'] as const,
  list: (params: AdminUsersListParams) => [...adminUserQueryKeys.lists(), params] as const,
  detail: (userId: string) => [...adminUserQueryKeys.all, 'detail', userId] as const,
};

export function useAdminUsers(params: AdminUsersListParams) {
  return useQuery({
    queryKey: adminUserQueryKeys.list(params),
    queryFn: async () => unwrapApiResult(await listAdminUsers({ query: params })),
    placeholderData: (previous) => previous,
  });
}

export function useAdminUser(userId: string) {
  return useQuery({
    queryKey: adminUserQueryKeys.detail(userId),
    queryFn: async () => unwrapApiResult(await getAdminUser({ path: { userId } })),
  });
}

export function storeAdminUser(queryClient: QueryClient, user: User): void {
  queryClient.setQueryData(adminUserQueryKeys.detail(user.id), user);
}

export function invalidateAdminUserLists(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: adminUserQueryKeys.lists() });
}
