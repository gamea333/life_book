'use client';

import { useEditorState, type Editor } from '@tiptap/react';
import {
  BoldIcon,
  CodeIcon,
  HighlighterIcon,
  ItalicIcon,
  LinkIcon,
  ListChecksIcon,
  ListIcon,
  ListOrderedIcon,
  QuoteIcon,
  Redo2Icon,
  StrikethroughIcon,
  UnderlineIcon,
  Undo2Icon,
  type LucideIcon,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/class-names';
import { normaliseLink } from './link-address';

interface ToolButtonProps {
  label: string;
  icon?: LucideIcon;
  text?: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

function ToolButton({ label, icon: Icon, text, active, disabled, onClick }: ToolButtonProps) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={cn('size-8', active && 'bg-accent text-accent-foreground')}
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      // Keep the editor's selection when clicking a tool.
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      onClick={onClick}
    >
      {Icon ? <Icon /> : <span className="text-xs font-semibold">{text}</span>}
    </Button>
  );
}

const Separator = () => <span aria-hidden className="bg-border mx-1 h-5 w-px" />;

/** Formatting limited to what entries may store (packages/shared tiptap allowlist). */
export function EditorToolbar({ editor }: { editor: Editor }) {
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      strike: e.isActive('strike'),
      highlight: e.isActive('highlight'),
      code: e.isActive('code'),
      link: e.isActive('link'),
      h1: e.isActive('heading', { level: 1 }),
      h2: e.isActive('heading', { level: 2 }),
      h3: e.isActive('heading', { level: 3 }),
      bulletList: e.isActive('bulletList'),
      orderedList: e.isActive('orderedList'),
      taskList: e.isActive('taskList'),
      blockquote: e.isActive('blockquote'),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
  const [linkOpen, setLinkOpen] = useState(false);
  const chain = () => editor.chain().focus();

  const groups: ReactNode[] = [
    <>
      <ToolButton
        label="Bold"
        icon={BoldIcon}
        active={state.bold}
        onClick={() => chain().toggleBold().run()}
      />
      <ToolButton
        label="Italic"
        icon={ItalicIcon}
        active={state.italic}
        onClick={() => chain().toggleItalic().run()}
      />
      <ToolButton
        label="Underline"
        icon={UnderlineIcon}
        active={state.underline}
        onClick={() => chain().toggleUnderline().run()}
      />
      <ToolButton
        label="Strikethrough"
        icon={StrikethroughIcon}
        active={state.strike}
        onClick={() => chain().toggleStrike().run()}
      />
      <ToolButton
        label="Highlight"
        icon={HighlighterIcon}
        active={state.highlight}
        onClick={() => chain().toggleHighlight().run()}
      />
      <ToolButton
        label="Inline code"
        icon={CodeIcon}
        active={state.code}
        onClick={() => chain().toggleCode().run()}
      />
      <ToolButton
        label="Link"
        icon={LinkIcon}
        active={state.link}
        onClick={() => {
          setLinkOpen(true);
        }}
      />
    </>,
    <>
      <ToolButton
        label="Heading 1"
        text="H1"
        active={state.h1}
        onClick={() => chain().toggleHeading({ level: 1 }).run()}
      />
      <ToolButton
        label="Heading 2"
        text="H2"
        active={state.h2}
        onClick={() => chain().toggleHeading({ level: 2 }).run()}
      />
      <ToolButton
        label="Heading 3"
        text="H3"
        active={state.h3}
        onClick={() => chain().toggleHeading({ level: 3 }).run()}
      />
    </>,
    <>
      <ToolButton
        label="Bulleted list"
        icon={ListIcon}
        active={state.bulletList}
        onClick={() => chain().toggleBulletList().run()}
      />
      <ToolButton
        label="Numbered list"
        icon={ListOrderedIcon}
        active={state.orderedList}
        onClick={() => chain().toggleOrderedList().run()}
      />
      <ToolButton
        label="Checklist"
        icon={ListChecksIcon}
        active={state.taskList}
        onClick={() => chain().toggleTaskList().run()}
      />
      <ToolButton
        label="Quote"
        icon={QuoteIcon}
        active={state.blockquote}
        onClick={() => chain().toggleBlockquote().run()}
      />
    </>,
    <>
      <ToolButton
        label="Undo"
        icon={Undo2Icon}
        disabled={!state.canUndo}
        onClick={() => chain().undo().run()}
      />
      <ToolButton
        label="Redo"
        icon={Redo2Icon}
        disabled={!state.canRedo}
        onClick={() => chain().redo().run()}
      />
    </>,
  ];

  return (
    <>
      <div
        role="toolbar"
        aria-label="Formatting"
        className="bg-background/95 flex flex-wrap items-center gap-0.5 rounded-md border p-1 shadow-xs backdrop-blur"
      >
        {groups.map((group, i) => (
          <span key={i} className="flex items-center gap-0.5">
            {i > 0 && <Separator />}
            {group}
          </span>
        ))}
      </div>
      <LinkDialog
        open={linkOpen}
        onOpenChange={setLinkOpen}
        initial={(editor.getAttributes('link') as { href?: string }).href ?? ''}
        onSubmit={(href) => {
          if (href) chain().extendMarkRange('link').setLink({ href }).run();
          else chain().extendMarkRange('link').unsetLink().run();
        }}
      />
    </>
  );
}

function LinkDialog({
  open,
  onOpenChange,
  initial,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial: string;
  onSubmit: (href: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        {open && <LinkForm initial={initial} onOpenChange={onOpenChange} onSubmit={onSubmit} />}
      </DialogContent>
    </Dialog>
  );
}

function LinkForm({
  initial,
  onOpenChange,
  onSubmit,
}: {
  initial: string;
  onOpenChange: (open: boolean) => void;
  onSubmit: (href: string) => void;
}) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string>();
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const href = normaliseLink(value);
        if (href === null) {
          setError('Links must start with http://, https:// or mailto:');
          return;
        }
        onSubmit(href);
        onOpenChange(false);
      }}
    >
      <DialogHeader>
        <DialogTitle>Link</DialogTitle>
        <DialogDescription>Leave empty to remove the link.</DialogDescription>
      </DialogHeader>
      <FormField label="Address" error={error}>
        <Input
          autoFocus
          value={value}
          placeholder="https://example.com"
          onChange={(event) => {
            setValue(event.target.value);
          }}
        />
      </FormField>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            onOpenChange(false);
          }}
        >
          Cancel
        </Button>
        <Button type="submit">Save link</Button>
      </DialogFooter>
    </form>
  );
}
