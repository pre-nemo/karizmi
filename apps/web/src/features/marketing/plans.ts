// Tarif rancangan per sekolah. Harga total dalam rupiah, tanpa pembayaran atau penetapan kuota.
const monthly = { months: 1, priceIdr: 200_000, id: 'Bulanan', en: 'Monthly' };
const terms = [
  monthly,
  { months: 6, priceIdr: 1_050_000, id: 'Semester', en: 'Semester' },
  { months: 12, priceIdr: 1_800_000, id: 'Tahunan', en: 'Annual' },
];

export const studentAccounts = 500;
export const plans = terms.map((plan) => {
  const perMonth = plan.priceIdr / plan.months;
  const saving = 1 - perMonth / monthly.priceIdr;
  return { ...plan, perMonth, saving };
});

export const bestValue = plans.reduce((best, plan) => (plan.perMonth < best.perMonth ? plan : best));
