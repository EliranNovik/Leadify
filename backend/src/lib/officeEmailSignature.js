const fs = require('fs');
const path = require('path');
const supabase = require('../config/supabase');
const { OFFICE_EMAIL } = require('./emailIntakeRelevance');

const OFFICE_EMPLOYEE_ID = Number(process.env.OFFICE_SIGNATURE_EMPLOYEE_ID || 177);
const OFFICE_ROLE = 'Intake Assistant';
const NAVY = '#1B2A4A';
const GRAY = '#6B7280';
const GOLD = '#C4A574';
const DIVIDER = '#E5E7EB';
const FONT = 'Arial, Helvetica, sans-serif';
const SIGNATURE_WIDTH = 740;
const PHOTO_PX = 120;
const SOCIAL_PX = 28;
const SOCIAL_GAP_PX = 8;
const PHOTO_SOCIAL_GAP_PX = 8;
const ICON_PX = 13;
const LOGO_WIDTH = 180;
const LOGO_HEIGHT = 69;
const DUNS_WIDTH = 81;
const DUNS_HEIGHT = 39;
const DUNS_PULL_UP_PX = 9;
const PUBLIC_DIR = path.resolve(__dirname, '../../../public');
const SIGNATURE_TTL_MS = 10 * 60 * 1000;
const DEFAULT_DISCLAIMER =
  '**Confidential. Attorney-Client Privilege This e-mail** (including any attachments) is for the ' +
  'sole use of the intended recipient and may contain confidential information which may be ' +
  'protected by legal privilege. If you are not the intended recipient, or the employee or agent ' +
  'responsible for delivering it to the intended recipient, you are hereby notified that any use, ' +
  'dissemination, distribution or copying of this communication and/or its content is strictly ' +
  'prohibited. If you are not the intended recipient, please immediately notify us by reply ' +
  'e-mail or by telephone, delete this e-mail and destroy any copies. Thank you';
const DEFAULT_SETTINGS = {
  company_name: 'Decker Pex & Co. Law Offices',
  website_url: 'https://www.deckerlaw.co.il',
  facebook_url: 'https://www.facebook.com/DeckerPexCo',
  linkedin_url: 'https://www.linkedin.com/company/decker-pex-co/',
  youtube_url: 'https://www.youtube.com/@DeckerPexLawoffice',
  office_address: 'Twin Towers, 2 Jabotinsky St., Ramat Gan, Israel',
  signature_disclaimer: DEFAULT_DISCLAIMER,
};
const RULE_SEGMENTS = [
  { heightPx: 14, color: '#F6F7F9' },
  { heightPx: 20, color: '#EFF1F3' },
  { heightPx: 56, color: DIVIDER },
  { heightPx: 20, color: '#EFF1F3' },
  { heightPx: 14, color: '#F6F7F9' },
];
const RULE_HEIGHT_PX = RULE_SEGMENTS.reduce((total, segment) => total + segment.heightPx, 0);

