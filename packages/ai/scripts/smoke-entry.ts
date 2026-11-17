/**
 * AI 冒烟的入口（AI-01），由 `apps/desktop/scripts/smoke-ai.mjs` 打包后执行。
 *
 * 收一个端口号，对着本地假服务跑三种情形：正常流式、被拆片的 SSE、错误脱敏。
 */

import { generate, type AiService } from '../src/index';

const port = Number(process.argv[2]);
const base = `http://127.0.0.1:${port}`;

function service(pathname: string): AiService {
  return {
    endpoint: `${base}${pathname}`,
    model: 'smoke-model',
    stream: true,
    timeout: 30,
  };
}

let failed = 0;
const check = (condition: boolean, label: string): void => {
  if (condition) {
    console.log(`[smoke] ✅ ${label}`);
  } else {
    console.error(`[smoke] ❌ ${label}`);
    failed += 1;
  }
};

// 1. 正常流式：一片 JSON 被拆成两次 write，必须拼回完整内容。
const seen: string[] = [];
const result = await generate({
  service: service('/v1/chat/completions'),
  prompt: '你好',
  onText: (text) => seen.push(text),
});
check(result.text === '真实网络', `流式拼接正确（实际 "${result.text}"）`);
check(seen.length >= 2, `增量回调至少 2 次（实际 ${seen.length}）`);
check(result.incomplete === false, '完整返回标记正确');

// 2. 错误脱敏：密钥不能出现在错误信息里。
const error = await generate({
  service: service('/bad/v1/chat/completions'),
  prompt: '你好',
}).catch((caught: unknown) => caught as Error);
check(error instanceof Error, '错误被抛出');
check(error.message.includes('拒绝访问'), `错误归一成人话（"${error.message}"）`);
check(!error.message.includes('sk-leaked-secret'), '密钥未出现在错误信息里');
check(error.message.includes('invalid_api_key'), '保留了白名单错误码');

if (failed > 0) {
  console.error(`[smoke] ${failed} 项失败`);
  process.exitCode = 1;
} else {
  console.log('[smoke] AI 调用层真实 HTTP 冒烟通过');
}
