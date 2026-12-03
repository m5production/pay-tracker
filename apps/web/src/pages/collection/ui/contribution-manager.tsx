import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  FileInput,
  Group,
  Modal,
  NumberInput,
  Select,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import {
  type CollectionDetails,
  type ContributionDetails,
  type ContributionStatus,
  confirmContribution,
  createContribution,
  createContributionNote,
  createReceiptUpload,
  deleteNote,
  downloadContributionReceipt,
  type PaymentMethod,
  rejectContribution,
  replaceContributionReceipt,
  revokeContribution,
  updateNote,
} from '@pay-tracker/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { invalidateCollectionData } from '../../../entities/collection';
import { runWithSessionRecovery, useCurrentSession } from '../../../entities/session';
import { apiErrorMessage, assertApiSuccess, unwrapApiResult } from '../../../shared/api';
import { currentUtcCalendarDate, formatCalendarDate } from '../../../shared/lib/dates';
import { formatMoneyMinor, parseMoneyToMinor } from '../../../shared/lib/money';
import { ConfirmDialog } from '../../../shared/ui';

const contributionStatusLabels: Record<ContributionStatus, string> = {
  pending: 'Заявлен',
  confirmed: 'Подтверждён',
  rejected: 'Отклонён',
  revoked: 'Отменён',
};

const contributionStatusColors: Record<ContributionStatus, string> = {
  pending: 'yellow',
  confirmed: 'green',
  rejected: 'red',
  revoked: 'gray',
};

const paymentMethodLabels: Record<PaymentMethod, string> = {
  bank_transfer: 'Безналичный',
  cash: 'Наличные',
};

const RECEIPT_ACCEPT = '.jpg,.jpeg,.png,.heic,.pdf';
const RECEIPT_MAX_BYTES = 10 * 1024 * 1024;
const RECEIPT_TYPES = new Set(['image/jpeg', 'image/png', 'image/heic', 'application/pdf']);

function validateReceiptFile(file: File | null): string | null {
  if (!file) return null;
  if (!RECEIPT_TYPES.has(file.type)) return 'Допустимы только JPG, PNG, HEIC или PDF';
  if (file.size > RECEIPT_MAX_BYTES) return 'Размер файла не должен превышать 10 МБ';
  return null;
}

type CreateDialogState = { mode: 'participant' } | { mode: 'moderator' };

function useInvalidate(collectionId: string) {
  const queryClient = useQueryClient();
  return () => invalidateCollectionData(queryClient, collectionId);
}

