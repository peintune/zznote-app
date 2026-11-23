# ADR 0085 Agent 混合研究和公开数据源

状态：已接受

同一工具调用并行查询现有知识库和 Brave Search。知识库分支保留当前笔记范围，可切换到 SAG2。联网分支只发送当前用户消息中的原样查询词。两侧独立返回结果和错误，工具产物保存在对应任务的本地检查点。网页读取以本轮搜索编号或用户当前提供的网址为入口。请求使用经过验证的公网 IP，保留原域名的 TLS 校验，逐跳检查重定向，限制时间、体积和解析复杂度。正文解析在主进程完成，结果只供模型参考。

读取正文后更新现有网页来源条目，保留原编号。Markdown、HTML、Word 和 PDF 报告由宿主附加两类来源清单，标明公开来源是搜索摘要、已读取正文、天气模型预报或最近可用行情。存在发布日期、读取时间或报价时间时一并保留。

天气使用 Open-Meteo 商用地点查询和预报接口。股票使用 Twelve Data，保留市场、币种、报价时间和市场状态。公司名对应多个上市标的时，返回候选供用户选择。账户权限与市场决定行情时效。三种服务密钥分别由主进程的系统安全存储或启动环境提供。 [Open-Meteo 地点搜索](https://open-meteo.com/en/docs/geocoding-api) · [天气预报](https://open-meteo.com/en/docs) · [Twelve Data 股票报价](https://twelvedata.com/docs/market-data/quote) · [公司名查询](https://twelvedata.com/docs/discovery/symbol-search)
