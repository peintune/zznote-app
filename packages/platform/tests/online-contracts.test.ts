import { expect, it } from 'vitest';
import { PlatformClient } from '../src/client';
const input = {
  type: 'bug' as const,
  content: 'feedback',
  installationId: '11111111-1111-4111-8111-111111111111',
  requestId: '22222222-2222-4222-8222-222222222222',
};
const client = (payload: unknown, status = 200) =>
  new PlatformClient({
    baseUrl: 'https://platform.example',
    product: 'zznote',
    appVersion: 'test',
    fetchImpl: async () => Response.json(payload, { status }),
  });
it('requires a persistence acknowledgement and UUID before accepting feedback', async () => {
  for (const payload of [
    null,
    { id: '' },
    { id: 'anything', ok: true },
    { id: input.requestId, ok: false },
    { id: input.requestId },
  ])
    await expect(client(payload, 201).sendFeedback(input)).rejects.toThrow('尚未确认保存');
  await expect(client({ ok: true, id: input.requestId }, 200).sendFeedback(input)).rejects.toThrow(
    '尚未确认保存',
  );
  expect(await client({ ok: true, id: input.requestId }, 201).sendFeedback(input)).toEqual({
    id: input.requestId,
  });
});
it('does not tell users to update the desktop app when the product route is undeployed', async () => {
  await expect(
    client({ error: '产品或接口不存在' }, 404).requestCode('test@example.com'),
  ).rejects.toThrow('知周在线服务尚未开放');
});
