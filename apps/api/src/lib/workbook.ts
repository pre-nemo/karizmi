import writeExcelFile from 'write-excel-file/node';
export async function workbook(rows: Record<string, unknown>[], sheet: string) {
  const keys = Array.from(new Set(rows.flatMap((row) => Object.keys(row))));
  return writeExcelFile(
    [
      keys,
      ...rows.map((row) =>
        keys.map((k) => {
          const v = row[k];
          return typeof v === 'number' || typeof v === 'boolean' ? v : String(v ?? '');
        }),
      ),
    ],
    { sheet },
  ).toBuffer();
}
