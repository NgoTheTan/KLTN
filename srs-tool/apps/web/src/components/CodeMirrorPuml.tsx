import { useEffect, useRef } from 'react';
import { EditorState, Compartment } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { useI18n } from '../i18n/I18nProvider';

interface CodeMirrorPumlProps {
  value: string;
  onChange: (val: string) => void;
  errorLine?: number | null;
  readOnly?: boolean;
  onSaveShortcut?: () => void;
}

const lightEditorTheme = EditorView.theme({
  '&': {
    backgroundColor: 'var(--color-surface)',
    color: 'var(--color-ink)',
    height: '100%',
  },
  '.cm-content': {
    caretColor: 'var(--color-accent)',
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--color-accent)',
  },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
    backgroundColor: 'var(--color-accent-selection)',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--color-canvas)',
    color: 'var(--color-ink-muted)',
    borderRight: '1px solid var(--color-border-subtle)',
  },
  '.cm-activeLine': {
    backgroundColor: 'var(--color-canvas)',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'var(--color-accent-soft)',
    color: 'var(--color-accent-ink)',
  },
});

export function CodeMirrorPuml({
  value,
  onChange,
  errorLine,
  readOnly = false,
  onSaveShortcut,
}: CodeMirrorPumlProps) {
  const { t } = useI18n();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const readOnlyComp = useRef(new Compartment());
  const ariaLabelComp = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSaveShortcut);
  onChangeRef.current = onChange;
  onSaveRef.current = onSaveShortcut;

  useEffect(() => {
    if (!hostRef.current) return;

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        history(),
        keymap.of([
          {
            key: 'Mod-s',
            run: () => {
              onSaveRef.current?.();
              return true;
            },
          },
          ...defaultKeymap,
          ...historyKeymap,
        ]),
        lightEditorTheme,
        readOnlyComp.current.of(EditorState.readOnly.of(readOnly)),
        ariaLabelComp.current.of(
          EditorView.contentAttributes.of({ 'aria-label': t.diagramEditor.title }),
        ),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: hostRef.current,
    });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const currentDoc = view.state.doc.toString();
    if (value !== currentDoc) {
      view.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: value },
      });
    }
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: readOnlyComp.current.reconfigure(EditorState.readOnly.of(readOnly)),
    });
  }, [readOnly]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: ariaLabelComp.current.reconfigure(
        EditorView.contentAttributes.of({ 'aria-label': t.diagramEditor.title }),
      ),
    });
  }, [t.diagramEditor.title]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || !errorLine || errorLine < 1) return;
    const lineCount = view.state.doc.lines;
    if (errorLine <= lineCount) {
      const line = view.state.doc.line(errorLine);
      view.dispatch({
        selection: { anchor: line.from },
        effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
      });
    }
  }, [errorLine]);

  return (
    <div className="cm-wrapper flex h-full flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface shadow-xs transition-shadow">
      <div className="flex items-center justify-between border-b border-border-subtle bg-canvas px-3 py-1.5 text-xs font-mono text-ink-muted">
        <span>PlantUML</span>
        <span role="status" aria-live="polite" className="inline-flex items-center">
          {errorLine ? (
            <span className="rounded bg-danger-soft px-2 py-0.5 text-danger-ink border border-danger-border tabular-nums">
              {t.diagramEditor.errorLineLabel} {errorLine}
            </span>
          ) : (
            <span className="text-success-ink font-medium">{t.diagramEditor.sandboxBadge}</span>
          )}
        </span>
      </div>
      <div ref={hostRef} className="flex-1 overflow-auto text-left" />
    </div>
  );
}
