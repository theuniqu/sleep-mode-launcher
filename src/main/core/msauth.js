// Вход через Microsoft (device code flow) -> Xbox Live -> XSTS -> Minecraft Services.
// ВАЖНО: нужен свой Client ID приложения Azure (бесплатно, публичный клиент), а Mojang
// должна одобрить это приложение для доступа к Minecraft API. Без этого вход не заработает.
const { UA } = require('./net');

const TENANT = 'https://login.microsoftonline.com/consumers/oauth2/v2.0';
const SCOPE = 'XboxLive.signin offline_access';

async function form(url, params) {
  const r = await fetch(url, { method: 'POST', headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}
async function jpost(url, body, headers = {}) {
  const r = await fetch(url, { method: 'POST', headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Accept: 'application/json', ...headers }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, json: j };
}

// Понятные сообщения для частых ошибок Azure (код AADSTS).
function friendly(msg) {
  const code = (String(msg).match(/AADSTS(\d+)/) || [])[1];
  const map = {
    700016: 'Microsoft не нашёл приложение с таким Client ID. Проверьте, что скопировали «Application (client) ID» (а не Object ID) именно из вашего приложения.',
    70002: 'Приложение не настроено как публичный клиент: в Azure откройте Authentication и включите «Allow public client flows».',
    70011: 'Не хватает прав у приложения: убедитесь, что для приложения разрешён доступ «XboxLive.signin».',
    90002: 'Microsoft не распознал арендатора приложения. Выберите тип учётных записей «Personal Microsoft accounts».',
    700025: 'Приложение создано как конфиденциальное. Включите «Allow public client flows» в разделе Authentication.',
    50059: 'Не удалось определить арендатора. Для приложения нужен тип учётных записей «Personal Microsoft accounts».'
  };
  return map[code] || String(msg).split(/\r?\n/)[0].slice(0, 220);
}

async function startDeviceCode(clientId) {
  const r = await form(`${TENANT}/devicecode`, { client_id: clientId, scope: SCOPE });
  if (!r.json.device_code) throw new Error(friendly(r.json.error_description || r.json.error || 'Не удалось начать вход: проверьте Client ID'));
  return { deviceCode: r.json.device_code, userCode: r.json.user_code, url: r.json.verification_uri, expiresIn: r.json.expires_in, interval: r.json.interval || 5 };
}
async function pollDeviceCode(clientId, dc, signal) {
  const end = Date.now() + dc.expiresIn * 1000;
  while (Date.now() < end) {
    if (signal && signal.aborted) throw Object.assign(new Error('Отменено'), { name: 'AbortError' });
    await new Promise(r => setTimeout(r, dc.interval * 1000));
    const r = await form(`${TENANT}/token`, { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', client_id: clientId, device_code: dc.deviceCode });
    if (r.json.access_token) return r.json;
    if (r.json.error && r.json.error !== 'authorization_pending' && r.json.error !== 'slow_down') throw new Error(r.json.error_description || r.json.error);
  }
  throw new Error('Время входа истекло');
}
async function refresh(clientId, refreshToken) {
  const r = await form(`${TENANT}/token`, { grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshToken, scope: SCOPE });
  if (!r.json.access_token) throw new Error('Сессия истекла, войдите заново');
  return r.json;
}

// access_token Microsoft -> профиль Minecraft
async function minecraftLogin(msAccess) {
  const xbl = await jpost('https://user.auth.xboxlive.com/user/authenticate', { Properties: { AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: 'd=' + msAccess }, RelyingParty: 'http://auth.xboxlive.com', TokenType: 'JWT' });
  if (!xbl.json.Token) throw new Error('Xbox Live отклонил вход');
  const xsts = await jpost('https://xsts.auth.xboxlive.com/xsts/authorize', { Properties: { SandboxId: 'RETAIL', UserTokens: [xbl.json.Token] }, RelyingParty: 'rp://api.minecraftservices.com/', TokenType: 'JWT' });
  if (!xsts.json.Token) {
    const code = xsts.json.XErr;
    throw new Error(code === 2148916233 ? 'У этой учётной записи Microsoft нет профиля Xbox' : code === 2148916238 ? 'Детская учётная запись: нужно добавить её в семью' : 'XSTS: ошибка ' + code);
  }
  const uhs = xbl.json.DisplayClaims.xui[0].uhs;
  const mc = await jpost('https://api.minecraftservices.com/authentication/login_with_xbox', { identityToken: `XBL3.0 x=${uhs};${xsts.json.Token}` });
  if (!mc.json.access_token) throw new Error(mc.status === 403 ? 'Mojang не одобрила это приложение Azure для Minecraft API (нужна заявка Mojang)' : 'Minecraft: вход отклонён');
  const pr = await fetch('https://api.minecraftservices.com/minecraft/profile', { headers: { Authorization: 'Bearer ' + mc.json.access_token, 'User-Agent': UA } });
  if (pr.status === 404) throw new Error('На этой учётной записи нет Minecraft Java Edition');
  const p = await pr.json();
  return { accessToken: mc.json.access_token, expiresAt: Date.now() + (mc.json.expires_in - 60) * 1000, uuid: p.id, name: p.name, skin: ((p.skins || []).find(s => s.state === 'ACTIVE') || {}).url || null };
}

module.exports = { startDeviceCode, pollDeviceCode, refresh, minecraftLogin };
