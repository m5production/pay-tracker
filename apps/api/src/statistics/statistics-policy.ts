export function collectionsIntersectPeriod(
  collectionStartDate: string,
  collectionEndDate: string,
  periodFrom: string,
  periodTo: string,
): boolean {
  return collectionStartDate <= periodTo && collectionEndDate >= periodFrom;
}

export function paymentDateWithinPeriod(
  paymentDate: Date,
  periodFrom: string,
  periodTo: string,
): boolean {
  const value = paymentDate.toISOString().slice(0, 10);
  return value >= periodFrom && value <= periodTo;
}
