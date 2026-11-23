import { expect, it } from 'vitest';
import { plainNoteExcerpt, visibleModelText } from '@zznote/shared';

it('keeps leaked model tool markup out of streamed and completed prose', () => {
  expect(visibleModelText('正文\n<｜｜DSML｜｜ calls>\nfile')).toBe('正文');
  expect(visibleModelText('<|DSML|function_calls>')).toBe('');
  expect(visibleModelText('正文<｜｜DS', true)).toBe('正文');
  expect(visibleModelText('a < b and x | y', true)).toBe('a < b and x | y');
});

it('removes web boilerplate and raw HTML code fences from note excerpts', () => {
  expect(
    plainNoteExcerpt(
      [
        '<nav>不相关导航</nav>',
        '<script>不相关脚本</script>',
        '&lt;footer&gt;不相关页脚&lt;/footer&gt;',
        '```html',
        '<p>源码样例</p>',
        '```',
        '<p>实际证据 &amp; 结论</p>',
      ].join('\n'),
    ),
  ).toBe('实际证据 & 结论');
});
