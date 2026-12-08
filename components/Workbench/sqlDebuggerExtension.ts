import { RangeSet, StateEffect, StateField, type Text } from '@codemirror/state';
import { Decoration, EditorView, gutter, GutterMarker, ViewPlugin, type DecorationSet } from '@codemirror/view';
import { planSqlInspections, statementAtCursor, statementsForEditor, type SqlInspection } from '../../services/workbench/sqlDebugger';
import type { SourceSpan } from '../../services/dataflow/logicalRelationFlowTypes';

type LineAction = { label: string; icon: string; run: () => void; reason?: string };

class SqlActionMarker extends GutterMarker {
  constructor(private readonly actions: LineAction[]) { super(); }

  toDOM() {
    const line = document.createElement('span');
    line.className = 'cm-sql-actions';
    for (const action of this.actions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = action.icon;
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
  let cachedDocument: Text | undefined;
  let cachedMarkers: RangeSet<GutterMarker>;
  return [
    stageHighlight, pendingHighlight,
    gutter({
      class: 'cm-sql-debug-gutter',
      markers(view) {
        if (cachedDocument === view.state.doc) return cachedMarkers;
        const sql = view.state.doc.toString();
        const lines = new Map<number, LineAction[]>();
        const append = (offset: number, action: LineAction) => {
          const start = view.state.doc.lineAt(offset).from;
          const actions = lines.get(start) || [];
          actions.push(action);
          lines.set(start, actions);
        };
        statementsForEditor(sql).forEach((statement, index) => {
          append(statement.sourceSpan.start, {
            label: '运行语句 ' + (index + 1), icon: '▶',
            run: () => run(statement.sql, statement.sourceSpan.start, sql),
          });
        });
        planSqlInspections(sql).forEach(stage => append(stage.span.start, {
          label: '检查 CTE ' + stage.name, icon: '◉', reason: stage.reason,
          run: () => inspect(stage, sql),
        }));
        cachedDocument = view.state.doc;
        cachedMarkers = RangeSet.of([...lines].map(([from, actions]) => new SqlActionMarker(actions).range(from)), true);
        return cachedMarkers;
      },
    }),
    EditorView.theme({
      '.cm-sql-actions': { display: 'inline-flex', gap: '2px', padding: '0 4px' },
      '.cm-sql-actions button': { minWidth: '16px', color: 'var(--monokai-accent)', cursor: 'pointer' },
      '.cm-sql-actions button:disabled': { color: 'var(--monokai-comment)', cursor: 'not-allowed' },
      '.cm-sql-actions button:focus-visible': { outline: '1px solid var(--monokai-accent)' },
      '.cm-sql-target': { background: 'color-mix(in srgb, var(--monokai-accent) 12%, transparent)' },
      '.cm-sql-stage': { background: 'color-mix(in srgb, var(--monokai-cyan) 16%, transparent)' },
      '.cm-sql-failed': { background: 'color-mix(in srgb, var(--monokai-pink) 25%, transparent)', textDecoration: 'underline' },
    }),
  ];
}
