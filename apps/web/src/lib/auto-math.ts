// Hanya bagian dengan struktur matematika yang jelas yang diubah. Posisi
// merujuk ke tulisan asli supaya guru bisa mengoreksi rumus langsung di bidang.
export type MathRun = {
  start: number;
  end: number;
  source: string;
  tex: string;
  explicit: boolean;
  display?: boolean;
};
type Token = { v: string; start: number; end: number };
type Expr = { tex: string; math: boolean; group?: string };
const numbers: Record<string, number> = Object.fromEntries(
  'nol satu dua tiga empat lima enam tujuh delapan sembilan sepuluh sebelas'.split(' ').map((n, i) => [n, i]),
);
const words: Record<string, string> = {
  ditambah: '+',
  tambah: '+',
  plus: '+',
  dikurangi: '-',
  kurang: '-',
  minus: '-',
  kali: '×',
  dikali: '×',
  dikalikan: '×',
  bagi: '/',
  per: '/',
  dibagi: '/',
  pangkat: '^',
  berpangkat: '^',
  plusminus: '±',
  derajat: '°',
  persen: '%',
  kuadrat: '²',
  kubik: '³',
  akar: '√',
  sqrt: '√',
  akar3: '∛',
  cbrt: '∛',
  sinus: 'sin',
  cosinus: 'cos',
  kosinus: 'cos',
  tangen: 'tan',
  'tidak sama dengan': '≠',
  'sama dengan': '=',
  'lebih kecil dari': '<',
  'lebih besar dari': '>',
  'lebih dari': '>',
  'kurang dari': '<',
  'lebih besar dari atau sama dengan': '≥',
  'lebih kecil dari atau sama dengan': '≤',
  'lebih besar sama dengan': '≥',
  'lebih kecil sama dengan': '≤',
  'kurang dari atau sama dengan': '≤',
  'lebih dari atau sama dengan': '≥',
  'dikali dengan': '×',
  'dibagi dengan': '/',
  'akar pangkat 3 dari': '∛',
  'akar pangkat dua dari': '√',
  'akar pangkat 2 dari': '√',
  'akar kuadrat dari': '√',
  'akar kuadrat': '√',
  'akar dari': '√',
  'akar pangkat tiga dari': '∛',
  'akar pangkat tiga': '∛',
  'akar pangkat 3': '∛',
  seperdua: 'setengah',
  seperempat: 'seperempat',
  sepertiga: 'sepertiga',
  setengah: 'setengah',
  'dikalikan dengan': '×',
  'pangkat minus': '^-',
  'pangkat negatif': '^-',
  negatif: '-',
  '>=': '≥',
  '<=': '≤',
  '!=': '≠',
  '==': '=',
  '**': '^',
  '÷': '/',
  '−': '-',
  '*': '×',
  '·': '⋅',
};
const symbols: Record<string, string> = {
  pi: 'pi',
  π: 'pi',
  alfa: 'alpha',
  alpha: 'alpha',
  α: 'alpha',
  beta: 'beta',
  β: 'beta',
  γ: 'gamma',
  gamma: 'gamma',
  theta: 'theta',
  θ: 'theta',
  delta: 'delta',
  δ: 'delta',
  Δ: 'Delta',
  Σ: 'Sigma',
  sigma: 'sigma',
  σ: 'sigma',
  lambda: 'lambda',
  λ: 'lambda',
  '∞': 'infty',
  'tak hingga': 'infty',
  omega: 'omega',
  ω: 'omega',
  μ: 'mu',
};
const ops: Record<string, string> = {
  '×': '\\times ',
  '⋅': '\\cdot ',
  '≤': '\\le ',
  '≥': '\\ge ',
  '≠': '\\ne ',
  '±': '\\pm ',
  '≈': '\\approx ',
  '→': '\\to ',
  '∈': '\\in ',
};
const powers = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const owns = (object: object, k: string) => Object.hasOwn(object, k);
function tokenize(text: string, base: number) {
  const tokens: Token[] = [];
  const re =
    /https?:\/\/[^\s]+|[\w.+-]+@[\w.-]+|\d{1,4}[-/]\d{1,2}[-/]\d{1,4}(?!\d)|\b\d{4}[-/]\d{4}\b|\d+(?:[.,]\d+)?|[πΔΣλσθΩαβδγωμ]|[a-zA-Z]+|[⁰¹²³⁴⁵⁶⁷⁸⁹]+|>=|<=|!=|==|\*\*|[^\t ]/gu;
  for (const m of text.matchAll(re))
    tokens.push({ v: m[0], start: base + m.index, end: base + m.index + m[0].length });
  const out: Token[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const name = t.v.toLowerCase();
    let value = t.v;
    if (/^[a-z]+$/i.test(value)) {
      if (/^(sin|cos|tan|cot|log|ln|sec|csc|abs|exp)$/i.test(value)) value = name;
      for (let length = Math.min(6, tokens.length - i); length > 0; length--) {
        const phrase = tokens
          .slice(i, i + length)
          .map((x) => x.v.toLowerCase())
          .join(' ');
        if (owns(words, phrase) || owns(symbols, phrase)) {
          value = owns(words, phrase) ? words[phrase] : phrase;
          i += length - 1;
          break;
        }
      }
      if (owns(numbers, name)) {
        let num = numbers[name];
        const suffix = tokens[i + 1]?.v.toLowerCase();
        if (num > 0 && num <= 9 && ['belas', 'puluh', 'ratus', 'ribu'].includes(suffix)) {
          i++;
          num = suffix === 'belas' ? num + 10 : num * ({ puluh: 10, ratus: 100, ribu: 1000 }[suffix] ?? 1);
          const next = tokens[i + 1]?.v.toLowerCase();
          if (suffix !== 'belas' && owns(numbers, next) && numbers[next] < 10) {
            num += numbers[next];
            i++;
          }
        }
        value = String(num);
      }
    }
    if (owns(words, value)) value = words[value];
    out.push({ v: value, start: t.start, end: tokens[i].end });
  }
  return out;
}
function detect(tokens: Token[], start: number) {
  let pos = start;
  const next = () => tokens[pos]?.v ?? '';
  const read = () => tokens[pos++]?.v;
  function expr(min: number, depth: number): Expr | null {
    if (depth > 24 || pos - start > 120) return null;
    const word = next();
    if (!word) return null;
    read();
    let left: Expr;
    if (/^\d+([.,]\d+)?$/.test(word)) left = { tex: word.replace(',', '{,}'), math: false };
    else if (owns(symbols, word)) left = { tex: '\\' + symbols[word] + ' ', math: true };
    else if (/^[a-zA-Z]$/.test(word)) left = { tex: word, math: false };
    else if (word === '(' || word === '[') {
      const inner = expr(0, depth + 1);
      const end = word === '(' ? ')' : ']';
      if (!inner || next() !== end) return null;
      read();
      left = { tex: '\\left' + word + inner.tex + '\\right' + end, math: inner.math, group: inner.tex };
    } else if (word === '-' || word === '±') {
      const inner = expr(35, depth + 1);
      if (!inner) return null;
      left = { tex: (ops[word] ?? word) + inner.tex, math: inner.math };
    } else if (word === '√' || word === '∛' || /^(sin|cos|tan|cot|log|ln|sec|csc|abs|exp)$/.test(word)) {
      const inner = expr(35, depth + 1);
      if (!inner) return null;
      const arg = inner.group ?? inner.tex;
      left = {
        tex:
          word === '√' || word === '∛'
            ? '\\sqrt' + (word === '∛' ? '[3]' : '') + '{' + arg + '}'
            : word === 'abs'
              ? '\\left|' + arg + '\\right|'
              : '\\' + word + ' ' + inner.tex,
        math: true,
      };
    } else if (word === 'setengah' || word === 'seperempat' || word === 'sepertiga') {
      left = { tex: '\\frac{1}{' + { setengah: 2, seperempat: 4, sepertiga: 3 }[word] + '}', math: true };
    } else return null;
    while (pos < tokens.length && pos - start < 121) {
      const op = next();
      if (/^[⁰¹²³⁴⁵⁶⁷⁸⁹]+$/.test(op) || op === '°' || op === '%') {
        read();
        left = {
          tex:
            left.tex +
            (op === '°'
              ? '^{\\circ}'
              : op === '%'
                ? '\\%'
                : '^{' + Array.from(op, (n) => powers.indexOf(n)).join('') + '}'),
          math: true,
        };
        continue;
      }
      const prev = tokens[pos - 1];
      const timesX = (op === 'x' || op === 'X') && /^\d/.test(prev.v) && /^\d/.test(tokens[pos + 1]?.v ?? '');
      const implicit =
        !timesX &&
        prev.end === tokens[pos].start &&
        (/^([a-zA-Z]|π|√|\()$/.test(op) || owns(symbols, op)) &&
        !/^[A-Z]$/.test(op);
      const prec = implicit
        ? 32
        : timesX
          ? 30
          : /^([=<>≤≥≠≈→∈])$/.test(op)
            ? 10
            : /^[+±-]$/.test(op)
              ? 20
              : /^[×⋅/]$/.test(op)
                ? 30
                : /^(\^|\^-|_)$/.test(op)
                  ? 40
                  : 0;
      if (!prec || prec < min) break;
      const before = pos;
      if (!implicit) read();
      const right = expr(prec + (prec === 40 ? 0 : 1), depth + 1);
      if (!right) {
        pos = before;
        break;
      }
      const a = left.tex,
        b = right.tex;
      if (op === '/')
        left = { tex: '\\frac{' + (left.group ?? a) + '}{' + (right.group ?? b) + '}', math: true };
      else if (prec === 40)
        left = {
          tex: a + (op === '_' ? '_' : '^') + '{' + (op === '^-' ? '-' : '') + (right.group ?? b) + '}',
          math: true,
        };
      else
        left = {
          tex: a + (implicit ? '' : timesX ? '\\times ' : owns(ops, op) ? ops[op] : op) + b,
          math: !implicit || left.math || right.math || op === '(' || /^\d/.test(a),
        };
    }
    return left;
  }
  const result = expr(0, 0);
  if (!result?.math) return null;
  return { tex: result.tex.trim(), pos };
}

export function mathRuns(text: string, automatic = true) {
  const runs: MathRun[] = [];
  function plain(from: number, to: number) {
    if (!automatic || from >= to) return;
    const tokens = tokenize(text.slice(from, to), from);
    for (let i = 0; i < tokens.length; i++) {
      const start = tokens[i].start;
      const result = detect(tokens, i);
      if (!result) continue;
      const end = tokens[result.pos - 1].end;
      const source = text.slice(start, end);
      // Tahun, rentang tanggal, label kelas dan kata biasa bukan persamaan.
      if (
        /^\d{4}\s*-\s*\d{4}$|^[A-Z]\s*[-/]\s*[A-Z]$/.test(source) ||
        /^(setengah|seperdua|sepertiga|seperempat)$/i.test(source)
      )
        continue;
      if (
        /^\d+\s*-\s*\d+$/.test(source) &&
        /(?:halaman|hal|jam|pukul|tanggal|tgl|tahun|nomor|no|kelas|pasal)\.?\s*$/i.test(
          text.slice(Math.max(0, start - 14), start),
        )
      )
        continue;
      if (
        /^[A-Za-z]\s*[-+]\s*\d+$/.test(source) &&
        /kelas\s*$/i.test(text.slice(Math.max(0, start - 10), start))
      )
        continue;
      if (/^[A-Za-z]\s*[/-]\s*[A-Za-z]$/.test(source) && !/[xyzabc]/.test(source) && !source.includes('/'))
        continue;
      if (
        /^\d+\s*\/\s*\d+$/.test(source) &&
        /(tanggal|tgl)\s*$/i.test(text.slice(Math.max(0, start - 10), start))
      )
        continue;
      runs.push({ start, end, source, tex: result.tex, explicit: false });
      i = result.pos - 1;
    }
  }
  let offset = 0;
  for (const m of text.matchAll(/\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$|\\\((.+?)\\\)|\\\[([\s\S]+?)\\\]/g)) {
    plain(offset, m.index);
    offset = m.index + m[0].length;
    runs.push({
      start: m.index,
      end: offset,
      source: m[0],
      tex: m[1] ?? m[2] ?? m[3] ?? m[4],
      explicit: true,
      display: !!(m[1] || m[4]),
    });
  }
  plain(offset, text.length);
  return runs;
}
export function serializeMath(text: string, automatic = true) {
  let result = '',
    offset = 0;
  for (const run of mathRuns(text, automatic)) {
    const marker = run.display ? '$$' : '$';
    result += text.slice(offset, run.start) + marker + run.tex + marker;
    offset = run.end;
  }
  return result + text.slice(offset);
}
