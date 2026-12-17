const LINK_PREFIX = /^msghub:\/\/whatsapp\/personal\?/i;

function whatsappDraftUrl(link) {
  if (typeof link !== 'string' || !LINK_PREFIX.test(link) || /[#\s\u0000-\u001f\u007f]/u.test(link)) return null;
  const query = link.slice(link.indexOf('?') + 1);
  // URLSearchParams replaces invalid UTF-8 silently. Reject damaged links.
  try { decodeURIComponent(query); } catch { return null; }

  const params = new URLSearchParams(query);
  const phone = params.getAll('phone');
  const text = params.getAll('text');
  if (params.size !== 2 || phone.length !== 1 || text.length !== 1) return null;
  const digits = phone[0].replace(/^\+/, '');
  if (!/^[1-9]\d{1,14}$/.test(digits)) return null;
  if (!text[0].trim() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text[0])) return null;
  return `https://web.whatsapp.com/send?phone=${digits}&text=${encodeURIComponent(text[0])}`;
}

module.exports = { whatsappDraftUrl };
