import { parentPort, workerData } from 'node:worker_threads';
import yauzl from 'yauzl';
import { readSheet } from 'read-excel-file/node';
import mammoth from 'mammoth';
import {
  parseQuestionCsv,
  parseQuestionJson,
  parseQuestionDocxText,
  parseQuestionXmlAuto,
  parseQuestionSpreadsheetRows,
} from '@karizmi/shared';

// Baca bergiliran. Batasi ukuran nyata hasil dekompresi dan ukuran deklarasi.
function validateZip(buffer: Buffer) {
  return new Promise<void>((resolve, reject) => {
    yauzl.fromBuffer(
      buffer,
      { lazyEntries: true, validateEntrySizes: true, strictFileNames: true },
      (err, zip) => {
        if (err || !zip) return reject(err);
        const max = 24 * 1024 * 1024;
        const seen = new Set<string>();
        let total = 0;
        const fail = () => {
          zip.close();
          reject(new Error('Arsip tidak valid'));
        };
        if (zip.entryCount > 512) return fail();
        zip.on('error', fail);
        zip.on('end', resolve);
        zip.on('entry', (entry) => {
          if (entry.isEncrypted() || seen.has(entry.fileName) || entry.uncompressedSize > max - total)
            return fail();
          seen.add(entry.fileName);
          zip.openReadStream(entry, (err, stream) => {
            if (err || !stream) return fail();
            stream.on('error', fail);
            stream.on('data', (chunk: Buffer) => {
              total += chunk.length;
              if (total > max) {
                stream.destroy();
                fail();
              }
            });
            stream.on('end', () => zip.readEntry());
          });
        });
        zip.readEntry();
      },
    );
  });
}

async function parse() {
  const { format, subject } = workerData;
  const buffer = Buffer.from(workerData.buffer);
  if (format === 'XLSX' || format === 'DOCX') await validateZip(buffer);
  switch (format) {
    case 'XLSX': {
      const [headers, ...data] = await readSheet(buffer, 1);
      if (!headers || headers.length > 128 || data.length > 500) throw new Error('Batas lembar kerja');
      return parseQuestionSpreadsheetRows(
        data.map((row) => Object.fromEntries(headers.map((key, i) => [String(key ?? ''), row[i] ?? '']))),
        subject,
      );
    }
    case 'DOCX':
      return parseQuestionDocxText((await mammoth.extractRawText({ buffer })).value, subject);
    case 'DOCX_TEXT':
      return parseQuestionDocxText(buffer.toString(), subject);
    case 'CSV':
      return parseQuestionCsv(buffer.toString(), subject);
    case 'JSON':
      return parseQuestionJson(buffer.toString(), subject);
    case 'QTI_XML':
    case 'MOODLE_XML':
    case 'XML':
      return parseQuestionXmlAuto(buffer.toString(), subject);
    default:
      throw new Error('Format impor tidak dikenal');
  }
}
const result = await parse();
if (result.valid.length > 500 || JSON.stringify(result).length > 6000000)
  throw new Error('Batas hasil impor');
parentPort!.postMessage(result);
