import { RangeSet, StateEffect, StateField, type Text } from '@codemirror/state';
import { Decoration, EditorView, gutter, GutterMarker, ViewPlugin, type DecorationSet } from '@codemirror/view';
import { planSqlInspections, statementAtCursor, statementsForEditor, type SqlInspection } from '../../services/workbench/sqlDebugger';
import type { SourceSpan } from '../../services/dataflow/logicalRelationFlowTypes';

type LineAction = { label: string; icon: 'run' | 'inspect'; run: () => void; reason?: string };

class SqlActionMarker extends GutterMarker {
  constructor(private readonly actions: LineAction[], private readonly adjacent: boolean) { super(); }

  toDOM() {
    const line = document.createElement('span');
    line.className = this.adjacent ? 'cm-sql-actions cm-sql-adjacent' : 'cm-sql-actions';
    for (const action of this.actions) {
      const button = document.createElement('button');
      button.type = 'button';
      // CodeMirror owns this DOM. Use scalable paths instead of font-dependent glyphs.
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 16 16');
      svg.setAttribute('width', '14');
      svg.setAttribute('height', '14');
      svg.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS(svg.namespaceURI, 'path');
      const run = action.icon === 'run';
      path.setAttribute('d', run ? 'M4 3L13 8L4 13Z' : 'M11 7a4.5 4.5 0 1 1-9 0a4.5 4.5 0 1 1 9 0M10 10l4 4');
      path.setAttribute('fill', run ? 'currentColor' : 'none');
      path.setAttribute('stroke', 'currentColor');
      path.setAttribute('stroke-width', run ? '1' : '1.7');
      path.setAttribute('stroke-linejoin', 'round');
      path.setAttribute('stroke-linecap', 'round');
      svg.append(path);
      button.append(svg);
      button.setAttribute('aria-label', action.label);
      button.title = action.reason || action.label;
      button.disabled = Boolean(action.reason);
      button.addEventListener('click', action.run);
      line.append(button);
    }
    queueMicrotask(() => {
      const gutters = line.closest('.cm-gutters');
      if (!gutters?.hasAttribute('aria-hidden')) return;
      gutters.querySelectorAll('.cm-gutter:not(.cm-sql-debug-gutter)').forEach(gutterElement => {
        gutterElement.setAttribute('aria-hidden', 'true');
      });
      gutters.removeAttribute('aria-hidden');
    });
    return line;
  }
}

export const showSqlStage = StateEffect.define<{ span: SourceSpan; error: boolean } | null>();
const stageHighlight = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(previous, transaction) {
    const effect = transaction.effects.find(item => item.is(showSqlStage));
    if (!effect) return transaction.docChanged ? Decoration.none : previous;
    if (!effect.is(showSqlStage) || !effect.value) return Decoration.none;
    const { span, error } = effect.value;
    if (span.end > transaction.newDoc.length || span.end <= span.start) return Decoration.none;
    return Decoration.set(Decoration.mark({ class: error ? 'cm-sql-failed' : 'cm-sql-stage' }).range(span.start, span.end));
  },
  provide: field => EditorView.decorations.from(field),
});

const pendingHighlight = ViewPlugin.fromClass(class {
  decorations: DecorationSet = Decoration.none;
  constructor(view: EditorView) { this.refresh(view); }
  update(update: { docChanged: boolean; selectionSet: boolean; view: EditorView }) {
    if (update.docChanged || update.selectionSet) this.refresh(update.view);
  }
  refresh(view: EditorView) {
    const selection = view.state.selection.main;
    const current = selection.empty ? statementAtCursor(view.state.doc.toString(), selection.head)?.sourceSpan : {
      start: selection.from, end: selection.to,
    };
    this.decorations = current ? Decoration.set(Decoration.mark({ class: 'cm-sql-target' }).range(current.start, current.end)) : Decoration.none;
  }
}, { decorations: value => value.decorations });

export function sqlDebuggerExtension(
  run: (sql: string, offset: number, document: string) => void,
  inspect: (stage: SqlInspection, document: string) => void,
) {
  const buildActions = (doc: Text) => {
    const sql = doc.toString();
    const lines = new Map<number, LineAction[]>();
    const append = (offset: number, action: LineAction) => {
      const start = doc.lineAt(offset).from;
      const actions = lines.get(start) || [];
      actions.push(action);
      lines.set(start, actions);
    };
    statementsForEditor(sql).forEach((statement, index) => {
      append(statement.sourceSpan.start, {
        label: '运行语句 ' + (index + 1), icon: 'run',
        run: () => run(statement.sql, statement.sourceSpan.start, sql),
      });
    });
    planSqlInspections(sql).forEach(stage => append(stage.span.start, {
      label: '检查 CTE ' + stage.name, icon: 'inspect', reason: stage.reason,
      run: () => inspect(stage, sql),
    }));
    const spacing = Decoration.line({ attributes: { class: 'cm-sql-adjacent' } });
    const adjacent = new Set<number>();
    // Preserve ordinary SQL line spacing. Only neighboring action buttons
    // need extra height to keep their pointer targets separate.
    for (const from of lines.keys()) {
      const next = doc.lineAt(from).to + 1;
      if (lines.has(next)) {
        adjacent.add(from);
        adjacent.add(next);
      }
    }
    return {
      markers: RangeSet.of([...lines].map(([from, actions]) =>
        new SqlActionMarker(actions, adjacent.has(from)).range(from)), true),
      spacing: Decoration.set([...adjacent].map(from => spacing.range(from)), true),
    };
  };
  const actions = StateField.define<ReturnType<typeof buildActions>>({
    create: state => buildActions(state.doc),
    update: (previous, tr) => tr.docChanged ? buildActions(tr.newDoc) : previous,
    provide: field => EditorView.decorations.from(field, value => value.spacing),
  });
  return [
    stageHighlight, pendingHighlight, actions,
    gutter({
      class: 'cm-sql-debug-gutter',
      markers: view => view.state.field(actions).markers,
    }),
    EditorView.theme({
      '.cm-line.cm-sql-adjacent': { lineHeight: 'max(24px, 1.6em) !important' },
      '.cm-sql-actions.cm-sql-adjacent button': { minHeight: '24px' },
      '.cm-sql-actions': { display: 'inline-flex', gap: '2px', padding: '0 3px', verticalAlign: 'top' },
      '.cm-sql-actions button': { display: 'inline-grid', placeItems: 'center', minWidth: '24px', height: '1.6em', borderRadius: '3px', color: 'var(--monokai-accent)', cursor: 'pointer' },
      '.cm-sql-actions button:enabled:hover': { background: 'var(--monokai-hover)' },
      '.cm-sql-actions button:disabled': { color: 'var(--monokai-comment)', cursor: 'not-allowed' },
      '.cm-sql-actions button:focus-visible': { outline: '1px solid var(--monokai-accent)' },
      '.cm-sql-target': { backgroundColor: 'color-mix(in srgb, var(--monokai-accent) 3%, transparent)' },
      '.cm-line:has(.cm-sql-stage)': { boxShadow: 'inset 2px 0 var(--monokai-cyan)' },
      '.cm-sql-stage': { backgroundColor: 'color-mix(in srgb, var(--monokai-cyan) 2%, transparent)' },
      '.cm-sql-failed': { textDecoration: 'wavy underline var(--monokai-pink)' },
    }),
  ];
}
