import { expect, it } from 'vitest';

import { PACKAGE_NAME } from '../src/index';

it('@zznote/importers 骨架可解析并导出包名', () => {
  expect(PACKAGE_NAME).toBe('@zznote/importers');
});
