export interface StagePlanInput {
  endDate: string;
  fixedAmountMinor?: number | undefined;
}

export interface StagePlanRow {
  id?: string | undefined;
  sequence: number;
  startDate: string;
  endDate: string;
  fixedAmountMinor: number | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function time(date: string): number {
  const [year, month, day] = date.split('-').map(Number);
  if (!year || !month || !day) throw new Error(`Invalid calendar date: ${date}`);
  return Date.UTC(year, month - 1, day);
}

export function utcToday(): string {
  return new Date().toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return new Date(time(date) + days * DAY_MS).toISOString().slice(0, 10);
}

function compareDates(left: string, right: string): number {
  return time(left) - time(right);
}

export function dateIsBefore(left: string, right: string): boolean {
  return compareDates(left, right) < 0;
}

export function dateIsAfter(left: string, right: string): boolean {
  return compareDates(left, right) > 0;
}

function monthlyPeriodEnd(startDate: string): string {
  const [year, month, day] = startDate.split('-').map(Number);
  if (!year || !month || !day) throw new Error(`Invalid calendar date: ${startDate}`);
  const firstOfNextMonth = Date.UTC(year, month, 1);
  const candidate = new Date(firstOfNextMonth + (day - 1) * DAY_MS);
  const nextMonthIndex = new Date(firstOfNextMonth).getUTCMonth();
  const end =
    candidate.getUTCMonth() === nextMonthIndex ? candidate : new Date(Date.UTC(year, month + 1, 0));
  return end.toISOString().slice(0, 10);
}

export function validateStagePlan(
  collectionStartDate: string,
  collectionEndDate: string,
  amountType: 'fixed' | 'free',
  inputs: readonly StagePlanInput[],
): StagePlanRow[] {
  if (inputs.length < 2) {
    throw new Error('A staged collection must contain at least two stages');
  }

  const rows: StagePlanRow[] = [];
  let cursor = collectionStartDate;

  for (const [index, input] of inputs.entries()) {
    if (dateIsBefore(input.endDate, cursor)) {
      throw new Error('Stages must be contiguous, non-overlapping, and ordered by end date');
    }
    if (amountType === 'fixed' && input.fixedAmountMinor === undefined) {
      throw new Error('fixedAmountMinor is required for every fixed-amount stage');
    }
    if (amountType === 'free' && input.fixedAmountMinor !== undefined) {
      throw new Error('fixedAmountMinor must be omitted for free-amount stages');
    }

    rows.push({
      sequence: index + 1,
      startDate: cursor,
      endDate: input.endDate,
      fixedAmountMinor: amountType === 'fixed' ? (input.fixedAmountMinor ?? null) : null,
    });
    cursor = addDays(input.endDate, 1);
  }

  const last = rows.at(-1);
  if (!last || last.endDate !== collectionEndDate) {
    throw new Error('The final stage must end on the collection end date');
  }

  return rows;
}

export function generateStagePlan(
  collectionStartDate: string,
  collectionEndDate: string,
  frequency: 'weekly' | 'monthly',
  fixedAmountMinor?: number,
): StagePlanInput[] {
  const stages: StagePlanInput[] = [];
  let cursor = collectionStartDate;

  while (!dateIsAfter(cursor, collectionEndDate)) {
    const periodEnd = frequency === 'weekly' ? addDays(cursor, 6) : monthlyPeriodEnd(cursor);
    const endDate = dateIsBefore(periodEnd, collectionEndDate) ? periodEnd : collectionEndDate;
    stages.push({
      endDate,
      ...(fixedAmountMinor === undefined ? {} : { fixedAmountMinor }),
    });
    cursor = addDays(endDate, 1);
  }

  if (stages.length < 2) {
    throw new Error('The collection period is too short for at least two stages');
  }

  return stages;
}

export interface ExistingStageForPlan {
  id: string;
  sequence: number;
  startDate: string;
  endDate: string;
  fixedAmountMinor: number | null;
}

interface MutableStage extends StagePlanInput {
  id?: string | undefined;
}

function mutableExisting(stage: ExistingStageForPlan): MutableStage {
  return {
    id: stage.id,
    endDate: stage.endDate,
    ...(stage.fixedAmountMinor === null ? {} : { fixedAmountMinor: stage.fixedAmountMinor }),
  };
}

function sortByEndDate(stages: MutableStage[]): MutableStage[] {
  return [...stages].sort((left, right) => compareDates(left.endDate, right.endDate));
}

function materializePlan(
  collectionStartDate: string,
  collectionEndDate: string,
  amountType: 'fixed' | 'free',
  stages: MutableStage[],
): StagePlanRow[] {
  const sorted = sortByEndDate(stages);
  const rows = validateStagePlan(collectionStartDate, collectionEndDate, amountType, sorted);
  return rows.map((row, index) => ({ ...row, id: sorted[index]?.id }));
}

function assertLockedStagesUnchanged(
  existing: readonly ExistingStageForPlan[],
  nextRows: readonly StagePlanRow[],
  today: string,
  locked: boolean,
): void {
  if (!locked) return;
  for (const stage of existing) {
    if (dateIsAfter(stage.startDate, today)) continue;
    const next = nextRows.find((row) => row.id === stage.id);
    if (
      !next ||
      next.sequence !== stage.sequence ||
      next.startDate !== stage.startDate ||
      next.endDate !== stage.endDate ||
      next.fixedAmountMinor !== stage.fixedAmountMinor
    ) {
      throw new Error('Started stages cannot be changed');
    }
  }
}

function assertFutureStagesDoNotBecomeStarted(
  existing: readonly ExistingStageForPlan[],
  nextRows: readonly StagePlanRow[],
  today: string,
  locked: boolean,
): void {
  if (!locked) return;
  for (const row of nextRows) {
    const before = existing.find((stage) => stage.id === row.id);
    if (before && dateIsAfter(before.startDate, today) && !dateIsAfter(row.startDate, today)) {
      throw new Error('A future stage cannot be moved into the past or current period');
    }
  }
}

function assertMutationTargetsFutureStages(
  existing: readonly ExistingStageForPlan[],
  nextRows: readonly StagePlanRow[],
  today: string,
  locked: boolean,
): void {
  if (!locked) return;
  for (const row of nextRows) {
    const existed = existing.some((stage) => stage.id === row.id);
    if (!existed && !dateIsAfter(row.startDate, today)) {
      throw new Error('Only future stages can be added after the collection start date');
    }
  }
}

export function buildCreatedStagePlan(params: {
  collectionStartDate: string;
  collectionEndDate: string;
  amountType: 'fixed' | 'free';
  existing: readonly ExistingStageForPlan[];
  input: StagePlanInput;
  today: string;
  locked?: boolean;
}): StagePlanRow[] {
  const locked = params.locked ?? !dateIsBefore(params.today, params.collectionStartDate);
  const rows = materializePlan(
    params.collectionStartDate,
    params.collectionEndDate,
    params.amountType,
    sortByEndDate([
      ...params.existing.map(mutableExisting),
      { endDate: params.input.endDate, fixedAmountMinor: params.input.fixedAmountMinor },
    ]),
  );
  assertLockedStagesUnchanged(params.existing, rows, params.today, locked);
  assertFutureStagesDoNotBecomeStarted(params.existing, rows, params.today, locked);
  assertMutationTargetsFutureStages(params.existing, rows, params.today, locked);
  return rows;
}

export function buildUpdatedStagePlan(params: {
  collectionStartDate: string;
  collectionEndDate: string;
  amountType: 'fixed' | 'free';
  existing: readonly ExistingStageForPlan[];
  stageId: string;
  input: StagePlanInput;
  today: string;
  locked?: boolean;
}): StagePlanRow[] {
  const target = params.existing.find((stage) => stage.id === params.stageId);
  if (!target) throw new Error('Stage not found');
  const locked = params.locked ?? !dateIsBefore(params.today, params.collectionStartDate);
  if (locked && !dateIsAfter(target.startDate, params.today)) {
    throw new Error('Started stages cannot be changed');
  }

  const rows = materializePlan(
    params.collectionStartDate,
    params.collectionEndDate,
    params.amountType,
    sortByEndDate(
      params.existing.map((stage) =>
        stage.id === params.stageId
          ? {
              id: stage.id,
              endDate: params.input.endDate,
              fixedAmountMinor: params.input.fixedAmountMinor,
            }
          : mutableExisting(stage),
      ),
    ),
  );
  assertLockedStagesUnchanged(params.existing, rows, params.today, locked);
  assertFutureStagesDoNotBecomeStarted(params.existing, rows, params.today, locked);
  return rows;
}

export function buildDeletedStagePlan(params: {
  collectionStartDate: string;
  collectionEndDate: string;
  amountType: 'fixed' | 'free';
  existing: readonly ExistingStageForPlan[];
  stageId: string;
  today: string;
  locked?: boolean;
}): StagePlanRow[] {
  const target = params.existing.find((stage) => stage.id === params.stageId);
  if (!target) throw new Error('Stage not found');
  const locked = params.locked ?? !dateIsBefore(params.today, params.collectionStartDate);
  if (locked && !dateIsAfter(target.startDate, params.today)) {
    throw new Error('Started stages cannot be deleted');
  }

  const remaining = params.existing
    .filter((stage) => stage.id !== params.stageId)
    .map(mutableExisting);
  const isLastStage =
    target.sequence === Math.max(...params.existing.map((stage) => stage.sequence));
  const lastRemaining = remaining.at(-1);
  if (isLastStage && lastRemaining) {
    lastRemaining.endDate = params.collectionEndDate;
  }
  const rows = materializePlan(
    params.collectionStartDate,
    params.collectionEndDate,
    params.amountType,
    remaining,
  );
  assertLockedStagesUnchanged(params.existing, rows, params.today, locked);
  assertFutureStagesDoNotBecomeStarted(params.existing, rows, params.today, locked);
  return rows;
}
