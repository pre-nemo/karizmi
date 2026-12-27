// Status akhir mengikuti respons /start dan /submit. Hanya tampilkan bukti yang lengkap.
export function hasReceipt(value: { status: string; receiptCode: string; submittedAt: string }) {
  return (
    (value?.status === 'SELESAI' || value?.status === 'REKONSILIASI_TERTUNDA') &&
    typeof value.receiptCode === 'string' &&
    value.receiptCode.trim().length > 0 &&
    typeof value.submittedAt === 'string' &&
    Number.isFinite(Date.parse(value.submittedAt))
  );
}
