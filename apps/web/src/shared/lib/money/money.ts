export function formatMoneyMinor(amountMinor: number): string {
  if (!Number.isSafeInteger(amountMinor)) {
    throw new Error('Money amount must be a safe integer in minor units');
  }

  const sign = amountMinor < 0 ? '−' : '';
  const absoluteAmount = Math.abs(amountMinor);
  const rubles = Math.floor(absoluteAmount / 100);
  const kopecks = absoluteAmount % 100;
  const formattedRubles = new Intl.NumberFormat('ru-RU', {
    maximumFractionDigits: 0,
    useGrouping: true,
  }).format(rubles);

  return `${sign}${formattedRubles},${String(kopecks).padStart(2, '0')} ₽`;
}

export function parseMoneyToMinor(value: string): number | null {
  const normalized = value.trim().replaceAll(',', '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) {
    return null;
  }

  const [rublesText, kopecksText = ''] = normalized.split('.');
  if (!rublesText) {
    return null;
  }

  const rubles = Number(rublesText);
  const kopecks = Number(kopecksText.padEnd(2, '0') || '0');
  const amountMinor = rubles * 100 + kopecks;

  return Number.isSafeInteger(amountMinor) ? amountMinor : null;
}

export function formatMoneyInput(amountMinor: number): string {
  const rubles = Math.floor(Math.abs(amountMinor) / 100);
  const kopecks = Math.abs(amountMinor) % 100;
  return kopecks === 0 ? String(rubles) : `${rubles},${String(kopecks).padStart(2, '0')}`;
}
