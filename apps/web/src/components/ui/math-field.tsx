import * as React from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { Field, FieldLabel } from './field';
import { InputGroup } from './input-group';
import { mathRuns } from '@/lib/auto-math';
import { cn } from '@/lib/utils';

// Simpan tulisan guru di data-source. Teks visual dan MathML dari KaTeX
// tidak boleh ikut tersalin ke data soal.
function sourceOf(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
  if (node instanceof HTMLElement && node.dataset.source !== undefined) return node.dataset.source;
  if (node instanceof HTMLBRElement) return '\n';
  return Array.from(node.childNodes, sourceOf).join('');
}
function selectionOf(root: HTMLElement) {
  const sel = window.getSelection();
  if (!sel?.rangeCount || !root.contains(sel.anchorNode) || !root.contains(sel.focusNode)) return;
  const range = sel.getRangeAt(0);
  const prefix = document.createRange();
  prefix.selectNodeContents(root);
  const offset = (n: Node, i: number) => {
    prefix.setEnd(n, i);
    return sourceOf(prefix.cloneContents()).length;
  };
  return {
    start: offset(range.startContainer, range.startOffset),
    end: offset(range.endContainer, range.endOffset),
  };
}
function caretAt(root: HTMLElement, index: number) {
  const sel = window.getSelection();
  let indexLeft = index;
  for (const [i, node] of Array.from(root.childNodes).entries()) {
    const size = sourceOf(node).length;
    if (indexLeft <= size) {
      if (node.nodeType === Node.TEXT_NODE) sel?.collapse(node, indexLeft);
      else sel?.collapse(root, indexLeft === 0 ? i : i + 1);
      return;
    }
    indexLeft -= size;
  }
  sel?.collapse(root, root.childNodes.length);
}
function paint(root: HTMLElement, text: string, auto: boolean, caret?: number, editing?: number) {
  const fragment = document.createDocumentFragment();
  let last = 0;
  for (const run of mathRuns(text, auto)) {
    if (editing !== undefined && run.start <= editing && editing <= run.end) continue;
    const atom = document.createElement('span');
    try {
      katex.render(run.tex, atom, {
        throwOnError: true,
        trust: false,
        maxSize: 12,
        maxExpand: 500,
        strict: false,
        displayMode: !!run.display,
      });
    } catch {
      continue;
    }
    atom.dataset.source = run.source;
    atom.contentEditable = 'false';
    atom.className = 'formula-atom';
    atom.title = 'Klik untuk mengedit';
    fragment.append(text.slice(last, run.start), atom);
    last = run.end;
  }
  if (last < text.length) fragment.append(text.slice(last));
  root.replaceChildren(fragment);
  if (caret !== undefined && root === document.activeElement) caretAt(root, caret);
}
export type FormulaInsert = (formula: string) => void;
type Props = {
  insertRef?: React.Ref<FormulaInsert>;
  label?: string;
  'aria-label'?: string;
  id?: string;
  value: string;
  onValueChange: (text: string) => void;
  automatic: boolean;
  placeholder?: string;
  multiline?: boolean;
  className?: string;
  disabled?: boolean;
};
export function MathField({
  insertRef,
  label,
  'aria-label': ariaLabel,
  id,
  value,
  onValueChange,
  automatic,
  placeholder,
  multiline = false,
  className,
  disabled,
}: Props) {
  const root = React.useRef<HTMLDivElement>(null);
  const lastRange = React.useRef<{ start: number; end: number } | undefined>(undefined);
  const composing = React.useRef(false);
  const timer = React.useRef<number | undefined>(undefined);
  const current = React.useRef(value);
  const undo = React.useRef<{ text: string; caret: number }[]>([]);
  const redo = React.useRef<{ text: string; caret: number }[]>([]);
  const autoId = React.useId();
  const control = id ?? autoId;
  const previousMode = React.useRef<boolean | undefined>(undefined);
  React.useLayoutEffect(() => {
    if (!root.current) return;
    if (previousMode.current !== automatic || current.current !== value) {
      window.clearTimeout(timer.current);
      current.current = value;
      previousMode.current = automatic;
      paint(root.current, value, automatic);
    }
  }, [value, automatic]);
  React.useEffect(() => () => window.clearTimeout(timer.current), []);
  React.useImperativeHandle(insertRef, () => (formula) => {
    const el = root.current;
    if (!el || disabled) return;
    const text = current.current;
    const { start, end } = lastRange.current ?? { start: text.length, end: text.length };
    const left = text.slice(0, start);
    const right = text.slice(end);
    const added = (left && !/\s$/.test(left) ? ' ' : '') + formula + (right && !/^\s/.test(right) ? ' ' : '');
    el.focus();
    commit(left + added + right, start + added.length, true);
  });
  function commit(text: string, caret: number, immediate = false) {
    const el = root.current;
    if (!el) return;
    const before = current.current;
    window.clearTimeout(timer.current);
    if (before !== text) {
      undo.current.push({
        text: before,
        caret: Math.max(0, Math.min(before.length, caret + before.length - text.length)),
      });
      if (undo.current.length > 100) undo.current.shift();
      redo.current = [];
      current.current = text;
      onValueChange(text);
    }
    if (immediate) paint(el, text, automatic, caret, caret);
    timer.current = window.setTimeout(() => {
      if (composing.current || !el.isConnected) return;
      const sel = selectionOf(el);
      if (!sel || sel.start !== sel.end) return;
      const runs = mathRuns(text, automatic);
      if (!runs.length && !el.querySelector('[data-source]')) return;
      const inside = runs.some((r) => r.start < sel.start && sel.start < r.end);
      paint(el, text, automatic, sel.start, inside ? sel.start : undefined);
    }, 240);
  }
  function input() {
    const el = root.current;
    if (!el || composing.current) return;
    const text = sourceOf(el).replaceAll('\u00a0', ' ');
    if (el.innerHTML === '<br>') {
      el.replaceChildren();
      commit('', 0);
      return;
    }
    commit(text, selectionOf(el)?.end ?? text.length);
  }
  function insert(str: string) {
    const el = root.current;
    if (!el) return;
    const sel = selectionOf(el);
    if (!sel) return;
    const text = current.current;
    const part = multiline ? str.replace(/\r\n?/g, '\n') : str.replace(/[\r\n]+/g, ' ');
    commit(text.slice(0, sel.start) + part + text.slice(sel.end), sel.start + part.length, true);
  }
  function restore(back: boolean) {
    const el = root.current;
    if (!el) return;
    const from = back ? undo : redo,
      to = back ? redo : undo;
    const state = from.current.pop();
    if (!state) return;
    window.clearTimeout(timer.current);
    to.current.push({ text: current.current, caret: selectionOf(el)?.end ?? 0 });
    current.current = state.text;
    onValueChange(state.text);
    paint(el, state.text, automatic, state.caret, state.caret);
  }
  return (
    <Field className={cn('min-w-0', className)}>
      {label && (
        <FieldLabel id={control + '-label'} onClick={() => root.current?.focus()}>
          {label}
        </FieldLabel>
      )}
      <InputGroup className="math-group">
        <div
          ref={root}
          id={control}
          data-slot="input-group-control"
          role="textbox"
          aria-multiline={multiline}
          aria-disabled={disabled}
          contentEditable={!disabled}
          suppressContentEditableWarning
          spellCheck={false}
          aria-label={ariaLabel}
          aria-labelledby={label ? control + '-label' : undefined}
          data-placeholder={placeholder}
          className={cn('math-field', multiline && 'is-multiline')}
          onCompositionStart={() => {
            composing.current = true;
            window.clearTimeout(timer.current);
          }}
          onCompositionEnd={() => {
            composing.current = false;
            input();
          }}
          onInput={input}
          onBlur={(e) => {
            lastRange.current = selectionOf(e.currentTarget);
            window.clearTimeout(timer.current);
            if (root.current && !composing.current) paint(root.current, current.current, automatic);
          }}
          onPaste={(e) => {
            e.preventDefault();
            insert(e.clipboardData.getData('text/plain'));
          }}
          onDrop={(e) => e.preventDefault()}
          onCopy={(e) => {
            const sel = selectionOf(e.currentTarget);
            if (sel) {
              e.preventDefault();
              e.clipboardData.setData('text/plain', current.current.slice(sel.start, sel.end));
            }
          }}
          onCut={(e) => {
            const sel = selectionOf(e.currentTarget);
            if (sel) {
              e.preventDefault();
              e.clipboardData.setData('text/plain', current.current.slice(sel.start, sel.end));
              insert('');
            }
          }}
          onPointerDown={(e) => {
            const node = (e.target as HTMLElement).closest<HTMLElement>('[data-source]');
            if (!node || disabled) return;
            e.preventDefault();
            window.clearTimeout(timer.current);
            const el = e.currentTarget;
            el.focus();
            const range = document.createRange();
            range.selectNodeContents(el);
            range.setEndAfter(node);
            const end = sourceOf(range.cloneContents()).length;
            paint(el, current.current, automatic, end, end);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || disabled) return;
            if ((e.ctrlKey || e.metaKey) && ['z', 'y'].includes(e.key.toLowerCase())) {
              e.preventDefault();
              restore(e.key.toLowerCase() === 'z' && !e.shiftKey);
              return;
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              if (multiline) insert('\n');
              return;
            }
            if (!['Backspace', 'Delete'].includes(e.key)) return;
            const el = e.currentTarget;
            const sel = selectionOf(el);
            if (!sel || sel.start !== sel.end || !el.querySelector('[data-source]')) return;
            const offset = sel.start;
            let cursor = 0;
            const atFormula = Array.from(el.childNodes).some((node) => {
              const start = cursor;
              cursor += sourceOf(node).length;
              return (
                node instanceof HTMLElement &&
                node.hasAttribute('data-source') &&
                (e.key === 'Backspace' ? cursor === offset : start === offset)
              );
            });
            if (atFormula) {
              e.preventDefault();
              window.clearTimeout(timer.current);
              paint(el, current.current, automatic, offset, offset);
            }
          }}
        />
      </InputGroup>
    </Field>
  );
}
