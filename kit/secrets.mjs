// Shared by the commit hook and the release check. The webhook secret in the brief is public, so it is allowed.
export const patterns = [
  [/sk-or-v1-[a-f0-9]{20,}/i, 'OpenRouter key'], [/sk-ant-[\w-]{20,}/, 'Anthropic key'], [/gh[pousr]_\w{30,}/, 'GitHub token'], [/AKIA[0-9A-Z]{16}/, 'AWS key'], [/rnd_\w{20,}/, 'Render key'], [/-----BEGIN [A-Z ]*PRIVATE KEY/, 'private key'],
  [/postgres(?:ql)?:\/\/[^:\s/]+:(?!postgres@|tomato@|password@|\[|<|\$)[^@\s]{4,}@(?!localhost|127\.0\.0\.1|postgres[:/]|db[:/])[\w.-]+/i, 'database password'],
  [/rediss?:\/\/[^:\s/]*:(?!\[|<|\$|password@)[^@\s]{4,}@(?!localhost|127\.0\.0\.1)[\w.-]+/i, 'Redis password'], [/^\s*JWT_SECRET\s*=\s*[a-f0-9]{32,}\s*$/mi, 'JWT secret']];
export const scan = text => patterns.filter(([re]) => re.test(text)).map(([, name]) => name);
