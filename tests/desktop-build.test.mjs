/** 构建使用包 API，在没有 Unix .bin shim 的环境里也能完成。 */
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { expect, it } from 'vitest';

const require = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const buildScript = fileURLToPath(new URL('../apps/desktop/scripts/build.mjs', import.meta.url));
const appIcon = fileURLToPath(new URL('../apps/desktop/resources/icon.png', import.meta.url));

it('没有 node_modules/.bin/vite 仍能生成主进程与 renderer 产物', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zz-desktop-build-'));
  const write = (file, content) => {
    const target = path.join(root, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  };
  try {
    mkdirSync(path.join(root, 'scripts'));
    cpSync(buildScript, path.join(root, 'scripts/build.mjs'));
    write('resources/icon.png', readFileSync(appIcon));
    write('package.json', '{"type":"module"}');
    for (const entry of ['main/index', 'preload/index', 'workers/index-worker', 'mcp/main']) {
      write(`src/${entry}.ts`, 'export const built = true;');
    }
    write('src/renderer/index.html', '<main>build fixture</main>');
    write(
      'vite.config.ts',
      `
      import path from 'node:path';
      import {fileURLToPath} from 'node:url';
      const root = path.dirname(fileURLToPath(import.meta.url));
      export default {root:path.join(root,'src/renderer'),build:{outDir:path.join(root,'dist/renderer')}};
    `,
    );
    mkdirSync(path.join(root, 'node_modules'));
    for (const name of ['esbuild', 'vite', 'pdfjs-dist']) {
      const packageRoot = path.dirname(require.resolve(`${name}/package.json`));
      symlinkSync(
        packageRoot,
        path.join(root, 'node_modules', name),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
    }
    expect(existsSync(path.join(root, 'node_modules/.bin/vite'))).toBe(false);
    await promisify(execFile)(process.execPath, [path.join(root, 'scripts/build.mjs')], {
      cwd: root,
    });
    for (const output of [
      'main/index.cjs',
      'preload/index.cjs',
      'workers/index-worker.cjs',
      'mcp/zznote-mcp.cjs',
    ]) {
      expect(readFileSync(path.join(root, 'dist', output), 'utf8')).toContain('built');
    }
    expect(readFileSync(path.join(root, 'dist/renderer/index.html'), 'utf8')).toContain(
      'build fixture',
    );
    expect(existsSync(path.join(root, 'dist/renderer/pdf-assets/cmaps'))).toBe(true);
    expect(existsSync(path.join(root, 'dist/renderer/pdf-assets/standard_fonts'))).toBe(true);
    expect(readFileSync(path.join(root, 'dist/icon.png'))).toEqual(readFileSync(appIcon));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);
