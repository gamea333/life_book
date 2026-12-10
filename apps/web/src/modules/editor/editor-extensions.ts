import { TaskItem, TaskList } from '@tiptap/extension-list';
import Highlight from '@tiptap/extension-highlight';
import { Placeholder } from '@tiptap/extensions';
import StarterKit from '@tiptap/starter-kit';
import { SAFE_LINK } from './link-address';

/**
 * Only the nodes and marks the API accepts (TIPTAP_NODE_TYPES / TIPTAP_MARK_TYPES), so anything
 * the editor produces passes server validation.
 */
export const editorExtensions = [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    link: {
      openOnClick: false,
      autolink: true,
      defaultProtocol: 'https',
      isAllowedUri: (url) => SAFE_LINK.test(url),
    },
  }),
  TaskList,
  TaskItem.configure({ nested: true }),
  Highlight,
  Placeholder.configure({ placeholder: 'Start writing…' }),
];
