/**
 * 全局快捷键的注册状态机（ED-08）。
 *
 * 为什么要单独一层，而不是在 `index.ts` 里直接调 `globalShortcut.register`：
 *
 * 1. **`register` 失败不抛异常，只返回 `false`。** 快捷键被别的软件占用（Alfred、
 *    Raycast、输入法）是常态，不是异常。如果不把结果保留下来，设置页只能显示「已启用」，
 *    而用户按下去什么都不发生，也没人告诉他为什么。
 * 2. **关闭开关要真的 `unregister`，否则「关了还在响应」。**
 * 3. **只注册一次，重复 `enable()` 幂等。** 重复注册会让 Electron 返回 `false`，
 *    调用方会误以为被占用。
 *
 * 依赖 Electron 的部分（`globalShortcut`）通过 `ShortcutApi` 注入，状态机本身可以在
 * Node 里单测。
 */

export interface ShortcutApi {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
  isRegistered(accelerator: string): boolean;
}

export interface CaptureShortcut {
  /** 当前加速键（用户可以改）。 */
  accelerator(): string;
  /** 想启用：返回是否真的注册成功（被占用时为 `false`）。已注册时直接返回 `true`。 */
  enable(): boolean;
  /** 关闭并注销。 */
  disable(): void;
  /** 当前是否持有这个快捷键。 */
  registered(): boolean;
  /**
   * 换成新的加速键。新键注册失败时**保留旧键**：用户改错或被占用，不能让他连原来的也失去。
   * 返回是否切换成功。
   */
  change(next: string): boolean;
  /**
   * 只记下新的加速键，**不向系统注册**。仅供 E2E 使用：测试里不能占用开发者机器上的真实快捷键，
   * 但界面要能看到修改后的值。
   */
  recordOnly(next: string): void;
}

export function createCaptureShortcut(
  api: ShortcutApi,
  onTrigger: () => void,
  initialAccelerator: string,
): CaptureShortcut {
  let current = initialAccelerator;
  /** 是不是**我们**注册的。不能只问 `api.isRegistered`：那也会把别的软件的占用算进来。 */
  let owned = false;

  function tryRegister(accelerator: string): boolean {
    try {
      return api.register(accelerator, onTrigger);
    } catch {
      // 无效的加速键字符串会抛，按「没注册上」处理。
      return false;
    }
  }

  function release(): void {
    if (!owned) return;
    try {
      api.unregister(current);
    } finally {
      owned = false;
    }
  }

  function enable(): boolean {
    if (owned) return true;
    owned = tryRegister(current);
    return owned;
  }

  return {
    accelerator: () => current,
    enable,
    disable: release,
    registered: () => owned,
    recordOnly(next) {
      release();
      current = next;
    },
    change(next) {
      if (next === current) return enable();
      // 先试新键：成功了再释放旧键，失败则旧键不动。
      const wasOwned = owned;
      const candidate = tryRegister(next);
      if (!candidate) {
        // 新键不可用：旧键保持原样（如果之前就持有）。
        owned = wasOwned;
        return false;
      }
      if (wasOwned) {
        try {
          api.unregister(current);
        } catch {
          // 注销旧键失败不影响新键已经生效。
        }
      }
      current = next;
      owned = true;
      return true;
    },
  };
}
