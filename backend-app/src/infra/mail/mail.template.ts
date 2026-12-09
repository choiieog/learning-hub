/**
 * Giao diện email của Learning Hub — đồng bộ với landing page và trang /auth:
 * nền gradient xanh nhạt, hero xanh đen có vòng tròn đồng tâm, tiêu đề hai tông màu,
 * nhãn chữ hoa như sidebar, nút pill và dải chân tối.
 *
 * Email client (Gmail, Outlook…) không hiểu CSS hiện đại, nên toàn bộ dùng <table> + style inline.
 * - Logo và vòng tròn trang trí dựng bằng HTML thuần (không cần SVG/ảnh, không cần host file).
 * - Font Be Vietnam Pro tải qua Google Fonts (Apple Mail, iOS Mail, Samsung Mail… hiển thị đúng);
 *   Gmail/Outlook sẽ tự rơi về font hệ thống trong chuỗi FONT.
 */

export interface EmailContent {
  fullName: string;
  /** Tiêu đề lớn trong email (tự tách hai dòng, nửa sau đổi màu nhấn). */
  heading: string;
  /** Dòng xem trước hiện cạnh tiêu đề trong danh sách hộp thư. */
  preheader: string;
  intro: string;
  /** Chữ trên nút chính. */
  cta: string;
  link: string;
  /** Hiệu lực của liên kết — hiện trong khung nổi bật. */
  validity: string;
  /** Lưu ý bảo mật cuối email. */
  notice: string;
}

// Bảng màu lấy từ biến CSS của web (--color-*)
const C = {
  ink: '#0e2a32',
  inkSoft: '#3c5a61',
  muted: '#5f7a80',
  faint: '#8da2a6',
  tide: '#26636c',
  tideDeep: '#18424c',
  marine: '#8fc4c8',
  mist: '#c8dcde',
  foam: '#eaf4f4',
  line: '#d8e6e8',
  logoLight: '#e6eff1',
  logoBlue: '#7fb3bd',
  // sắc phụ cho vòng tròn trang trí và logo trên nền tối
  ringOuter: '#2b5a66',
  ringMid: '#356a76',
  ringFill: '#15404a',
  logoTile: '#1f4d58',
  dim: '#7f9ba0',
} as const;

const FONT =
  "'Be Vietnam Pro',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";

/** Tên người dùng và đường dẫn đều phải thoát ký tự trước khi chèn vào HTML. */
export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderEmailText(m: EmailContent): string {
  return [
    `Xin chào ${m.fullName},`,
    '',
    m.heading,
    '',
    m.intro,
    m.link,
    '',
    m.validity,
    m.notice,
    '',
    '— Learning Hub',
  ].join('\n');
}

/**
 * Logo 48×48 dựng bằng bảng HTML (tỉ lệ từ SVG 64×64 gốc):
 * ô bo góc + thanh dọc chữ L (sáng) + thanh ngang (xanh) + chấm tròn.
 * Outlook desktop không hỗ trợ bo góc nên sẽ hiện góc vuông, vẫn nhận ra logo.
 */
function renderLogo(tile: string = C.ink): string {
  const z = 'font-size:0;line-height:0;';
  return `<table role="presentation" width="48" height="48" cellpadding="0" cellspacing="0" border="0" bgcolor="${tile}" style="width:48px;height:48px;border-radius:14px;background:${tile};">
<tr><td colspan="6" height="10" style="height:10px;${z}">&nbsp;</td></tr>
<tr>
  <td rowspan="3" width="15" style="width:15px;${z}">&nbsp;</td>
  <td rowspan="3" width="8" bgcolor="${C.logoLight}" style="width:8px;background:${C.logoLight};border-radius:4px 4px 0 0;${z}">&nbsp;</td>
  <td colspan="4" height="2" style="height:2px;${z}">&nbsp;</td>
</tr>
<tr>
  <td width="3" height="8" style="width:3px;height:8px;${z}">&nbsp;</td>
  <td width="8" height="8" bgcolor="${C.logoBlue}" style="width:8px;height:8px;background:${C.logoBlue};border-radius:4px;${z}">&nbsp;</td>
  <td colspan="2" style="${z}">&nbsp;</td>
</tr>
<tr><td colspan="4" height="10" style="height:10px;${z}">&nbsp;</td></tr>
<tr>
  <td width="15" style="${z}">&nbsp;</td>
  <td colspan="4" width="20" height="8" bgcolor="${C.logoBlue}" style="width:20px;height:8px;background:${C.logoBlue};border-radius:4px;${z}">&nbsp;</td>
  <td width="13" style="${z}">&nbsp;</td>
</tr>
<tr><td colspan="6" height="10" style="height:10px;${z}">&nbsp;</td></tr>
</table>`;
}

