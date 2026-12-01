import { Anchor, Center, Loader, Stack, Text, Title } from '@mantine/core';
import { Link, useParams } from 'react-router-dom';

import { useCollection } from '../../../entities/collection';
import { useCurrentSession } from '../../../entities/session';
import { CollectionForm } from '../../../features/collection/upsert';
import { apiErrorMessage } from '../../../shared/api';
import { ErrorAlert } from '../../../shared/ui';

export function CollectionEditPage() {
  const { collectionId = '' } = useParams();
  const collectionQuery = useCollection(collectionId);
  const sessionQuery = useCurrentSession();
  const role = sessionQuery.data?.user.role;

  if (collectionQuery.isPending) {
    return (
      <Center py="xl">
        <Loader aria-label="Загружаем сбор" />
      </Center>
    );
  }

  if (collectionQuery.isError) {
    return (
      <Stack>
        <Anchor component={Link} to="/" size="sm">
          ← Все сборы
        </Anchor>
        <ErrorAlert
          message={apiErrorMessage(collectionQuery.error, 'Не удалось загрузить сбор.', {
            not_found: 'Сбор не найден или у вас нет к нему доступа.',
          })}
        />
      </Stack>
    );
  }

  const collection = collectionQuery.data;
  const canEdit =
    role === 'admin' ||
    (role === 'moderator' && (collection.status === 'draft' || collection.status === 'active'));

  if (!canEdit) {
    return (
      <Stack>
        <Anchor component={Link} to={`/collections/${collection.id}`} size="sm">
          ← К сбору
        </Anchor>
        <ErrorAlert message="Редактировать сбор могут только модераторы и администраторы с учётом его статуса." />
      </Stack>
    );
  }

  return (
    <Stack>
      <Anchor component={Link} to={`/collections/${collection.id}`} size="sm">
        ← К сбору
      </Anchor>
      <div>
        <Title order={1}>Редактирование сбора</Title>
        <Text c="dimmed" mt="xs">
          {collection.title}
        </Text>
      </div>
      <CollectionForm mode="edit" collection={collection} />
    </Stack>
  );
}