export function ContributionManager({ collection }: { collection: CollectionDetails }) {
  const queryClient = useQueryClient();
  const sessionQuery = useCurrentSession();
  const invalidate = useInvalidate(collection.id);
  const [createDialog, setCreateDialog] = useState<CreateDialogState | null>(null);
  const [rejectTarget, setRejectTarget] = useState<ContributionDetails | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<ContributionDetails | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ContributionDetails | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const role = sessionQuery.data?.user.role;
  const userId = sessionQuery.data?.user.id;
  const canModerate =
    role === 'admin' ||
    (role === 'moderator' && (collection.status === 'draft' || collection.status === 'active'));
  const contributions = collection.contributions ?? [];
  const isStaged = collection.type === 'staged';
  const todayUtc = currentUtcCalendarDate();
  const withinWindow = collection.startDate <= todayUtc && todayUtc <= collection.endDate;
  const participantCanAct = collection.status === 'active' && withinWindow;
  const moderatorCanAct =
    (collection.status === 'active' && withinWindow && canModerate) ||
    (role === 'admin' &&
      (collection.status === 'active' ||
        collection.status === 'completed' ||
        collection.status === 'cancelled'));
  const canCreateAsParticipant =
    participantCanAct && collection.paymentMethods.includes('bank_transfer');
  const canCreateAsModerator =
    moderatorCanAct && Boolean(collection.members?.some((m) => !m.removedAt));

  const stageLabel = useMemo(() => {
    const map = new Map<string, string>();
    collection.stages?.forEach((stage, index) => {
      map.set(stage.id, `Этап ${index + 1}`);
    });
    return map;
  }, [collection.stages]);

  const confirmMutation = useMutation({
    mutationFn: async (contributionId: string) =>
      runWithSessionRecovery(queryClient, async () =>
        unwrapApiResult(await confirmContribution({ path: { contributionId } })),
      ),
    onSuccess: async () => {
      setConfirmTarget(null);
      setActionError(null);
      await invalidate();
    },
    onError: (error) =>
      setActionError(apiErrorMessage(error, 'Операция не удалась. Попробуйте ещё раз.')),
  });

  const revokeMutation = useMutation({
    mutationFn: async (contributionId: string) =>
      runWithSessionRecovery(queryClient, async () =>
        unwrapApiResult(await revokeContribution({ path: { contributionId } })),
      ),
    onSuccess: async () => {
      setRevokeTarget(null);
      setActionError(null);
      await invalidate();
    },
    onError: (error) =>
      setActionError(apiErrorMessage(error, 'Операция не удалась. Попробуйте ещё раз.')),
  });

  return (
    <Stack gap="sm" mt="xl">
      <Group justify="space-between">
        <Title order={2}>Взносы</Title>
        <Group gap="xs">
          {canCreateAsParticipant ? (
            <Button size="xs" onClick={() => setCreateDialog({ mode: 'participant' })}>
              Оплатил
            </Button>
          ) : null}
          {canCreateAsModerator ? (
            <Button
              size="xs"
              variant="light"
              onClick={() => setCreateDialog({ mode: 'moderator' })}
            >
              Отметить оплату
            </Button>
          ) : null}
        </Group>
      </Group>
      {actionError ? <Alert color="red">{actionError}</Alert> : null}
      {canModerate && (collection.pendingContributions?.length ?? 0) > 0 ? (
        <Card withBorder radius="md" padding="md">
          <Stack gap="xs">
            <Title order={3} size="h5">
              Заявки на проверке
            </Title>
            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Участник</Table.Th>
                  {isStaged ? <Table.Th>Этап</Table.Th> : null}
                  <Table.Th>Сумма</Table.Th>
                  <Table.Th>Дата оплаты</Table.Th>
                  <Table.Th>Действия</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {collection.pendingContributions?.map((contribution) => {
                  const member = collection.members?.find((m) => m.id === contribution.memberId);
                  return (
                    <Table.Tr key={contribution.id}>
                      <Table.Td>{member?.user.displayName ?? '—'}</Table.Td>
                      {isStaged ? (
                        <Table.Td>
                          {contribution.stageId
                            ? (stageLabel.get(contribution.stageId) ?? '—')
                            : '—'}
                        </Table.Td>
                      ) : null}
                      <Table.Td>
                        {contribution.amountMinor !== undefined
                          ? formatMoneyMinor(contribution.amountMinor)
                          : '—'}
                      </Table.Td>
                      <Table.Td>{formatCalendarDate(contribution.paymentDate)}</Table.Td>
                      <Table.Td>
                        <Group gap="xs">
                          <Button size="compact-xs" onClick={() => setConfirmTarget(contribution)}>
                            Подтвердить
                          </Button>
                          <Button
                            size="compact-xs"
                            color="red"
                            variant="light"
                            onClick={() => setRejectTarget(contribution)}
                          >
                            Отклонить
                          </Button>
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Stack>
        </Card>
      ) : null}
      {contributions.length === 0 ? (
        <Text c="dimmed">Взносов пока нет</Text>
      ) : (
        <Table>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Участник</Table.Th>
              {isStaged ? <Table.Th>Этап</Table.Th> : null}
              <Table.Th>Сумма</Table.Th>
              <Table.Th>Способ</Table.Th>
              <Table.Th>Дата оплаты</Table.Th>
              <Table.Th>Статус</Table.Th>
              <Table.Th>Чек</Table.Th>
              <Table.Th>Действия</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {contributions.map((contribution) => (
              <ContributionRow
                key={contribution.id}
                collection={collection}
                contribution={contribution}
                stageLabel={
                  contribution.stageId ? (stageLabel.get(contribution.stageId) ?? '—') : '—'
                }
                isStaged={isStaged}
                userId={userId}
                canModerate={moderatorCanAct}
                invalidate={invalidate}
                onConfirm={() => setConfirmTarget(contribution)}
                onReject={() => setRejectTarget(contribution)}
                onRevoke={() => setRevokeTarget(contribution)}
              />
            ))}
          </Table.Tbody>
        </Table>
      )}
      {createDialog ? (
        <CreateContributionDialog
          collection={collection}
          mode={createDialog.mode}
          userId={userId ?? ''}
          invalidate={invalidate}
          onClose={() => setCreateDialog(null)}
        />
      ) : null}
      {confirmTarget ? (
        <ConfirmDialog
          opened
          title="Подтвердить взнос"
          confirmLabel="Подтвердить"
          loading={confirmMutation.isPending}
          onClose={() => setConfirmTarget(null)}
          onConfirm={() => confirmMutation.mutate(confirmTarget.id)}
        >
          Подтвердить получение оплаты от участника?
        </ConfirmDialog>
      ) : null}
      {rejectTarget ? (
        <RejectContributionDialog
          contributionId={rejectTarget.id}
          invalidate={invalidate}
          onClose={() => setRejectTarget(null)}
        />
      ) : null}
      {revokeTarget ? (
        <ConfirmDialog
          opened
          title={revokeTarget.status === 'pending' ? 'Отозвать заявку' : 'Снять отметку об оплате'}
          confirmLabel={revokeTarget.status === 'pending' ? 'Отозвать' : 'Снять отметку'}
          loading={revokeMutation.isPending}
          onClose={() => setRevokeTarget(null)}
          onConfirm={() => revokeMutation.mutate(revokeTarget.id)}
        >
          {revokeTarget.status === 'pending'
            ? 'Отозвать заявку об оплате?'
            : 'Снять отметку об оплате? Запись будет сохранена в статусе «Отменён».'}
        </ConfirmDialog>
      ) : null}
    </Stack>
  );
}

function ContributionRow({
  collection,
  contribution,
  stageLabel,
  isStaged,
  userId,
  canModerate,
  invalidate,
  onConfirm,
  onReject,
  onRevoke,
}: {
  collection: CollectionDetails;
  contribution: ContributionDetails;
  stageLabel: string;
  isStaged: boolean;
  userId: string | undefined;
  canModerate: boolean;
  invalidate: () => Promise<void>;
  onConfirm: () => void;
  onReject: () => void;
  onRevoke: () => void;
}) {
  const member = collection.members?.find((m) => m.id === contribution.memberId);
  const isOwn = contribution.userId === userId;
  const canReview = canModerate && contribution.status === 'pending';
  const canRevokeConfirmed = canModerate && contribution.status === 'confirmed';
  const canRevokeOwnPending = isOwn && contribution.status === 'pending';
  const canReplaceReceipt =
    contribution.status === 'pending' &&
    (isOwn || canModerate) &&
    contribution.receipt !== undefined;

  return (
    <>
      <Table.Tr>
        <Table.Td>{member?.user.displayName ?? '—'}</Table.Td>
        {isStaged ? <Table.Td>{stageLabel}</Table.Td> : null}
        <Table.Td>
          {contribution.amountMinor !== undefined
            ? formatMoneyMinor(contribution.amountMinor)
            : '—'}
        </Table.Td>
        <Table.Td>{paymentMethodLabels[contribution.paymentMethod]}</Table.Td>
        <Table.Td>{formatCalendarDate(contribution.paymentDate)}</Table.Td>
        <Table.Td>
          <Badge color={contributionStatusColors[contribution.status]}>
            {contributionStatusLabels[contribution.status]}
          </Badge>
        </Table.Td>
        <Table.Td>
          <ReceiptCell
            contribution={contribution}
            invalidate={invalidate}
            canReplace={canReplaceReceipt}
          />
        </Table.Td>
        <Table.Td>
          <Group gap={4} wrap="nowrap">
            {canReview ? (
              <>
                <Button size="compact-xs" color="green" onClick={onConfirm}>
                  Подтвердить
                </Button>
                <Button size="compact-xs" color="red" variant="light" onClick={onReject}>
                  Отклонить
                </Button>
              </>
            ) : null}
            {canRevokeConfirmed || canRevokeOwnPending ? (
              <Button size="compact-xs" color="gray" variant="light" onClick={onRevoke}>
                {contribution.status === 'pending' ? 'Отозвать' : 'Снять'}
              </Button>
            ) : null}
          </Group>
        </Table.Td>
      </Table.Tr>
      {contribution.notes !== undefined ? (
        <Table.Tr>
          <Table.Td colSpan={isStaged ? 8 : 7}>
            <NotesBlock
              contribution={contribution}
              invalidate={invalidate}
              userId={userId}
              canModerate={canModerate}
            />
          </Table.Td>
        </Table.Tr>
      ) : null}
    </>
  );
}

function ReceiptCell({
  contribution,
  invalidate,
  canReplace,
}: {
  contribution: ContributionDetails;
  invalidate: () => Promise<void>;
  canReplace: boolean;
}) {
  const queryClient = useQueryClient();
  const [downloading, setDownloading] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  const replaceMutation = useMutation({
    mutationFn: async (receiptFile: File) =>
      runWithSessionRecovery(queryClient, async () =>
        assertApiSuccess(
          await replaceContributionReceipt({
            path: { contributionId: contribution.id },
            body: { file: receiptFile },
          }),
        ),
      ),
    onSuccess: async () => {
      setReplaceOpen(false);
      setFile(null);
      setError(null);
      await invalidate();
    },
    onError: (mutationError) =>
      setError(apiErrorMessage(mutationError, 'Операция не удалась. Попробуйте ещё раз.')),
  });

  async function download() {
    setDownloading(true);
    setError(null);
    try {
      const response = await downloadContributionReceipt({
        path: { contributionId: contribution.id },
      });
      if (!response.data || !(response.data instanceof Blob)) {
        throw new Error('unexpected response');
      }
      const url = URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = contribution.receipt?.fileName ?? 'receipt';
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      setError('Не удалось скачать файл');
    } finally {
      setDownloading(false);
    }
  }

  if (contribution.receipt === undefined) return null;

  return (
    <Group gap={4} wrap="nowrap">
      {contribution.receipt ? (
        <Button size="compact-xs" variant="subtle" loading={downloading} onClick={download}>
          {contribution.receipt.fileName}
        </Button>
      ) : (
        <Text size="sm" c="dimmed">
          —
        </Text>
      )}
      {canReplace && contribution.status === 'pending' ? (
        <Button size="compact-xs" variant="subtle" onClick={() => setReplaceOpen(true)}>
          Заменить
        </Button>
      ) : null}
      <Modal
        opened={replaceOpen}
        onClose={() => setReplaceOpen(false)}
        title="Замена чека"
        centered
      >
        <Stack gap="sm">
          {error ? <Alert color="red">{error}</Alert> : null}
          <FileInput
            label="Новый файл"
            accept={RECEIPT_ACCEPT}
            value={file}
            onChange={(value) => {
              setFile(value);
              setError(validateReceiptFile(value));
            }}
            error={file ? validateReceiptFile(file) : null}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setReplaceOpen(false)}>
              Отмена
            </Button>
            <Button
              disabled={!file || Boolean(validateReceiptFile(file))}
              loading={replaceMutation.isPending}
              onClick={() => {
                if (file) replaceMutation.mutate(file);
              }}
            >
              Заменить
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Group>
  );
}

function NotesBlock({
  contribution,
  invalidate,
  userId,
  canModerate,
}: {
  contribution: ContributionDetails;
  invalidate: () => Promise<void>;
  userId: string | undefined;
  canModerate: boolean;
}) {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [body, setBody] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState('');
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const notes = (contribution.notes ?? []).filter((note) => !note.deletedAt);

  const createMutation = useMutation({
    mutationFn: async (noteBody: string) =>
      runWithSessionRecovery(queryClient, async () =>
        assertApiSuccess(
          await createContributionNote({
            path: { contributionId: contribution.id },
            body: { body: noteBody },
          }),
        ),
      ),
    onSuccess: async () => {
      setAdding(false);
      setBody('');
      await invalidate();
    },
    onError: (mutationError) =>
      setError(apiErrorMessage(mutationError, 'Операция не удалась. Попробуйте ещё раз.')),
  });

  const updateMutation = useMutation({
    mutationFn: async ({ noteId, noteBody }: { noteId: string; noteBody: string }) =>
      runWithSessionRecovery(queryClient, async () =>
        assertApiSuccess(await updateNote({ path: { noteId }, body: { body: noteBody } })),
      ),
    onSuccess: async () => {
      setEditingId(null);
      await invalidate();
    },
    onError: (mutationError) =>
      setError(apiErrorMessage(mutationError, 'Операция не удалась. Попробуйте ещё раз.')),
  });

  const deleteMutation = useMutation({
    mutationFn: async (noteId: string) =>
      runWithSessionRecovery(queryClient, async () =>
        assertApiSuccess(await deleteNote({ path: { noteId } })),
      ),
    onSuccess: async () => {
      setDeleteId(null);
      await invalidate();
    },
    onError: (mutationError) =>
      setError(apiErrorMessage(mutationError, 'Операция не удалась. Попробуйте ещё раз.')),
  });

  return (
    <Stack gap={4} pl="md">
      {error ? <Alert color="red">{error}</Alert> : null}
      {notes.map((note) => {
        const canEdit = note.authorUserId === userId || canModerate;
        return (
          <Group key={note.id} gap="xs" align="flex-start">
            {editingId === note.id ? (
              <>
                <Textarea
                  size="xs"
                  value={editBody}
                  onChange={(event) => setEditBody(event.currentTarget.value)}
                  style={{ flex: 1 }}
                />
                <Button
                  size="compact-xs"
                  loading={updateMutation.isPending}
                  disabled={editBody.trim().length === 0}
                  onClick={() =>
                    updateMutation.mutate({ noteId: note.id, noteBody: editBody.trim() })
                  }
                >
                  Сохранить
                </Button>
                <Button size="compact-xs" variant="default" onClick={() => setEditingId(null)}>
                  Отмена
                </Button>
              </>
            ) : (
              <>
                <Text size="sm" style={{ flex: 1 }}>
                  {note.body}
                </Text>
                {canEdit ? (
                  <>
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      onClick={() => {
                        setEditingId(note.id);
                        setEditBody(note.body);
                      }}
                    >
                      Изменить
                    </Button>
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      color="red"
                      onClick={() => setDeleteId(note.id)}
                    >
                      Удалить
                    </Button>
                  </>
                ) : null}
              </>
            )}
          </Group>
        );
      })}
      {adding ? (
        <Group gap="xs" align="flex-start">
          <Textarea
            size="xs"
            placeholder="Комментарий к взносу"
            value={body}
            onChange={(event) => setBody(event.currentTarget.value)}
            style={{ flex: 1 }}
          />
          <Button
            size="compact-xs"
            loading={createMutation.isPending}
            disabled={body.trim().length === 0}
            onClick={() => createMutation.mutate(body.trim())}
          >
            Добавить
          </Button>
          <Button size="compact-xs" variant="default" onClick={() => setAdding(false)}>
            Отмена
          </Button>
        </Group>
      ) : (
        <ActionIcon
          variant="subtle"
          size="sm"
          aria-label="Добавить комментарий"
          onClick={() => setAdding(true)}
        >
          +
        </ActionIcon>
      )}
      {deleteId ? (
        <ConfirmDialog
          opened
          title="Удалить комментарий"
          confirmLabel="Удалить"
          loading={deleteMutation.isPending}
          onClose={() => setDeleteId(null)}
          onConfirm={() => deleteMutation.mutate(deleteId)}
        >
          Удалить этот комментарий?
        </ConfirmDialog>
      ) : null}
    </Stack>
  );
}

function RejectContributionDialog({
  contributionId,
  invalidate,
  onClose,
}: {
  contributionId: string;
  invalidate: () => Promise<void>;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: async () =>
      runWithSessionRecovery(queryClient, async () =>
        assertApiSuccess(
          await rejectContribution({
            path: { contributionId },
            body: reason.trim() ? { reason: reason.trim() } : {},
          }),
        ),
      ),
    onSuccess: async () => {
      onClose();
      await invalidate();
    },
    onError: (mutationError) =>
      setError(apiErrorMessage(mutationError, 'Операция не удалась. Попробуйте ещё раз.')),
  });

  return (
    <Modal opened onClose={onClose} title="Отклонить взнос" centered>
      <Stack gap="sm">
        {error ? <Alert color="red">{error}</Alert> : null}
        <Textarea
          label="Причина отклонения"
          description="Необязательно. Будет сохранена как комментарий к взносу."
          value={reason}
          onChange={(event) => setReason(event.currentTarget.value)}
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Отмена
          </Button>
          <Button color="red" loading={mutation.isPending} onClick={() => mutation.mutate()}>
            Отклонить
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function CreateContributionDialog({
  collection,
  mode,
  userId,
  invalidate,
  onClose,
}: {
  collection: CollectionDetails;
  mode: 'participant' | 'moderator';
  userId: string;
  invalidate: () => Promise<void>;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const isModerator = mode === 'moderator';
  const isStaged = collection.type === 'staged';
  const members = (collection.members ?? []).filter((m) => !m.removedAt);
  const todayUtc = currentUtcCalendarDate();

  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [memberId, setMemberId] = useState<string | null>(
    isModerator ? null : (members.find((m) => m.user.id === userId)?.id ?? null),
  );
  const currentStage = useMemo(() => {
    if (!isStaged || !collection.stages) return null;
    return (
      collection.stages.find((stage) => stage.startDate <= todayUtc && todayUtc <= stage.endDate) ??
      null
    );
  }, [collection, isStaged, todayUtc]);
  const [stageId, setStageId] = useState<string | null>(currentStage?.id ?? null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | null>(
    isModerator ? null : 'bank_transfer',
  );
  const [amountRubles, setAmountRubles] = useState('');
  const [paymentDate, setPaymentDate] = useState(todayUtc);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  const isFixed = collection.amountType === 'fixed';
  const receiptRequired = !isModerator && Boolean(collection.requireReceipt);
  // Started stages stay payable after their end date (BR-STG-07). For
  // participants the member's first participation stage limits the choice;
  // moderators pick a member first and the same limit is applied to them.
  const effectiveStartStageId = isModerator
    ? members.find((member) => member.id === memberId)?.startStageId
    : (collection.viewerMembership?.startStageId ?? null);
  const startSequence = effectiveStartStageId
    ? (collection.stages?.find((stage) => stage.id === effectiveStartStageId)?.sequence ?? 1)
    : 1;
  const payableStages = (collection.stages ?? []).filter(
    (stage) => stage.startDate <= todayUtc && stage.sequence >= startSequence,
  );

  const mutation = useMutation({
    mutationFn: async () => {
      let receiptUploadId: string | undefined;
      if (file) {
        const upload = await runWithSessionRecovery(queryClient, async () =>
          unwrapApiResult(await createReceiptUpload({ body: { file } })),
        );
        receiptUploadId = upload.receiptUploadId;
      }
      const body: Record<string, unknown> = {
        paymentMethod: paymentMethod ?? 'bank_transfer',
      };
      if (isModerator && memberId) body.memberId = memberId;
      if (isStaged && stageId) body.stageId = stageId;
      if (!isFixed) body.amountMinor = parseMoneyToMinor(amountRubles) ?? 0;
      if (paymentDate) body.paymentDate = paymentDate;
      if (receiptUploadId) body.receiptUploadId = receiptUploadId;
      await runWithSessionRecovery(queryClient, async () =>
        assertApiSuccess(
          await createContribution({
            path: { collectionId: collection.id },
            body: body as never,
            headers: { 'Idempotency-Key': idempotencyKey },
          }),
        ),
      );
    },
    onSuccess: async () => {
      onClose();
      await invalidate();
    },
    onError: (mutationError) =>
      setError(apiErrorMessage(mutationError, 'Операция не удалась. Попробуйте ещё раз.')),
  });

  function validate(): boolean {
    const fileError = validateReceiptFile(file);
    if (fileError) {
      setValidationError(fileError);
      return false;
    }
    if (receiptRequired && !file) {
      setValidationError('Приложите подтверждающий файл');
      return false;
    }
    if (isModerator && !memberId) {
      setValidationError('Выберите участника');
      return false;
    }
    if (!paymentMethod) {
      setValidationError('Выберите способ оплаты');
      return false;
    }
    if (isStaged && !stageId) {
      setValidationError('Выберите этап');
      return false;
    }
    if (!isFixed) {
      const amount = parseMoneyToMinor(amountRubles);
      if (amount === null || amount <= 0) {
        setValidationError('Введите сумму больше нуля');
        return false;
      }
    }
    const windowEnd = collection.endDate < todayUtc ? collection.endDate : todayUtc;
    if (paymentDate < collection.startDate || paymentDate > windowEnd) {
      setValidationError('Дата оплаты должна быть в пределах периода сбора и не в будущем');
      return false;
    }
    setValidationError(null);
    return true;
  }

  return (
    <Modal
      opened
      onClose={onClose}
      title={isModerator ? 'Отметка об оплате участника' : 'Заявить об оплате'}
      centered
    >
      <Stack gap="sm">
        {error ? <Alert color="red">{error}</Alert> : null}
        {validationError ? <Alert color="yellow">{validationError}</Alert> : null}
        {isModerator ? (
          <Select
            label="Участник"
            required
            data={members.map((member) => ({ value: member.id, label: member.user.displayName }))}
            value={memberId}
            onChange={setMemberId}
          />
        ) : null}
        {isStaged ? (
          <Select
            label="Этап"
            required
            data={payableStages.map((stage) => ({
              value: stage.id,
              label: `${formatCalendarDate(stage.startDate)} — ${formatCalendarDate(stage.endDate)}`,
            }))}
            value={stageId}
            onChange={setStageId}
          />
        ) : null}
        {isFixed ? (
          <Text size="sm">
            Сумма:{' '}
            {formatMoneyMinor(
              isStaged
                ? (collection.stages?.find((s) => s.id === stageId)?.fixedAmountMinor ??
                    collection.fixedAmountMinor ??
                    0)
                : (collection.fixedAmountMinor ?? 0),
            )}
          </Text>
        ) : (
          <NumberInput
            label="Сумма, ₽"
            required
            min={0.01}
            decimalScale={2}
            value={amountRubles}
            onChange={(value) => setAmountRubles(String(value ?? ''))}
            hideControls
          />
        )}
        <Select
          label="Способ оплаты"
          required
          data={
            isModerator
              ? collection.paymentMethods.map((method) => ({
                  value: method,
                  label: paymentMethodLabels[method],
                }))
              : [{ value: 'bank_transfer', label: paymentMethodLabels.bank_transfer }]
          }
          value={paymentMethod}
          onChange={(value) => setPaymentMethod(value as PaymentMethod | null)}
        />
        <TextInput
          label="Дата оплаты"
          type="date"
          min={collection.startDate}
          max={collection.endDate < todayUtc ? collection.endDate : todayUtc}
          value={paymentDate}
          onChange={(event) => setPaymentDate(event.currentTarget.value)}
        />
        <FileInput
          label={receiptRequired ? 'Подтверждающий файл' : 'Подтверждающий файл (необязательно)'}
          required={receiptRequired}
          accept={RECEIPT_ACCEPT}
          description="JPG, PNG, HEIC или PDF до 10 МБ"
          value={file}
          onChange={setFile}
          error={file ? validateReceiptFile(file) : null}
        />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Отмена
          </Button>
          <Button loading={mutation.isPending} onClick={() => validate() && mutation.mutate()}>
            {isModerator ? 'Отметить' : 'Отправить заявку'}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
