/**
 * 更新检查的 IPC 处理器（REL-02）。
 *
 * 两个通道：读状态、手动检查。手动检查有 1 分钟冷却（服务层实现）。
 */

import { handleIpc } from './ipc';
import { updateService } from './update-service';

/** 服务未就绪时的空状态（界面不会因此报错）。 */
const EMPTY = {
  available: false,
  version: '',
  notes: '',
  url: '',
  checkedAt: 0,
  error: '',
};

/** 更新处理器。 */
export const updateHandlers = {
  'update.status': (raw: unknown) =>
    handleIpc('update.status', raw, () => updateService()?.current() ?? EMPTY),

  'update.check': (raw: unknown) =>
    handleIpc('update.check', raw, async () => {
      const service = updateService();
      if (!service) return EMPTY;
      return service.check(true);
    }),
};