/** Ba vòng tròn đồng tâm (gợi hình đồng hồ đo ở dashboard) — chỉ là trang trí, ẩn trên mobile. */
function renderRings(): string {
  const z = 'font-size:0;line-height:0;';
  return `<table role="presentation" width="104" height="104" cellpadding="0" cellspacing="0" border="0" style="width:104px;height:104px;border:1px solid ${C.ringOuter};border-radius:52px;">
<tr><td align="center" valign="middle" style="${z}">
  <table role="presentation" width="68" height="68" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.ringFill}" style="width:68px;height:68px;background:${C.ringFill};border:1px solid ${C.ringMid};border-radius:34px;">
  <tr><td align="center" valign="middle" style="${z}">
    <table role="presentation" width="28" height="28" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.logoBlue}" style="width:28px;height:28px;background:${C.logoBlue};border-radius:14px;">
    <tr><td style="${z}">&nbsp;</td></tr>
    </table>
  </td></tr>
  </table>
</td></tr>
</table>`;
}

/** Tách tiêu đề làm hai dòng: nửa đầu trắng, nửa sau màu nhấn — giống tiêu đề landing page. */
function renderHeading(text: string): string {
  const words = text.trim().split(/\s+/);
  if (words.length < 3) return escapeHtml(text);
  const k = Math.floor(words.length / 2);
  const first = escapeHtml(words.slice(0, k).join(' '));
  const rest = escapeHtml(words.slice(k).join(' '));
  return `${first}<br><span style="color:${C.marine};">${rest}</span>`;
}

