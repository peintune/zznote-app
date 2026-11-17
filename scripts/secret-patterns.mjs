/**
 * 内置最小密钥规则集（本机没有 gitleaks 二进制时由 check-secrets.mjs 使用）。
 * 每条规则都有对应的构造样本回归测试：tests/secrets.test.mjs。
 * 样本在测试里用字符串拼接构造，仓库中不会出现任何完整凭据形态的文本。
 */
export const SECRET_PATTERNS = [
  { name: '私钥文件头', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/ },
  { name: 'GitHub token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b/ },
  { name: 'GitHub fine-grained token', re: /\bgithub_pat_[A-Za-z0-9_]{50,}\b/ },
  { name: 'OpenAI 风格 Key', re: /\bsk-[A-Za-z0-9_-]{32,}\b/ },
  { name: 'Slack token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/ },
  { name: 'AWS access key', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'npm token', re: /\bnpm_[A-Za-z0-9]{36}\b/ },
  { name: '私有源凭据', re: /_authToken\s*=/ },
  {
    name: '硬编码凭据赋值',
    re: /(?:api[_-]?key|secret|token)\s*[:=]\s*["'][A-Za-z0-9_-]{24,}["']/i,
  },
];
