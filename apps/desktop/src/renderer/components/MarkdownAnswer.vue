<script lang="ts">
import { parseMarkdown } from '@zznote/editor';
import { computed, defineComponent, h, type PropType, type VNodeChild } from 'vue';
import { splitAnswer } from '../lib/answer-parts';

/** The reply uses text and known elements only. Markdown cannot inject HTML or load images. */
type MarkdownNode = {
  type: string;
  children?: MarkdownNode[];
  value?: string;
  url?: string;
  alt?: string | null;
  identifier?: string;
  depth?: number;
  ordered?: boolean | null;
  start?: number | null;
};

const inlineTags: Record<string, string> = {
  paragraph: 'p',
  strong: 'strong',
  emphasis: 'em',
  delete: 'del',
  blockquote: 'blockquote',
  listItem: 'li',
  tableRow: 'tr',
  tableCell: 'td',
};

function externalUrl(raw: string | undefined): string | undefined {
  try {
    const url = new URL(raw ?? '');
    if (['https:', 'http:', 'mailto:'].includes(url.protocol) && !url.username && !url.password)
      return url.href;
  } catch {
    // Relative or invalid links are displayed as plain text.
  }
}

export default defineComponent({
  props: {
    markdown: { type: String, required: true },
    sources: { type: Array as PropType<readonly { title: string }[]>, default: () => [] },
  },
  emits: {
    cite: (index: number) => Number.isInteger(index),
    external: (url: string) => Boolean(url),
  },
  setup(props, { emit }) {
    const tree = computed(() => parseMarkdown(props.markdown).tree);
    const definitions = computed(() => {
      const nodes: MarkdownNode[] = tree.value.children;
      return new Map(
        nodes
          .filter((node) => node.type === 'definition')
          .map((node) => [node.identifier, node.url]),
      );
    });

    function render(node: MarkdownNode, inLink = false): VNodeChild {
      const children = (skipCites = inLink) =>
        node.children?.map((child) => render(child, skipCites)) ?? [];
      switch (node.type) {
        case 'text':
          return inLink || !props.sources.length
            ? (node.value ?? '')
            : splitAnswer(node.value ?? '', props.sources.length).flatMap<VNodeChild>((part) =>
                part.cites.length
                  ? part.cites.map((index) =>
                      h(
                        'button',
                        {
                          class: 'cite',
                          type: 'button',
                          title: props.sources[index - 1]?.title,
                          'aria-label': props.sources[index - 1]?.title,
                          onClick: () => emit('cite', index),
                        },
                        String(index),
                      ),
                    )
                  : [part.text],
              );
        case 'heading':
          return h(`h${node.depth ?? 2}`, children());
        case 'list':
          return h(node.ordered ? 'ol' : 'ul', node.start ? { start: node.start } : {}, children());
        case 'code':
          return h('pre', [h('code', node.value ?? '')]);
        case 'inlineCode':
          return h('code', node.value ?? '');
        case 'break':
          return h('br');
        case 'thematicBreak':
          return h('hr');
        case 'table': {
          const [head, ...rows] = node.children ?? [];
          return h('div', { class: 'table-scroll' }, [
            h('table', [
              h('thead', [
                h(
                  'tr',
                  head?.children?.map((cell) =>
                    h('th', cell.children?.map((child) => render(child)) ?? []),
                  ) ?? [],
                ),
              ]),
              h(
                'tbody',
                rows.map((row) => render(row)),
              ),
            ]),
          ]);
        }
        case 'link':
        case 'linkReference': {
          const url = externalUrl(node.url ?? definitions.value.get(node.identifier));
          return url
            ? h(
                'a',
                {
                  href: url,
                  onClick: (event: MouseEvent) => {
                    event.preventDefault();
                    emit('external', url);
                  },
                },
                children(true),
              )
            : children(true);
        }
        case 'image':
        case 'imageReference':
          return node.alt ?? '';
        case 'definition':
          return null;
        case 'html':
        case 'math':
        case 'inlineMath':
          return node.value ?? '';
        default:
          return Object.hasOwn(inlineTags, node.type)
            ? h(inlineTags[node.type]!, children())
            : children();
      }
    }

    return () =>
      h(
        'div',
        { class: 'answer markdown-answer' },
        tree.value.children.map((node) => render(node)),
      );
  },
});
</script>

<style scoped>
.markdown-answer {
  margin: 0 0 var(--zz-space-3);
  font-size: 14px;
  line-height: 1.7;
  color: var(--zz-text-primary);
  overflow-wrap: anywhere;
}
.markdown-answer :is(p, ol, ul, pre, blockquote, .table-scroll) {
  margin: 0 0 0.8em;
}
.markdown-answer :is(h1, h2, h3, h4, h5, h6) {
  margin: 1em 0 0.4em;
  font-size: 1.05em;
}
.markdown-answer :is(ol, ul) {
  padding-inline-start: 1.5em;
}
.markdown-answer li > p {
  margin: 0;
}
.markdown-answer pre {
  overflow-x: auto;
  padding: 0.75em;
  border-radius: 6px;
  background: var(--zz-bg-canvas);
}
.markdown-answer code {
  font-size: 0.92em;
}
.markdown-answer blockquote {
  border-inline-start: 2px solid var(--zz-border-default);
  padding-inline-start: 0.8em;
}
.markdown-answer a {
  color: var(--zz-brand);
}
.table-scroll {
  overflow-x: auto;
}
table {
  border-collapse: collapse;
}
:is(td, th) {
  border: 1px solid var(--zz-border-subtle);
  padding: 4px 8px;
  text-align: start;
}
.cite {
  min-width: 18px;
  height: 18px;
  margin-inline: 2px;
  padding-inline: 4px;
  border-radius: 4px;
  background: var(--zz-bg-selected);
  font-size: var(--zz-font-xs);
  color: var(--zz-brand);
  vertical-align: 1px;
}
</style>
