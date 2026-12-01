import { Group, Pagination, Text } from '@mantine/core';

const controlLabels = {
  first: 'Первая страница',
  previous: 'Предыдущая страница',
  next: 'Следующая страница',
  last: 'Последняя страница',
} as const;

type AppPaginationProps = {
  page: number;
  pageSize: number;
  totalItems: number;
  onChange: (page: number) => void;
};

export function AppPagination({ page, pageSize, totalItems, onChange }: AppPaginationProps) {
  const total = Math.max(1, Math.ceil(totalItems / pageSize));

  return (
    <Group justify="space-between" wrap="wrap">
      <Text size="sm" c="dimmed">
        Всего: {totalItems}
      </Text>
      {total > 1 ? (
        <Pagination
          total={total}
          value={page}
          onChange={onChange}
          getControlProps={(control) => ({ 'aria-label': controlLabels[control] })}
          getItemProps={(item) => ({ 'aria-label': `Страница ${item}` })}
        />
      ) : null}
    </Group>
  );
}
