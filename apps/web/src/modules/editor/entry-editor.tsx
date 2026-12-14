'use client';

import type { EntryResponse, TiptapDoc } from '@lifebook/shared';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import { AlertTriangleIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { editorExtensions } from './editor-extensions';
import { deleteDraft, readDraft, resolveDraft, type EntryDraft } from './entry-drafts';
import {
  useEntryAutosave,
  type EntryStore,
  type EntryTarget,
  type SaveStatus,
} from './use-entry-autosave';

const STATUS_TEXT: Record<SaveStatus, string> = {
  idle: '',
  pending: 'Unsaved changes',
  saving: 'Saving…',
  saved: 'Saved',
  offline: 'Offline · kept on this device',
  error: 'Couldn’t save',
  conflict: 'Not saved · changed elsewhere',
};

const EMPTY_DOC: TiptapDoc = { type: 'doc', content: [{ type: 'paragraph' }] };

interface EntryEditorProps extends EntryTarget {
  /** The saved entry, or null for a new one. Read once on mount. */
  entry: EntryResponse | null;
  /** A local draft that has no saved entry yet. */
  draft?: EntryDraft | undefined;
  /** Accessible name, e.g. "Entry at 9:41 AM". */
  label: string;
  /** Shown above the text: the capture time. */
  heading: string;
  onSaved: (entry: EntryResponse) => void;
  /** Called when this editor gains focus, so the page toolbar can control it. */
  onFocusEditor: (editor: Editor) => void;
  autoFocus?: boolean;
  /** Extra controls in the entry's header, such as opening its insight. */
  actions?: ReactNode;
  /** Where the entry is saved; the server's text store by default. */
  store?: EntryStore;
}

/** A notebook-style rich-text editor for one text entry, with autosave and conflict handling. */
export function EntryEditor({
  entryId,
  diaryId,
  entryDate,
  entry,
  draft,
  label,
  heading,
  onSaved,
  onFocusEditor,
  autoFocus = false,
  actions,
  store,
}: EntryEditorProps) {
  const [initial] = useState(() => ({
    content: draft?.content ?? entry?.content ?? EMPTY_DOC,
    version: entry?.version,
    capture: entry
      ? { recordedAt: entry.recordedAt, tzOffsetMinutes: entry.tzOffsetMinutes }
      : draft && { recordedAt: draft.recordedAt, tzOffsetMinutes: draft.tzOffsetMinutes },
  }));
  const autosave = useEntryAutosave({
    entryId,
    diaryId,
    entryDate,
    initialVersion: initial.version,
    initialCapture: initial.capture,
    onSaved,
    store,
  });
  const { change, markConflict } = autosave;

  const editor = useEditor({
    extensions: editorExtensions,
    content: initial.content,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: 'lb-prose',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': `${label} text`,
      },
    },
    autofocus: autoFocus ? 'end' : false,
    onFocus: ({ editor: e }) => {
      onFocusEditor(e);
    },
    onCreate: ({ editor: e }) => {
      if (autoFocus) onFocusEditor(e);
    },
    onUpdate: ({ editor: e }) => {
      change(e.getJSON() as TiptapDoc);
    },
  });

  // Bring back unsaved text from an earlier visit (reload, crash or offline).
  const restored = useRef(false);
  useEffect(() => {
    if (!editor || restored.current) return;
    restored.current = true;
    if (store?.drafts === false) return;
    if (draft) {
      // A draft-only entry was loaded with the draft's text already.
      change(draft.content);
      return;
    }
    void readDraft(entryId).then((saved) => {
      const decision = resolveDraft(saved, entry);
      if (!saved || decision === 'none') return;
      if (decision === 'discard') {
        void deleteDraft(entryId);
        return;
      }
      editor.commands.setContent(saved.content, { emitUpdate: false });
      if (decision === 'restore') change(saved.content);
      else markConflict(saved.content);
    });
  }, [editor, draft, entry, entryId, change, markConflict, store?.drafts]);

  const [resolving, setResolving] = useState(false);
  const resolve = async (side: 'mine' | 'latest') => {
    setResolving(true);
    try {
      if (side === 'mine') await autosave.keepMine();
      else {
        const latest = await autosave.takeLatest();
        editor?.commands.setContent(latest.content ?? EMPTY_DOC, { emitUpdate: false });
      }
    } catch {
      toast.error('Couldn’t reach the server. Try again in a moment.');
    } finally {
      setResolving(false);
    }
  };

  if (!editor) return <div className="min-h-16" aria-busy />;

  return (
    <article aria-label={label}>
      <header className="flex h-8 items-center justify-between gap-3 font-sans text-xs leading-8">
        <span className="text-paper-ink/60">{heading}</span>
        <span className="flex items-center gap-2">
          <span className="text-paper-ink/60" role="status" aria-live="polite">
            {STATUS_TEXT[autosave.status]}
          </span>
          {actions}
        </span>
      </header>
      {autosave.conflict && (
        <Alert variant="warning" className="my-2 font-sans leading-normal">
          <AlertTriangleIcon />
          <div className="grid flex-1 gap-2">
            <p>
              <strong>This entry was changed in another tab or device.</strong> Your changes are
              kept on this device but not saved. Choose which version to keep.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={resolving} onClick={() => void resolve('mine')}>
                Keep my version
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={resolving}
                onClick={() => void resolve('latest')}
              >
                Load latest
              </Button>
            </div>
          </div>
        </Alert>
      )}
      <EditorContent editor={editor} />
    </article>
  );
}
