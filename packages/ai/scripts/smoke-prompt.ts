/**
 * Prompt + 调用层的联合冒烟（AI-03）。
 *
 * 验证「注册表渲染 → 发请求 → 解析结构化输出」这条完整链路。
 * 单测分别测了渲染与解析，但**两者拼起来**才能发现契约问题：
 * 比如 system 里没提 JSON 时模型不会输出 JSON、schema 提示位置不对等。
 *
 * 用法：由 `apps/desktop/scripts/smoke-prompt.mjs` 打包后执行，收端口参数。
 */

import {
  PromptRegistry,
  checkShape,
  generate,
  parseJsonOutput,
  type AiService,
} from '../src/index';

const port = Number(process.argv[2]);
const registry = new PromptRegistry();

let failed = 0;
const check = (condition: boolean, label: string): void => {
  if (condition) console.log(`[smoke] ✅ ${label}`);
  else {
    console.error(`[smoke] ❌ ${label}`);
    failed += 1;
  }
};

const service: AiService = {
  endpoint: `http://127.0.0.1:${port}/judge/v1`,
  model: 'judge-model',
  stream: true,
  timeout: 30,
};

// ── 1. 渲染判定 Prompt，确认必需要素都在 ──
const messages = registry.buildMessages('judge_evidence', {
  question: '霜见协议的握手为什么会超时？',
  context: '已选1 寒潮握手依赖冰线超时控制',
  missing: '冰线超时的默认值',
  candidates: '[1] 冰线超时默认 30 秒\n[2] 霜层缓存命中率 80%',
});
const system = messages[0]?.content ?? '';
check(messages.length === 2, '渲染出 system + user 两条消息');
check(system.includes('bridge'), 'system 包含 bridge 角色说明');
check(system.includes('JSON'), 'system 提示输出 JSON');

// ── 2. 真实发一次调用（假服务返回带围栏的 JSON + 前后废话）──
const result = await generate({
  service,
  messages,
  onText: () => undefined,
});
check(result.incomplete === false, '流式调用正常结束');

// ── 3. 解析：模型输出带 ```json 围栏与后置解释 ──
const parsed = parseJsonOutput(result.text);
const schema = registry.get('judge_evidence')?.outputSchema ?? {};
const problems = checkShape(parsed, schema);
check(
  problems.length === 0,
  `schema 检查通过${problems.length > 0 ? `（${problems.join('；')}）` : ''}`,
);

const items = (parsed as { items?: { role?: string; score?: number }[] }).items ?? [];
check(items.length === 2, `解析出 2 个候选（实际 ${items.length}）`);
check(
  items.some((item) => item.role === 'bridge'),
  '识别出 bridge 角色',
);
check(
  items.every((item) => typeof item.score === 'number' && item.score >= 0 && item.score <= 1),
  'score 都在 0–1 之间',
);

// ── 4. 无证据时 qa_answer 的固定措辞能被识别 ──
const qa = registry.buildMessages('qa_answer', {
  evidence: '（无）',
  question: '笔记里有没有提到编造这个词？',
});
check((qa[0]?.content ?? '').includes('笔记里没有找到相关内容'), 'qa_answer 含固定空态措辞');

if (failed > 0) {
  console.error(`[smoke] ${failed} 项失败`);
  process.exitCode = 1;
} else {
  console.log('[smoke] Prompt 注册表 + 调用层联合冒烟通过');
}
