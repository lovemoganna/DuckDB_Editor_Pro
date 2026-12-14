import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSqlSearch } from './SqlSearchPanel';
import CodeMirror, { type ReactCodeMirrorRef } from '@uiw/react-codemirror';
import { historyField } from '@codemirror/commands';
import type { EditorView } from '@codemirror/view';

const fields = { history: historyField };
export type SqlEditorSessions = Map<string, {
  json: ReturnType<EditorView['state']['toJSON']>;
  scroll: ReturnType<EditorView['scrollSnapshot']>;
}>;

type Props = React.ComponentPropsWithoutRef<typeof CodeMirror> & {
  tabId: string;
  sessions: SqlEditorSessions;
};

// Mount a separate view for each active tab. UIW can defer external value
// replacements during typing, so a shared view can execute another tab's SQL.
export const SqlTabEditor = React.forwardRef<ReactCodeMirrorRef, Props>(
  function SqlTabEditor({ tabId, sessions, onCreateEditor, ...props }, ref) {
    const current = useRef<EditorView | null>(null);
    const { extension, panel } = useSqlSearch();
    const extensions = useMemo(() => [...(props.extensions ?? []), extension], [props.extensions, extension]);
    const [saved] = useState(() => {
      const entry = sessions.get(tabId);
      return entry && entry.json.doc === props.value ? entry : undefined;
    });

    useLayoutEffect(() => {
      sessions.delete(tabId);
      return () => {
        const view = current.current;
        if (!view) return;
        sessions.set(tabId, {
          json: view.state.toJSON(fields),
          scroll: view.scrollSnapshot(),
        });
      };
    }, [sessions, tabId]);

    return <><CodeMirror {...props} extensions={extensions} ref={ref}
      initialState={saved && { json: saved.json, fields }}
      onCreateEditor={(view, state) => {
        current.current = view;
        onCreateEditor?.(view, state);
        if (saved) view.dispatch({ effects: saved.scroll });
      }}
    />{panel}</>;
  },
);

