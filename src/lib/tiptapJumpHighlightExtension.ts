import { Extension } from '@tiptap/core';
import type { Editor } from '@tiptap/react';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export type JumpHighlightKind = 'policy' | 'added' | 'changed' | 'selection';

export type JumpHighlightRange = {
  from: number;
  to: number;
  kind?: JumpHighlightKind;
};

type JumpHighlightPluginState = JumpHighlightRange[];

export const jumpHighlightKey = new PluginKey<JumpHighlightPluginState>('rmqJumpHighlight');

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    jumpHighlight: {
      setJumpHighlights: (ranges: JumpHighlightRange[]) => ReturnType;
      clearJumpHighlights: () => ReturnType;
    };
  }
}

function classForKind(kind?: JumpHighlightKind): string {
  if (kind === 'changed') return 'rmq-jump-highlight rmq-jump-highlight-changed';
  if (kind === 'added') return 'rmq-jump-highlight rmq-jump-highlight-added';
  if (kind === 'selection') return 'rmq-jump-highlight rmq-jump-highlight-selection';
  return 'rmq-jump-highlight rmq-jump-highlight-policy';
}

export const JumpHighlightExtension = Extension.create({
  name: 'jumpHighlight',

  addCommands() {
    return {
      setJumpHighlights:
        (ranges: JumpHighlightRange[]) =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            dispatch(tr.setMeta(jumpHighlightKey, { ranges: ranges || [] }));
          }
          return true;
        },
      clearJumpHighlights:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            dispatch(tr.setMeta(jumpHighlightKey, { ranges: [] }));
          }
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<JumpHighlightPluginState>({
        key: jumpHighlightKey,
        state: {
          init: () => [],
          apply(tr, old) {
            const meta = tr.getMeta(jumpHighlightKey) as { ranges?: JumpHighlightRange[] } | undefined;
            if (meta && Array.isArray(meta.ranges)) return meta.ranges;
            if (!tr.docChanged || old.length === 0) return old;
            return old
              .map((range) => ({
                ...range,
                from: tr.mapping.map(range.from, -1),
                to: tr.mapping.map(range.to, 1),
              }))
              .filter((range) => range.from < range.to && range.from >= 0);
          },
        },
        props: {
          decorations(state) {
            const ranges = jumpHighlightKey.getState(state) || [];
            if (!ranges.length) return DecorationSet.empty;
            return DecorationSet.create(
              state.doc,
              ranges.map((range) =>
                Decoration.inline(range.from, range.to, {
                  class: classForKind(range.kind),
                }),
              ),
            );
          },
        },
      }),
    ];
  },
});

export function getJumpHighlightRanges(editor: Editor | null | undefined): JumpHighlightRange[] {
  if (!editor) return [];
  return jumpHighlightKey.getState(editor.state) || [];
}
