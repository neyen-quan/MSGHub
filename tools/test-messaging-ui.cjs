// Executed against the real packaged renderer in the disposable Windows QA profile.
module.exports = async function testMessagingUI(contents, seed) {
 return contents.executeJavaScript(`(async () => {
  const check = (value, message) => { if (!value) throw Error(message); };
  const pause = () => new Promise(r => setTimeout(r, 180));
  check(document.querySelectorAll('.tabs .tab-entry').length === 3, 'Only messaging, timer and tasks should remain');
  check(!document.querySelector('.tabs').textContent.includes('Documentos'), 'Documents tab is still visible');
  if (${Boolean(seed)}) {
    const mode = document.querySelector('.work-mode-toggle');
    if (mode.getAttribute('aria-pressed') !== 'true') { mode.click(); await pause(); }
    check(document.querySelectorAll('.messaging-chat-bar .ai-chat-tab').length === 6, 'Expected six default accounts');
    const add = async service => {
      document.querySelector('.message-add-account').click(); await pause();
      const select = document.querySelector('#message-service');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, service);
      select.dispatchEvent(new Event('change', { bubbles: true })); await pause();
      document.querySelector('[aria-label="Agregar cuenta de mensajería"]').requestSubmit(); await pause();
    };
    await add('whatsapp');
    const tabs = () => document.querySelectorAll('.messaging-chat-bar .ai-chat-tab');
    const remove = async confirm => {
      tabs()[6].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      await pause();
      const original = window.confirm;
      window.confirm = () => confirm;
      try { document.querySelector('.tab-context-menu button:last-child').click(); }
      finally { window.confirm = original; }
      await pause();
    };
    await remove(false);
    check(tabs().length === 7, 'Cancel must retain the extra account');
    await remove(true);
    for (let attempt=0; attempt<20 && tabs().length!==6; attempt++) await pause();
    check(tabs().length === 6 && tabs()[0].classList.contains('active'), 'Removal must restore an active tab');
    await add('whatsapp');
    await add('telegram');
  }
  const accounts = JSON.parse(localStorage.getItem('msghub-messaging-accounts'));
  check(accounts.length === 8, 'Eight accounts must survive launch/restart');
  check(accounts[6].id === 'wa-extra-7' && accounts[7].id === 'telegram-extra-8', 'Service choice or stable ID changed');
  check(document.querySelectorAll('.messaging-chat-bar .ai-chat-tab').length === 8, 'Eight sub-tabs must render');
  check(document.querySelector('.message-add-account').disabled, 'Ninth account must be blocked');
  const muted = JSON.parse(localStorage.getItem('msghub-muted-messaging-apps'));
  check(accounts.every(a => muted.includes(a.id)), 'Added accounts must inherit active work mode');
  return { ok: true, accounts: accounts.length, serviceChoice: true, limit: true, workMode: true, persisted: !${Boolean(seed)} };
 })()`);
};
