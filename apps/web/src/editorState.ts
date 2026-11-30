/**
 * Lets the canvas know whether the open editor holds unsaved input, without
 * re-rendering the whole app on every keystroke.
 */
export const editorState: { dirty: boolean; flash: (() => void) | null } = {
  dirty: false,
  flash: null,
};
