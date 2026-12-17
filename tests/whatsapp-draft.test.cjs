const assert = require('node:assert/strict');
const { test } = require('node:test');
const { whatsappDraftUrl } = require('../electron/whatsapp-draft.cjs');

const prefix = 'msghub://whatsapp/personal?';

test('opens the WhatsApp Web composer with the exact phone and text', () => {
  const text = 'Hi! I’m testing “a & b” + 100% # 🌎\nSecond line';
  const draft = new URL(whatsappDraftUrl(`${prefix}phone=%2B12025550123&text=${encodeURIComponent(text)}`));
  assert.equal(draft.origin, 'https://web.whatsapp.com');
  assert.equal(draft.pathname, '/send');
  assert.deepEqual([...draft.searchParams], [['phone', '12025550123'], ['text', text]]);
  assert.equal(new URL(whatsappDraftUrl(`${prefix}text=Hi+there&phone=12025550123`)).searchParams.get('text'), 'Hi there');
});

test('rejects malformed links, other destinations and ambiguous parameters', () => {
  const query = 'phone=12025550123&text=Hi';
  for (const link of [
    null,
    `https://whatsapp/personal?${query}`,
    `msghub://whatsapp/work?${query}`,
    `msghub://whatsapp@another.test/personal?${query}`,
    `msghub://whatsapp:443/personal?${query}`,
    `${prefix}${query}#extra`,
    `${prefix}${query}&phone=12025550124`,
    `${prefix}${query}&text=Other`,
    `${prefix}${query}&action=send`,
    `${prefix}phone=02025550123&text=Hi`,
    `${prefix}phone=1202-555-0123&text=Hi`,
    `${prefix}phone=1234567890123456&text=Hi`,
    `${prefix}phone=12025550123`,
    `${prefix}phone=12025550123&text=%00`,
    `${prefix}phone=12025550123&text=%FF`,
    `${prefix}phone=12025550123&text=%`,
    `${prefix}phone=12025550123&text=%20`
  ]) assert.equal(whatsappDraftUrl(link), null, String(link));
});
