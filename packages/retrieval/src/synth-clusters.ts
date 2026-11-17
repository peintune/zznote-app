/**
 * 合成评测集的主题簇定义（RET-03）。
 *
 * 从 `synth.ts` 拆出来：这里是**纯数据**（10 个虚构主题簇 × 6 个侧面），
 * 生成逻辑在 `synth.ts`。两者放一起会让 `synth.ts` 超过 400 行上限。
 *
 * 关键词全部虚构（霜见/玄铁/潮汐/余烬…）。真实技术名词不行：模型先验里这些词
 * 常常一起出现，BM25 会「意外命中」，标注就不纯了。虚构词组在中文语料里几乎不共现，
 * 命中就是真命中。
 */

/** 一个主题簇：一个共用的核心词 + 若干侧面。 */
export interface Cluster {
  key: string;
  /** 只在检索里出现的核心词（虚构，避免自然共现）。 */
  core: string;
  /** 各篇的侧面关键词。 */
  facets: { key: string; term: string }[];
}

export const DISTRACTORS_PER_CLUSTER = 40;

/**
 * 10 个主题簇 × 6 个侧面 = 60 篇主体笔记，另有 400 篇干扰笔记（每簇 40 篇）。
 * 干扰笔记复用同簇词汇但**不含答案**，用来让「只靠词频」的检索器拿到假阳性。
 */
export const CLUSTERS: Cluster[] = [
  {
    key: 'frost',
    core: '霜见协议',
    facets: [
      { key: 'handshake', term: '寒潮握手' },
      { key: 'timeout', term: '冰线超时' },
      { key: 'retry', term: '霜降重试' },
      { key: 'cache', term: '霜层缓存' },
      { key: 'audit', term: '冰纹审计' },
      { key: 'metric', term: '霜度指标' },
    ],
  },
  {
    key: 'iron',
    core: '玄铁索引',
    facets: [
      { key: 'shard', term: '铁砂分片' },
      { key: 'merge', term: '锻打归并' },
      { key: 'compact', term: '冷锻压实' },
      { key: 'rank', term: '锋芒排序' },
      { key: 'snapshot', term: '铁锈快照' },
      { key: 'repair', term: '回炉修复' },
    ],
  },
  {
    key: 'tide',
    core: '潮汐调度',
    facets: [
      { key: 'queue', term: '涌浪队列' },
      { key: 'quota', term: '潮位配额' },
      { key: 'preempt', term: '退潮抢占' },
      { key: 'fair', term: '分潮公平' },
      { key: 'lease', term: '汐契约' },
      { key: 'drift', term: '潮差漂移' },
    ],
  },
  {
    key: 'ember',
    core: '余烬同步',
    facets: [
      { key: 'clock', term: '火星时钟' },
      { key: 'conflict', term: '灰烬冲突' },
      { key: 'merge', term: '淬火合并' },
      { key: 'offline', term: '暗火离线' },
      { key: 'delta', term: '余温增量' },
      { key: 'resume', term: '复燃续传' },
    ],
  },
  {
    key: 'reed',
    core: '芦管编码',
    facets: [
      { key: 'frame', term: '苇节帧' },
      { key: 'checksum', term: '芦絮校验' },
      { key: 'compress', term: '压苇压缩' },
      { key: 'stream', term: '顺流切分' },
      { key: 'escape', term: '折茎转义' },
      { key: 'version', term: '茎节版本' },
    ],
  },
  {
    key: 'bell',
    core: '铜铃通知',
    facets: [
      { key: 'fanout', term: '铃阵扇出' },
      { key: 'dedupe', term: '余音去重' },
      { key: 'delay', term: '缓铃延递' },
      { key: 'priority', term: '钟序优先' },
      { key: 'persist', term: '铸钟持久' },
      { key: 'replay', term: '回音重放' },
    ],
  },
  {
    key: 'moss',
    core: '苔衣标注',
    facets: [
      { key: 'anchor', term: '苔根锚点' },
      { key: 'range', term: '藓斑区间' },
      { key: 'merge', term: '并苔合并' },
      { key: 'render', term: '披苔渲染' },
      { key: 'history', term: '苔痕历史' },
      { key: 'export', term: '刮苔导出' },
    ],
  },
  {
    key: 'anvil',
    core: '铁砧构建',
    facets: [
      { key: 'graph', term: '砧纹依赖图' },
      { key: 'incremental', term: '点砧增量' },
      { key: 'cache', term: '砧面缓存' },
      { key: 'parallel', term: '双砧并行' },
      { key: 'fail', term: '裂砧失败' },
      { key: 'report', term: '砧声报告' },
    ],
  },
  {
    key: 'quill',
    core: '羽管剪藏',
    facets: [
      { key: 'extract', term: '拔羽抽取' },
      { key: 'sanitize', term: '理羽清洗' },
      { key: 'asset', term: '绒羽资源' },
      { key: 'dedupe', term: '同羽去重' },
      { key: 'queue', term: '翎序队列' },
      { key: 'fail', term: '断羽失败' },
    ],
  },
  {
    key: 'lamp',
    core: '灯芯检索',
    facets: [
      { key: 'segment', term: '灯花分词' },
      { key: 'bm25', term: '焰心打分' },
      { key: 'snippet', term: '灯晕片段' },
      { key: 'boost', term: '添油加权' },
      { key: 'eval', term: '照度评测' },
      { key: 'degrade', term: '熄灯降级' },
    ],
  },
];