export function renderEmailHtml(m: EmailContent): string {
  const name = escapeHtml(m.fullName);
  const link = escapeHtml(m.link);
  const year = new Date().getFullYear();

  return `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(m.heading)}</title>
<link href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
  @media only screen and (max-width:600px) {
    .px { padding-left:20px !important; padding-right:20px !important; }
    .h1 { font-size:28px !important; }
    .deco { display:none !important; }
    .btn, .btn td { width:100% !important; }
    .btn a { display:block !important; text-align:center !important; }
  }
</style>
</head>
<body style="margin:0;padding:0;background:transparent;-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">${escapeHtml(m.preheader)}</div>

<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td align="center" style="padding:28px 16px 32px;">

  <table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;">

    <!-- Thẻ chính -->
    <tr><td bgcolor="#ffffff" style="background:#ffffff;border:1px solid ${C.line};border-radius:24px;overflow:hidden;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">

        <!-- Hero tối: thương hiệu + tiêu đề hai tông + vòng tròn đồng tâm -->
        <tr><td class="px" bgcolor="${C.ink}" style="padding:22px 32px 30px;background-color:${C.ink};background-image:radial-gradient(circle at 56px 46px,rgba(143,196,200,0.34),rgba(143,196,200,0) 26%),radial-gradient(circle at 100% 0%,rgba(143,196,200,0.42),rgba(143,196,200,0) 55%),linear-gradient(135deg,${C.ink} 0%,${C.tideDeep} 100%);border-radius:23px 23px 0 0;">

          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
            <tr><td>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
                <td valign="middle">${renderLogo(C.ink)}</td>
                <td valign="middle" style="padding-left:13px;font-family:${FONT};font-size:19px;font-weight:700;letter-spacing:-0.03em;color:#ffffff;">Learning Hub</td>
              </tr></table>
            </td></tr>
            <tr><td style="padding-top:26px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
                <td valign="middle">
                  <h1 class="h1" style="margin:0;font-family:${FONT};font-size:32px;line-height:1.14;font-weight:700;letter-spacing:-0.04em;color:#ffffff;">${renderHeading(m.heading)}</h1>
                </td>
                <td class="deco" width="112" align="right" valign="middle" style="width:112px;">${renderRings()}</td>
              </tr></table>
            </td></tr>
          </table>

        </td></tr>

        <!-- Lời chào + nội dung -->
        <tr><td class="px" style="padding:26px 32px 0;font-family:${FONT};">
          <p style="margin:0 0 6px;font-size:16px;line-height:1.4;font-weight:400;letter-spacing:-0.02em;color:${C.ink};">Xin chào <strong style="font-weight:700;">${name}</strong>,</p>
          <p style="margin:0;font-size:15px;line-height:1.65;color:${C.inkSoft};">${escapeHtml(m.intro)}</p>
        </td></tr>

        <!-- Nút chính -->
        <tr><td class="px" style="padding:22px 32px 0;">
          <table class="btn" role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
            <td bgcolor="${C.ink}" style="border-radius:999px;background:${C.ink};">
              <a href="${link}" target="_blank" style="display:inline-block;padding:15px 34px;border-radius:999px;font-family:${FONT};font-size:15px;font-weight:600;line-height:1;letter-spacing:-0.01em;color:#ffffff;text-decoration:none;">${escapeHtml(m.cta)}</a>
            </td>
          </tr></table>
        </td></tr>

        <!-- Hiệu lực -->
        <tr><td class="px" style="padding:22px 32px 0;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
            <td width="4" bgcolor="${C.tide}" style="width:4px;background:${C.tide};border-radius:4px 0 0 4px;font-size:0;line-height:0;">&nbsp;</td>
            <td bgcolor="${C.foam}" style="background:${C.foam};border-radius:0 12px 12px 0;padding:12px 16px;font-family:${FONT};font-size:13.5px;line-height:1.55;color:${C.tideDeep};">${escapeHtml(m.validity)}</td>
          </tr></table>
        </td></tr>

        <!-- Liên kết dự phòng -->
        <tr><td class="px" style="padding:18px 32px 0;font-family:${FONT};font-size:12px;line-height:1.6;color:${C.muted};">
          Nút không bấm được? Dán liên kết này vào trình duyệt:<br>
          <a href="${link}" target="_blank" style="color:${C.tide};word-break:break-all;text-decoration:underline;">${link}</a>
        </td></tr>

        <!-- Lưu ý bảo mật -->
        <tr><td class="px" style="padding:18px 32px 24px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
            <td style="border-top:1px solid ${C.line};padding-top:14px;font-family:${FONT};font-size:12.5px;line-height:1.6;color:${C.faint};">${escapeHtml(m.notice)}</td>
          </tr></table>
        </td></tr>

        <!-- Dải chân tối -->
        <tr><td class="px" bgcolor="${C.ink}" style="padding:18px 32px 20px;background-color:${C.ink};background-image:linear-gradient(135deg,${C.ink} 0%,${C.tideDeep} 100%);border-radius:0 0 23px 23px;font-family:${FONT};font-size:12px;line-height:1.6;color:${C.dim};">
          <strong style="font-size:13.5px;letter-spacing:-0.02em;color:#ffffff;">Learning Hub</strong> &nbsp;·&nbsp; <span style="color:${C.mist};">Kho tài liệu sinh viên trọn vẹn từng môn học</span><br>
          Email tự động, vui lòng không trả lời &copy; ${year}
        </td></tr>

      </table>
    </td></tr>

  </table>

</td></tr>
</table>
</body>
</html>`;
}