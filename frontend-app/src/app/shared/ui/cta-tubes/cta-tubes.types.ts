export interface TalkRequest {
  name: string;
  email: string;
  company: string;
  volume: string;
  message: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[a-z]{2,}$/i;

export function isEmail(s: string): boolean {
  return EMAIL_RE.test(s.trim());
}

/** Tách tiêu đề theo "\n" thành các dòng. */
export function splitLines(t: string): string[] {
  return t.split('\n').map((s) => s.trim()).filter(Boolean);
}
