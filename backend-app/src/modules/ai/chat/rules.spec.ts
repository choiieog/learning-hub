import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { audienceRules } from './rules';

const rules = readFileSync(join(process.cwd(), 'src/modules/ai/rules/assistant-rules.md'), 'utf8');

describe('audienceRules', () => {
  it('sinh viên không nhận mục admin, câu mẫu admin và "đại ca"', () => {
    const text = audienceRules(rules, 'USER');

    expect(text).not.toContain('## 3.');
    expect(text).not.toContain('đại ca');
    expect(text).not.toContain('Duyệt tài liệu');
    expect(text).toContain('## 4.');
    expect(text).toContain('Chào bạn!');
  });

  it('admin nhận nguyên bản', () => {
    expect(audienceRules(rules, 'ADMIN')).toBe(rules);
  });
});
