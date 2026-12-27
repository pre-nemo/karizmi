import { Worker } from 'node:worker_threads';
import type { QuestionImportPreview } from '@karizmi/shared';
let active = 0;
export async function parseImport(
  format: string,
  buffer: Buffer,
  subject: string,
): Promise<QuestionImportPreview> {
  if (active >= 2 || buffer.length > 5 * 1024 * 1024) throw new Error('Batas impor');
  const url = new URL(
    import.meta.url.endsWith('.ts') ? './parse-worker.ts' : './parse-worker.js',
    import.meta.url,
  );
  const worker = new Worker(url, {
    workerData: { format, buffer, subject },
    execArgv: [],
    env: {},
    resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 },
  });
  active++;
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<QuestionImportPreview>((resolve, reject) => {
      const fail = () => reject(new Error('Impor gagal'));
      timer = setTimeout(fail, 8000);
      worker.once('message', resolve);
      worker.once('error', fail);
      worker.once('exit', fail);
    });
  } finally {
    clearTimeout(timer);
    try {
      await worker.terminate();
    } finally {
      active--;
    }
  }
}
