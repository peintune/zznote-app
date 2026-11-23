import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';

const exec = promisify(execFile);
const sandbox = '/usr/bin/sandbox-exec';
const executables = {
  cat: '/bin/cat',
  cut: '/usr/bin/cut',
  head: '/usr/bin/head',
  sort: '/usr/bin/sort',
  tail: '/usr/bin/tail',
  tr: '/usr/bin/tr',
  uniq: '/usr/bin/uniq',
  wc: '/usr/bin/wc',
};
export const AgentCommand = z.enum(Object.keys(executables) as (keyof typeof executables)[]);

function policy(executable: string, directory?: string): string {
  return [
    '(version 1)',
    '(deny default)',
    '(allow sysctl-read)',
    `(allow process-exec (literal ${JSON.stringify(executable)}))`,
    // macOS dyld ignition reads the root directory vnode before loading the executable.
    `(allow file-read* (literal "/" ${JSON.stringify(executable)} "/dev/null") (subpath "/usr/lib") (subpath "/System/Library"))`,
    ...(directory ? [`(allow file-read* (subpath ${JSON.stringify(directory)}))`] : []),
  ].join('\n');
}

const environment = { PATH: '/usr/bin:/bin', LC_ALL: 'C' };
let supported: Promise<boolean> | undefined;

export function hasAgentCommandSandbox(): Promise<boolean> {
  if (process.platform !== 'darwin') return Promise.resolve(false);
  const executable = '/usr/bin/true';
  supported ??= exec(sandbox, ['-p', policy(executable), executable], {
    env: environment,
    timeout: 3000,
  }).then(
    () => true,
    () => false,
  );
  return supported;
}

export async function runAgentCommand(
  directory: string,
  command: z.infer<typeof AgentCommand>,
  args: string[],
  signal: AbortSignal,
): Promise<string> {
  if (!(await hasAgentCommandSandbox())) throw new Error('命令隔离当前不可用。');
  const executable = executables[command];
  const { stdout } = await exec(
    sandbox,
    ['-p', policy(executable, directory), executable, ...args],
    {
      cwd: directory,
      env: environment,
      timeout: 5000,
      maxBuffer: 32 * 1024,
      signal,
    },
  );
  return stdout;
}
