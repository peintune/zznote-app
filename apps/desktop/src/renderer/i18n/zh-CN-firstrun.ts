/**
 * 首次启动的数据去向说明（UI-10）。
 *
 * 每一句都对应代码里的事实，改动前先核对：
 * - 「发送什么」对应 `packages/platform/src/telemetry-events.ts` 的白名单与 `telemetry-transport.ts` 的请求体；
 * - 「不发送什么」对应白名单里**不存在**这些字段（类型系统保证，不是靠自觉）；
 * - 「安装标识」对应 `installation-id.ts`：随机 UUID，与硬件无关。
 */
export const firstRunMessages = {
  telemetryFirstTitle: '要不要帮忙改进知周？',
  telemetryFirstLead:
    '你的笔记始终保存在你自己的电脑上。这里只问一件事：是否发送匿名的使用统计。不选也能正常使用全部功能。',
  telemetryFirstSentTitle: '会发送',
  telemetryFirstSentVersion: '应用版本、系统类型与版本、处理器架构',
  telemetryFirstSentUsage:
    '功能的使用次数与耗时，例如「新建了一篇笔记」「搜索用了多久」，数量只记大致范围',
  telemetryFirstSentId: '一个随机生成的安装编号，与你的电脑硬件和账号无关，重装后会变',
  telemetryFirstNotTitle: '不会发送',
  telemetryFirstNotContent: '笔记的内容和标题',
  telemetryFirstNotPaths: '文件名与文件所在的路径',
  telemetryFirstNotQuery: '你搜索的词、向 AI 提的问题和 AI 的回答',
  telemetryFirstWhere: '之后可以随时在「设置 → 隐私」里改。',
  telemetryFirstNo: '不发送',
  telemetryFirstYes: '发送',
  telemetryFirstFailed: '没有记下你的选择，请再点一次。',
} as const;