let cachedSignature = null;
let cachedAt = 0;

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function disclaimerToHtml(raw) {
  return escapeHtml(raw).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

function displayWebsite(url) {
  return String(url || '').replace(/^https?:\/\//i, '').replace(/\/$/, '');
}

function normalizeHref(url) {
  const trimmed = String(url || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('mailto:')) return trimmed;
  if (trimmed.includes('@') && !trimmed.includes(' ')) return `mailto:${trimmed}`;
  return `https://${trimmed.replace(/^\/+/, '')}`;
}

function googleMapsHref(address) {
  const query = String(address || '').replace(/\s+/g, ' ').trim();
  if (!query) return '';
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

function contentTypeFor(filePath, header) {
  const fromHeader = String(header || '').split(';')[0].trim();
  if (fromHeader.startsWith('image/')) return fromHeader;
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.webp') return 'image/webp';
  return 'image/png';
}

function localPublicFile(src) {
  const trimmed = String(src || '').trim();
  if (!trimmed) return null;
  const pathOnly = trimmed.replace(/^https?:\/\/[^/]+/i, '').split('?')[0];
  if (!pathOnly.startsWith('/')) return null;
  const filePath = path.resolve(PUBLIC_DIR, `.${pathOnly}`);
  if (!filePath.startsWith(PUBLIC_DIR)) return null;
  return fs.existsSync(filePath) ? filePath : null;
}

async function imageBytes(src) {
  const trimmed = String(src || '').trim();
  if (!trimmed || trimmed.startsWith('cid:') || trimmed.startsWith('data:')) return null;
  const localPath = localPublicFile(trimmed);
  if (localPath) {
    return { bytes: fs.readFileSync(localPath), contentType: contentTypeFor(localPath) };
  }
  if (/^https?:\/\//i.test(trimmed)) {
    const response = await fetch(trimmed);
    if (!response.ok) return null;
    const buffer = Buffer.from(await response.arrayBuffer());
    return { bytes: buffer, contentType: contentTypeFor(trimmed, response.headers.get('content-type')) };
  }
  return null;
}

async function inlineSignatureImages(html) {
  const attachments = [];
  const seen = new Map();
  let index = 0;

  const remember = (src) => {
    const key = String(src || '').trim();
    if (!key || key.startsWith('cid:') || key.startsWith('data:')) return key;
    if (seen.has(key)) return `cid:${seen.get(key)}`;
    const contentId = `office-signature-${index}`;
    seen.set(key, contentId);
    index += 1;
    attachments.push({ src: key, contentId });
    return `cid:${contentId}`;
  };

  let next = html.replace(/<img\b([^>]*?)src=(["'])([^"']+)\2([^>]*)>/gi, (match, before, quote, src, after) => {
    return `<img${before}src=${quote}${remember(src)}${quote}${after}>`;
  });
  next = next.replace(/<v:fill\b([^>]*?)src=(["'])([^"']+)\2([^>]*)>/gi, (match, before, quote, src, after) => {
    return `<v:fill${before}src=${quote}${remember(src)}${quote}${after}>`;
  });

  const resolved = [];
  for (const item of attachments) {
    try {
      const image = await imageBytes(item.src);
      if (!image?.bytes?.length) continue;
      resolved.push({
        name: `${item.contentId}.${image.contentType.includes('jpeg') ? 'jpg' : 'png'}`,
        contentType: image.contentType,
        contentBytes: image.bytes.toString('base64'),
        contentId: item.contentId,
        isInline: true,
      });
    } catch {
      /* keep the original src if an image cannot be embedded */
    }
  }
  const embedded = new Set(resolved.map((item) => item.contentId));
  const htmlWithFallback = next.replace(/(src=)(["'])cid:([^"']+)\2/g, (match, prefix, quote, contentId) => {
    if (embedded.has(contentId)) return match;
    const original = attachments.find((item) => item.contentId === contentId);
    return original ? `${prefix}${quote}${escapeHtml(original.src)}${quote}` : match;
  });
  return { html: htmlWithFallback, attachments: resolved };
}

function imgTag(src, width, height, alt, extraStyle = '') {
  return `<img src="${escapeHtml(src)}" width="${width}" height="${height}" alt="${escapeHtml(alt)}" border="0" style="display:block;border:0;outline:none;text-decoration:none;width:${width}px;height:${height}px;max-width:${width}px;max-height:${height}px;${extraStyle}" />`;
}

function initialsFromDisplayName(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] || ''}${parts[parts.length - 1][0] || ''}`.toUpperCase();
  }
  const single = parts[0] || '';
  if (single.length >= 2) return single.slice(0, 2).toUpperCase();
  return (single[0] || '?').toUpperCase();
}

function roundProfilePhoto(src, alt) {
  const safeSrc = escapeHtml(src);
  const safeAlt = escapeHtml(alt);
  const radius = `${PHOTO_PX}px`;
  const vmlCircle =
    `<!--[if mso]><v:oval xmlns:v="urn:schemas-microsoft-com:vml" style="width:${PHOTO_PX}px;height:${PHOTO_PX}px;" stroked="f"><v:fill type="frame" src="${safeSrc}" /></v:oval><![endif]-->`;
  const imgCircle =
    `<!--[if !mso]><!--><img src="${safeSrc}" width="${PHOTO_PX}" height="${PHOTO_PX}" alt="${safeAlt}" border="0" style="display:block;width:${PHOTO_PX}px;height:${PHOTO_PX}px;max-width:${PHOTO_PX}px;border:0;outline:none;text-decoration:none;border-radius:${radius};-webkit-border-radius:${radius};-moz-border-radius:${radius};object-fit:cover;" /><!--<![endif]-->`;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="${PHOTO_PX}" height="${PHOTO_PX}" style="width:${PHOTO_PX}px;height:${PHOTO_PX}px;border-collapse:separate;">
    <tr>
      <td width="${PHOTO_PX}" height="${PHOTO_PX}" align="center" valign="top" style="width:${PHOTO_PX}px;height:${PHOTO_PX}px;border-radius:${radius};overflow:hidden;line-height:0;font-size:0;">
        ${vmlCircle}${imgCircle}
      </td>
    </tr>
  </table>`;
}

function initialsAvatar(name) {
  const initials = escapeHtml(initialsFromDisplayName(name));
  const radius = `${PHOTO_PX}px`;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="${PHOTO_PX}" height="${PHOTO_PX}" style="width:${PHOTO_PX}px;height:${PHOTO_PX}px;border-collapse:separate;">
    <tr>
      <td width="${PHOTO_PX}" height="${PHOTO_PX}" align="center" valign="middle" bgcolor="#EEF1F6" style="width:${PHOTO_PX}px;height:${PHOTO_PX}px;border-radius:${radius};-webkit-border-radius:${radius};background-color:#EEF1F6;text-align:center;vertical-align:middle;font-family:${FONT};font-size:40px;font-weight:700;line-height:${PHOTO_PX}px;color:${NAVY};letter-spacing:0.04em;">
        ${initials}
      </td>
    </tr>
  </table>`;
}

function socialLinks(settings) {
  const icon = (custom, fallback) => String(custom || fallback || '').trim();
  return [
    {
      label: 'Facebook',
      href: settings.facebook_url ? normalizeHref(settings.facebook_url) : '',
      iconUrl: icon(settings.facebook_icon_url, '/signature-icons/facebook.png?v=4'),
      show: Boolean(settings.show_facebook && settings.facebook_url),
    },
    {
      label: 'LinkedIn',
      href: settings.linkedin_url ? normalizeHref(settings.linkedin_url) : '',
      iconUrl: icon(settings.linkedin_icon_url, '/signature-icons/linkedin.png?v=4'),
      show: Boolean(settings.show_linkedin && settings.linkedin_url),
    },
    {
      label: 'YouTube',
      href: settings.youtube_url ? normalizeHref(settings.youtube_url) : '',
      iconUrl: icon(settings.youtube_icon_url, '/signature-icons/youtube.png?v=4'),
      show: Boolean(settings.show_youtube && settings.youtube_url),
    },
    {
      label: 'Instagram',
      href: settings.instagram_url ? normalizeHref(settings.instagram_url) : '',
      iconUrl: icon(settings.instagram_icon_url, ''),
      show: Boolean(settings.show_instagram && settings.instagram_url && settings.instagram_icon_url),
    },
  ].filter((link) => link.show && link.href);
}

function renderSocialUnderPhoto(settings) {
  const links = socialLinks(settings);
  if (links.length === 0) return '';
  const cells = links
    .map((link, index) => {
      const pad = index === 0 ? '0' : `0 0 0 ${SOCIAL_GAP_PX}px`;
      return `<td width="${SOCIAL_PX}" valign="middle" style="width:${SOCIAL_PX}px;height:${SOCIAL_PX}px;padding:${pad};vertical-align:middle;line-height:0;font-size:0;"><a href="${escapeHtml(link.href)}" target="_blank" style="color:${NAVY};text-decoration:none;display:block;width:${SOCIAL_PX}px;height:${SOCIAL_PX}px;line-height:0;">${imgTag(link.iconUrl, SOCIAL_PX, SOCIAL_PX, link.label, 'border-radius:50%;-webkit-border-radius:50%;object-fit:contain;vertical-align:middle;')}</a></td>`;
    })
    .join('');
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto;"><tr>${cells}</tr></table>`;
}

function contactItemCells(item, topGapPx = 0) {
  const iconTop = 3 + 2 + topGapPx;
  const textTop = 3 + topGapPx;
  const wrap = item.fullWidth ? 'white-space:nowrap;' : '';
  return `<td width="${ICON_PX}" valign="top" style="width:${ICON_PX}px;padding:${iconTop}px 7px 3px 0;vertical-align:top;line-height:0;font-size:0;">${imgTag(item.iconPath, ICON_PX, ICON_PX, '', 'object-fit:contain;vertical-align:middle;')}</td>
          <td valign="top" style="padding:${textTop}px 0 3px 0;vertical-align:top;font-family:${FONT};font-size:12px;line-height:17px;color:${NAVY};${wrap}">${item.contentHtml}</td>`;
}

function renderContactGrid(items) {
  if (!items.length) return '';
  const paired = items.filter((item) => !item.fullWidth);
  const solo = items.filter((item) => item.fullWidth);
  const rows = [];
  paired.forEach((item, index) => {
    const gap = index === 0 ? 0 : 3;
    rows.push(`<tr>${contactItemCells(item, gap)}</tr>`);
  });
  solo.forEach((item, index) => {
    const gap = rows.length === 0 && index === 0 ? 0 : 3;
    rows.push(`<tr>${contactItemCells(item, gap)}</tr>`);
  });
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0">${rows.join('')}</table>`;
}

async function loadOfficeSignatureSource() {
  const [settingsRes, employeeRes, profileRes] = await Promise.all([
    supabase.from('company_signature_settings').select('*').eq('id', 1).maybeSingle(),
    supabase
      .from('tenants_employee')
      .select('id, display_name, official_name, photo_url, photo, mobile, phone, fired, tenant_departement!department_id(name)')
      .eq('id', OFFICE_EMPLOYEE_ID)
      .maybeSingle(),
    supabase
      .from('user_signature_profiles')
      .select('job_title, department_override, signature_enabled')
      .eq('employee_id', OFFICE_EMPLOYEE_ID)
      .maybeSingle(),
  ]);
  if (settingsRes.error) throw settingsRes.error;
  if (employeeRes.error) throw employeeRes.error;
  if (profileRes.error) throw profileRes.error;
  const raw = settingsRes.data || {};
  return {
    settings: {
      ...DEFAULT_SETTINGS,
      ...raw,
      website_url: raw.website_url || DEFAULT_SETTINGS.website_url,
      facebook_url: raw.facebook_url || DEFAULT_SETTINGS.facebook_url,
      linkedin_url: raw.linkedin_url || DEFAULT_SETTINGS.linkedin_url,
      youtube_url: raw.youtube_url || DEFAULT_SETTINGS.youtube_url,
      office_address: raw.office_address || DEFAULT_SETTINGS.office_address,
      signature_disclaimer: raw.signature_disclaimer || DEFAULT_SETTINGS.signature_disclaimer,
      company_name: raw.company_name || DEFAULT_SETTINGS.company_name,
    },
    employee: employeeRes.data || {},
    profile: profileRes.data || {},
  };
}

function usablePhoto(employee) {
  const candidates = [employee.photo_url, employee.photo]
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  return candidates.find((url) => /^https?:\/\//i.test(url) || url.startsWith('/')) || '';
}

function buildSignatureHtml({ settings, employee, profile }) {
  const name = String(employee.official_name || employee.display_name || 'Ai Agent').trim();
  const departmentRow = Array.isArray(employee.tenant_departement)
    ? employee.tenant_departement[0]
    : employee.tenant_departement;
  const department = String(profile.department_override || departmentRow?.name || '').trim();
  const title = String(profile.job_title || OFFICE_ROLE).trim();
  const roleLine = [title, department].filter(Boolean).join(' &middot; ');
  const email = OFFICE_EMAIL;
  const websiteUrl = settings.show_website === false ? '' : normalizeHref(settings.website_url || 'https://www.deckerlaw.co.il');
  const websiteLabel = websiteUrl ? displayWebsite(websiteUrl) : '';
  const rawAddress = settings.show_office_address === false ? '' : String(settings.office_address || '').trim();
  const address = rawAddress
    ? rawAddress
        .split(/\n+/)
        .map((line) => line.trim().replace(/,+$/, ''))
        .filter(Boolean)
        .join(', ')
    : '';
  const mapsHref = address ? googleMapsHref(address) : '';
  const phone = String(employee.mobile || employee.phone || '').trim();
  const officePhone = settings.show_office_phone ? String(settings.office_phone || '').trim() : '';
  const photo = usablePhoto(employee);
  const logo = settings.show_logo === false ? '' : String(settings.logo_url || '/DPLOGO1.png').trim();
  const duns = settings.show_secondary_logo === false ? '' : String(settings.secondary_logo_url || '').trim();
  const company = String(settings.company_name || 'Decker Pex & Co. Law Offices').trim();
  const disclaimer = disclaimerToHtml(settings.signature_disclaimer || '');
  const socialCount = socialLinks(settings).length;
  const leftColWidth = Math.max(PHOTO_PX, socialCount * SOCIAL_PX + Math.max(0, socialCount - 1) * SOCIAL_GAP_PX);
  const photoBlock = photo ? roundProfilePhoto(photo, name) : initialsAvatar(name);
  const useLogo = Boolean(logo);
  const useDuns = Boolean(duns);
  const brandingWidth = Math.max(useLogo ? LOGO_WIDTH : 0, useDuns ? DUNS_WIDTH : 0);

  const contactItems = [
    phone ? { iconPath: '/signature-icons/phone.png?v=4', contentHtml: escapeHtml(phone) } : null,
    officePhone && officePhone !== phone
      ? { iconPath: '/signature-icons/phone.png?v=4', contentHtml: escapeHtml(officePhone) }
      : null,
    {
      iconPath: '/signature-icons/email.png?v=4',
      contentHtml: `<a href="mailto:${escapeHtml(email)}" style="color:${NAVY};text-decoration:none;">${escapeHtml(email)}</a>`,
    },
    websiteUrl
      ? {
          iconPath: '/signature-icons/globe.png?v=4',
          contentHtml: `<a href="${escapeHtml(websiteUrl)}" target="_blank" style="color:${NAVY};text-decoration:none;">${escapeHtml(websiteLabel)}</a>`,
        }
      : null,
    address
      ? {
          iconPath: '/signature-icons/pin.png?v=4',
          contentHtml: mapsHref
            ? `<a href="${escapeHtml(mapsHref)}" target="_blank" style="color:${NAVY};text-decoration:none;">${escapeHtml(address)}</a>`
            : escapeHtml(address),
          fullWidth: true,
        }
      : null,
  ].filter(Boolean);

  const goldAccent = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="44" style="width:44px;">
          <tr><td height="2" bgcolor="${GOLD}" style="height:2px;line-height:2px;font-size:0;background-color:${GOLD};">&nbsp;</td></tr>
        </table>`;

  const brandingCol =
    useLogo || useDuns
      ? `<td width="${brandingWidth}" valign="top" align="center" style="width:${brandingWidth}px;padding:12px 6px 12px 0;vertical-align:top;text-align:center;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" width="${brandingWidth}" style="width:${brandingWidth}px;">
            ${useLogo ? `<tr><td align="center" style="padding:0;text-align:center;line-height:0;font-size:0;">${imgTag(logo, LOGO_WIDTH, LOGO_HEIGHT, company, `width:${LOGO_WIDTH}px;height:${LOGO_HEIGHT}px;object-fit:contain;margin:0 auto;`)}</td></tr>` : ''}
            ${useDuns ? `<tr><td align="center" style="padding:0;text-align:center;line-height:0;font-size:0;">${imgTag(duns, DUNS_WIDTH, DUNS_HEIGHT, 'Duns 100', `width:${DUNS_WIDTH}px;height:${DUNS_HEIGHT}px;object-fit:contain;margin:-${DUNS_PULL_UP_PX}px auto 0;`)}</td></tr>` : ''}
          </table>
        </td>`
      : '';

  const ruleStack = RULE_SEGMENTS.map(
    (segment) =>
      `<tr><td width="1" height="${segment.heightPx}" bgcolor="${segment.color}" style="width:1px;height:${segment.heightPx}px;padding:0;background-color:${segment.color};font-size:0;line-height:0;">&nbsp;</td></tr>`,
  ).join('');
  const ruleCols = brandingCol
    ? `<td width="14" style="width:14px;font-size:0;line-height:0;">&nbsp;</td>
    <td width="1" valign="middle" style="width:1px;min-width:1px;max-width:1px;padding:0;vertical-align:middle;font-size:0;line-height:0;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="1" height="${RULE_HEIGHT_PX}" style="width:1px;height:${RULE_HEIGHT_PX}px;border-collapse:collapse;">${ruleStack}</table>
    </td>
    <td width="14" style="width:14px;font-size:0;line-height:0;">&nbsp;</td>`
    : '';
  const columnCount = 2 + (ruleCols ? 3 : 0) + (brandingCol ? 1 : 0);
  const detailsWidth = Math.max(
    240,
    SIGNATURE_WIDTH - (leftColWidth + 4 + 16) - (ruleCols ? 29 : 0) - (brandingCol ? brandingWidth + 6 : 0),
  );
  const disclaimerRow = disclaimer
    ? `<tr>
        <td colspan="${columnCount}" style="padding:14px 0 0 0;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse;width:100%;">
            <tr>
              <td style="border:1px solid ${DIVIDER};padding:8px;font-family:${FONT};font-size:10px;line-height:14px;color:${NAVY};text-align:justify;">${disclaimer}</td>
            </tr>
          </table>
        </td>
      </tr>`
    : '';

  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="${SIGNATURE_WIDTH}" data-email-signature="1" style="border-collapse:collapse;background-color:#ffffff;width:${SIGNATURE_WIDTH}px;max-width:${SIGNATURE_WIDTH}px;">
  <tr>
    <td width="${leftColWidth}" valign="middle" align="left" style="width:${leftColWidth}px;padding:12px 16px 12px 4px;vertical-align:middle;text-align:left;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0">
        <tr>
          <td valign="top" align="left" style="vertical-align:top;text-align:left;">${photoBlock}</td>
        </tr>
        <tr>
          <td valign="top" align="center" style="vertical-align:top;text-align:center;padding-top:${PHOTO_SOCIAL_GAP_PX}px;">
            ${renderSocialUnderPhoto(settings)}
          </td>
        </tr>
      </table>
    </td>
    <td width="${detailsWidth}" valign="top" style="width:${detailsWidth}px;vertical-align:top;padding:12px 0;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="${detailsWidth}" style="width:${detailsWidth}px;">
        <tr>
          <td align="left" style="text-align:left;">
            <div style="font-family:${FONT};font-size:18px;line-height:22px;font-weight:700;color:${NAVY};letter-spacing:0.08em;text-transform:uppercase;">${escapeHtml(name)}</div>
            ${roleLine ? `<div style="font-family:${FONT};font-size:12px;line-height:16px;color:${GRAY};white-space:nowrap;">${roleLine}</div>` : ''}
          </td>
        </tr>
        <tr>
          <td align="left" style="text-align:left;padding:3px 0 10px 0;">${goldAccent}</td>
        </tr>
        <tr>
          <td align="left" style="text-align:left;">${renderContactGrid(contactItems)}</td>
        </tr>
      </table>
    </td>
    ${ruleCols}
    ${brandingCol}
  </tr>
  ${disclaimerRow}
</table>`;
}

async function buildOfficeIntakeSignature() {
  if (cachedSignature && Date.now() - cachedAt < SIGNATURE_TTL_MS) {
    return cachedSignature;
  }
  const source = await loadOfficeSignatureSource();
  if (source.settings.signature_enabled === false || source.profile.signature_enabled === false) {
    cachedSignature = { html: '', attachments: [], fromName: 'Decker Pex & Co. Law Offices' };
    cachedAt = Date.now();
    return cachedSignature;
  }
  const rendered = buildSignatureHtml(source);
  const inlined = await inlineSignatureImages(rendered);
  cachedSignature = {
    html: `<div><br></div><div data-email-signature="1">${inlined.html}</div>`,
    attachments: inlined.attachments,
    fromName: String(source.settings.company_name || 'Decker Pex & Co. Law Offices').trim(),
  };
  cachedAt = Date.now();
  return cachedSignature;
}

module.exports = {
  buildOfficeIntakeSignature,
};
