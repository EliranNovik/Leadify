const axios = require('axios');
const { createClient } = require('@supabase/supabase-js');
const { resolveHistoryCustomerPhone } = require('../lib/whatsappStaffPhone');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const GRAPH = 'https://graph.facebook.com/v21.0';

function graphMessage(err) {
  const message = err?.response?.data?.error?.message || err?.message || 'Meta request failed';
  return String(message).slice(0, 300);
}

function appCredentials() {
  const appId = process.env.META_APP_ID || process.env.FACEBOOK_APP_ID || '';
  const appSecret = process.env.META_APP_SECRET || process.env.FACEBOOK_APP_SECRET || '';
  return { appId, appSecret };
}

async function employeeFromRequest(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return null;

  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) return null;
  const user = data.user;

  const { data: byAuth } = await supabase
    .from('users')
    .select('id, employee_id, email')
    .eq('auth_id', user.id)
    .maybeSingle();
  if (byAuth?.employee_id) return byAuth;

  if (user.email) {
    const { data: byEmail } = await supabase
      .from('users')
      .select('id, employee_id, email')
      .eq('email', user.email)
      .maybeSingle();
    if (byEmail?.employee_id) return byEmail;
  }
  return byAuth || null;
}

async function exchangeCode(appId, appSecret, code, redirectUri) {
  const params = { client_id: appId, client_secret: appSecret, code };
  if (redirectUri) params.redirect_uri = redirectUri;
  const { data } = await axios.get(`${GRAPH}/oauth/access_token`, {
    params,
    timeout: 20000,
  });
  if (!data?.access_token) throw new Error('Meta did not return an access token');
  return data.access_token;
}

async function exchangeCodeFlexible(appId, appSecret, code, redirectUri) {
  try {
    return await exchangeCode(appId, appSecret, code, redirectUri);
  } catch (err) {
    const message = graphMessage(err);
    const redirectProblem = /redirect_uri|verification code/i.test(message);
    if (!redirectProblem) throw err;
    const fallbackUri = redirectUri ? '' : 'https://rainmakerqueen.org/my-whatsapp';
    if (fallbackUri === redirectUri) throw err;
    return exchangeCode(appId, appSecret, code, fallbackUri);
  }
}

async function wabaIdsFromToken(token, appId, appSecret) {
  const { data } = await axios.get(`${GRAPH}/debug_token`, {
    params: { input_token: token, access_token: `${appId}|${appSecret}` },
    timeout: 20000,
  });
  const scopes = data?.data?.granular_scopes || [];
  const ids = [];
  for (const scope of scopes) {
    if (scope.scope !== 'whatsapp_business_management' && scope.scope !== 'whatsapp_business_messaging') continue;
    for (const target of scope.target_ids || []) {
      const id = String(target || '').trim();
      if (id && !ids.includes(id)) ids.push(id);
    }
  }
  return ids;
}

async function wabaFromToken(token, appId, appSecret) {
  const ids = await wabaIdsFromToken(token, appId, appSecret);
  return ids[0] || '';
}

async function phoneForWaba(wabaId, token, preferredId) {
  const { data } = await axios.get(`${GRAPH}/${wabaId}/phone_numbers`, {
    headers: { Authorization: `Bearer ${token}` },
    params: { fields: 'id,display_phone_number,is_on_biz_app,platform_type' },
    timeout: 20000,
  });
  const rows = Array.isArray(data?.data) ? data.data : [];
  const chosen = rows.find((row) => String(row.id) === String(preferredId))
    || rows.find((row) => row.is_on_biz_app === true)
    || rows[0];
  if (!chosen) return { id: preferredId || '', display: '' };
  return {
    id: String(chosen.id || preferredId || ''),
    display: chosen.display_phone_number || '',
  };
}

async function wabaIdsFromBusiness(businessId, token) {
  const id = String(businessId || '').trim();
  if (!id) return [];
  const ids = [];
  for (const edge of ['owned_whatsapp_business_accounts', 'client_whatsapp_business_accounts']) {
    try {
      const { data } = await axios.get(`${GRAPH}/${id}/${edge}`, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 20000,
      });
      for (const row of data?.data || []) {
        const wabaId = String(row?.id || '').trim();
        if (wabaId && !ids.includes(wabaId)) ids.push(wabaId);
      }
    } catch (err) {
      console.warn('WhatsApp business account lookup failed:', graphMessage(err));
    }
  }
  return ids;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function requestSmbSync(phoneNumberId, token, syncType) {
  let lastError = '';
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const { data } = await axios.post(
        `${GRAPH}/${phoneNumberId}/smb_app_data`,
        { messaging_product: 'whatsapp', sync_type: syncType },
        { headers: { Authorization: `Bearer ${token}` }, timeout: 20000 },
      );
      return { ok: true, requestId: data?.request_id || '', already: false };
    } catch (err) {
      lastError = graphMessage(err);
      const already = /already|once|2593107|135000/i.test(lastError);
      if (already) return { ok: true, requestId: '', already: true };
      if (attempt < 3) await sleep(1500);
    }
  }
  return { ok: false, requestId: '', already: false, error: lastError };
}

async function startCoexistenceSync(phoneNumberId, token) {
  const contacts = await requestSmbSync(phoneNumberId, token, 'smb_app_state_sync');
  const history = await requestSmbSync(phoneNumberId, token, 'history');
  if (contacts.ok && history.ok) {
    await recordHistoryState(phoneNumberId, contacts.already && history.already ? 'requested' : 'syncing');
    return { ok: true, warning: null };
  }
  const detail = history.error || contacts.error || 'Meta did not start the chat history sync.';
  await recordHistoryState(phoneNumberId, 'pending');
  return {
    ok: false,
    warning: `The number is saved. Keep the WhatsApp Business app open and finish the history sync: ${detail}`,
  };
}

async function subscribeWaba(wabaId, token) {
  let lastError = '';
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await axios.post(
        `${GRAPH}/${wabaId}/subscribed_apps`,
        {},
        { headers: { Authorization: `Bearer ${token}` }, timeout: 20000 },
      );
      return { ok: true, warning: null };
    } catch (err) {
      lastError = graphMessage(err);
      if (attempt < 3) await sleep(1500);
    }
  }
  return {
    ok: false,
    warning: `The number is saved. Meta did not subscribe this account to the CRM webhook: ${lastError}`,
  };
}

async function recordHistoryState(phoneNumberId, status) {
  if (!phoneNumberId || !status) return;
  const { error } = await supabase
    .from('whatsapp_coexistence_numbers')
    .update({ history_sync_status: status, updated_at: new Date().toISOString() })
    .eq('phone_number_id', String(phoneNumberId));
  if (error && !/whatsapp_coexistence_numbers|schema cache/i.test(error.message || '')) {
    console.warn('WhatsApp history status update failed:', error.message);
  }
}

function digits(value) {
  return String(value || '').replace(/\D/g, '');
}

async function ingestEchoes(value, wabaId, processIncomingMessage) {
  const phoneNumberId = value.metadata?.phone_number_id || null;
  let failed = false;
  for (const echo of value.message_echoes || []) {
    const customerPhone = resolveHistoryCustomerPhone({
      threadId: echo.to,
      from: echo.from,
      to: echo.to,
      displayPhone: value.metadata?.display_phone_number,
      outbound: true,
    });
    if (!customerPhone) continue;
    const saved = await processIncomingMessage(echo, value.contacts || [], {
      businessPhoneNumberId: phoneNumberId,
      wabaId,
      customerPhone,
      direction: 'out',
      ingestSource: 'echo',
      skipNotify: true,
    });
    if (saved === false) failed = true;
  }
  return !failed;
}

async function displayPhoneForHistory(value) {
  const fromMeta = digits(value.metadata?.display_phone_number);
  if (fromMeta) return fromMeta;
  const phoneNumberId = value.metadata?.phone_number_id || null;
  if (!phoneNumberId) return '';
  const { data } = await supabase
    .from('whatsapp_coexistence_numbers')
    .select('display_phone_number')
    .eq('phone_number_id', phoneNumberId)
    .maybeSingle();
  return digits(data?.display_phone_number);
}

async function ingestHistory(value, wabaId, processIncomingMessage) {
  const phoneNumberId = value.metadata?.phone_number_id || null;
  const displayPhone = await displayPhoneForHistory(value);
  if (displayPhone && !value.metadata?.display_phone_number) {
    value.metadata = { ...(value.metadata || {}), display_phone_number: displayPhone };
  }
  let failed = false;
  const blocks = value.history || [];

  for (const block of blocks) {
    const decline = (block.errors || []).find((err) => Number(err.code) === 2593109);
    if (decline || (block.errors || []).length) {
      await recordHistoryState(phoneNumberId, decline ? 'declined' : 'error');
      continue;
    }
    const progress = block.metadata?.progress;
    if (progress != null) {
      await recordHistoryState(phoneNumberId, Number(progress) >= 100 ? 'complete' : `syncing ${progress}%`);
    }
    for (const thread of block.threads || []) {
      const customer = thread.id;
      const customerDigits = digits(customer);
      for (const message of thread.messages || []) {
        const fromDigits = digits(message.from);
        const outbound = Boolean(fromDigits && customerDigits && fromDigits !== customerDigits)
          || (displayPhone && fromDigits === displayPhone);
        const customerPhone = resolveHistoryCustomerPhone({
          threadId: customer,
          from: message.from,
          to: message.to,
          displayPhone: value.metadata?.display_phone_number,
          outbound,
        });
        if (!customerPhone) continue;
        const saved = await processIncomingMessage(message, value.contacts || [], {
          businessPhoneNumberId: phoneNumberId,
          wabaId,
          customerPhone,
          direction: outbound ? 'out' : 'in',
          ingestSource: 'history',
          skipNotify: true,
        });
        if (saved === false) failed = true;
      }
    }
  }

  // Media follow-ups reuse field "history" but arrive as messages or message_echoes
  // with the same wamid as the earlier media_placeholder.
  for (const message of value.messages || []) {
    const fromDigits = digits(message.from);
    const outbound = Boolean(displayPhone && fromDigits === displayPhone);
    const customerPhone = resolveHistoryCustomerPhone({
      threadId: outbound ? message.to : message.from,
      from: message.from,
      to: message.to,
      displayPhone: value.metadata?.display_phone_number,
      outbound,
    });
    if (!customerPhone) continue;
    const saved = await processIncomingMessage(message, value.contacts || [], {
      businessPhoneNumberId: phoneNumberId,
      wabaId,
      customerPhone,
      direction: outbound ? 'out' : 'in',
      ingestSource: 'history',
      skipNotify: true,
    });
    if (saved === false) failed = true;
  }

  for (const echo of value.message_echoes || []) {
    const customerPhone = resolveHistoryCustomerPhone({
      threadId: echo.to,
      from: echo.from,
      to: echo.to,
      displayPhone: value.metadata?.display_phone_number,
      outbound: true,
    });
    if (!customerPhone) continue;
    const saved = await processIncomingMessage(echo, value.contacts || [], {
      businessPhoneNumberId: phoneNumberId,
      wabaId,
      customerPhone,
      direction: 'out',
      ingestSource: 'history',
      skipNotify: true,
    });
    if (saved === false) failed = true;
  }

  const followUpCount = (value.messages || []).length + (value.message_echoes || []).length;
  if (!failed && blocks.length === 0 && followUpCount === 0) {
    await recordHistoryState(phoneNumberId, 'empty');
  }
  return !failed;
}

async function handleCoexistenceChange(change, wabaId, processIncomingMessage) {
  const field = change?.field;
  const value = change?.value || {};
  const phoneNumberId = value.metadata?.phone_number_id || null;
  try {
    if (field === 'smb_app_state_sync') {
      console.log('WhatsApp coexistence app state', phoneNumberId || 'unknown number');
      return true;
    }
    if (field === 'smb_message_echoes' || field === 'message_echoes') {
      return ingestEchoes(value, wabaId, processIncomingMessage);
    }
    if (field === 'history') {
      return ingestHistory(value, wabaId, processIncomingMessage);
    }
    return true;
  } catch (err) {
    console.error('WhatsApp coexistence webhook failed:', err?.message || err);
    return false;
  }
}

function pendingPhoneId(employeeId) {
  return `pending:${employeeId}`;
}

function normalizeConnectionMode(value) {
  return String(value || '').trim().toLowerCase() === 'cloud_api' ? 'cloud_api' : 'coexistence';
}

function isCloudApiConnectionMode(mode) {
  return normalizeConnectionMode(mode) === 'cloud_api';
}

async function storeConnection(row) {
  const next = { ...row };
  if (next.auto_create_leads == null && next.phone_number_id) {
    const { data: existing } = await supabase
      .from('whatsapp_coexistence_numbers')
      .select('auto_create_leads')
      .eq('phone_number_id', next.phone_number_id)
      .maybeSingle();
    if (existing && typeof existing.auto_create_leads === 'boolean') {
      next.auto_create_leads = existing.auto_create_leads;
    }
  }
  const { error } = await supabase.from('whatsapp_coexistence_numbers').upsert(next, { onConflict: 'phone_number_id' });
  if (error) {
    const missing = /whatsapp_coexistence_numbers|schema cache/i.test(error.message || '');
    const wrapped = new Error(missing
      ? 'Run sql/2026-12-16_whatsapp_coexistence.sql in Supabase, then connect the number again.'
      : 'The number connected at Meta, and the CRM could not store it.');
    wrapped.statusCode = 500;
    wrapped.causeMessage = error.message;
    throw wrapped;
  }
}

async function resolveConnectedPhone(accessToken, appId, appSecret, preferredWaba, preferredPhone, businessId) {
  let wabaId = String(preferredWaba || '').trim();
  let phoneNumberId = String(preferredPhone || '').trim();
  let displayPhone = '';
  const wabaIds = [];
  const addIds = (ids) => {
    for (const id of ids || []) {
      const value = String(id || '').trim();
      if (value && value !== 'pending' && !wabaIds.includes(value)) wabaIds.push(value);
    }
  };
  addIds(wabaId ? [wabaId] : []);

  for (let attempt = 0; attempt < 12; attempt += 1) {
    try {
      addIds(await wabaIdsFromToken(accessToken, appId, appSecret));
    } catch (err) {
      console.warn('WhatsApp token account lookup failed:', graphMessage(err));
    }
    if (businessId) addIds(await wabaIdsFromBusiness(businessId, accessToken));

    for (const candidate of wabaIds) {
      try {
        const phone = await phoneForWaba(candidate, accessToken, phoneNumberId);
        if (phone.id) {
          return {
            wabaId: candidate,
            phoneNumberId: phone.id,
            displayPhone: phone.display || '',
          };
        }
        if (!wabaId) wabaId = candidate;
      } catch (err) {
        console.warn('WhatsApp phone lookup failed:', graphMessage(err));
      }
    }
    if (phoneNumberId && (wabaId || wabaIds[0])) {
      return {
        wabaId: wabaId || wabaIds[0],
        phoneNumberId,
        displayPhone,
      };
    }
    if (attempt < 11) await sleep(2000);
  }

  if (phoneNumberId && wabaId) {
    return { wabaId, phoneNumberId, displayPhone };
  }
  return { wabaId: wabaId || wabaIds[0] || '', phoneNumberId, displayPhone };
}

async function completeStoredConnection(
  employee,
  accessToken,
  preferredWaba,
  preferredPhone,
  pendingId,
  businessId,
  connectionMode = 'coexistence',
) {
  const cloudApiOnly = isCloudApiConnectionMode(connectionMode);
  const { appId, appSecret } = appCredentials();
  const resolved = await resolveConnectedPhone(
    accessToken,
    appId,
    appSecret,
    preferredWaba,
    preferredPhone,
    businessId,
  );
  const now = new Date().toISOString();
  if (!resolved.phoneNumberId || !resolved.wabaId) {
    await storeConnection({
      employee_id: employee.employee_id,
      phone_number_id: pendingId,
      waba_id: resolved.wabaId || 'pending',
      display_phone_number: null,
      access_token: accessToken,
      status: 'pending',
      history_sync_status: cloudApiOnly ? 'crm_only' : 'pending',
      connection_mode: normalizeConnectionMode(connectionMode),
      connected_by_user_id: employee.id || null,
      updated_at: now,
    });
    return { pending: true };
  }

  const subscribed = await subscribeWaba(resolved.wabaId, accessToken);
  await storeConnection({
    employee_id: employee.employee_id,
    phone_number_id: resolved.phoneNumberId,
    waba_id: resolved.wabaId,
    display_phone_number: resolved.displayPhone || null,
    access_token: accessToken,
    status: 'connected',
    history_sync_status: cloudApiOnly ? 'crm_only' : 'pending',
    connection_mode: normalizeConnectionMode(connectionMode),
    connected_by_user_id: employee.id || null,
    connected_at: now,
    updated_at: now,
  });
  if (pendingId && pendingId !== resolved.phoneNumberId) {
    await supabase
      .from('whatsapp_coexistence_numbers')
      .delete()
      .eq('employee_id', employee.employee_id)
      .eq('phone_number_id', pendingId);
  }
  if (!subscribed.ok) await sleep(1500);
  let synced = { ok: true, warning: null };
  if (!cloudApiOnly) {
    synced = await startCoexistenceSync(resolved.phoneNumberId, accessToken);
  }
  const warning = [subscribed.warning, synced.warning].filter(Boolean).join(' ') || null;
  return {
    pending: false,
    phoneNumberId: resolved.phoneNumberId,
    wabaId: resolved.wabaId,
    displayPhone: resolved.displayPhone || null,
    connectionMode: normalizeConnectionMode(connectionMode),
    subscribed: subscribed.ok,
    historySync: cloudApiOnly ? true : synced.ok,
    warning,
  };
}

async function connectNumber(req, res) {
  try {
    const employee = await employeeFromRequest(req);
    if (!employee?.employee_id) {
      return res.status(401).json({ error: 'Sign in with an employee account before connecting a WhatsApp number.' });
    }

    const code = String(req.body?.code || '').trim();
    if (!code) return res.status(400).json({ error: 'Meta did not return a connection code.' });

    const { appId, appSecret } = appCredentials();
    if (!appId || !appSecret) {
      return res.status(500).json({ error: 'Set META_APP_ID and META_APP_SECRET on the backend before connecting numbers.' });
    }

    const redirectUri = String(req.body?.redirectUri || '').trim();
    const connectionMode = normalizeConnectionMode(req.body?.connectionMode);
    const accessToken = await exchangeCodeFlexible(appId, appSecret, code, redirectUri);
    const pendingId = pendingPhoneId(employee.employee_id);
    await storeConnection({
      employee_id: employee.employee_id,
      phone_number_id: pendingId,
      waba_id: String(req.body?.wabaId || '').trim() || 'pending',
      display_phone_number: null,
      access_token: accessToken,
      status: 'pending',
      history_sync_status: isCloudApiConnectionMode(connectionMode) ? 'crm_only' : 'pending',
      connection_mode: connectionMode,
      connected_by_user_id: employee.id || null,
      updated_at: new Date().toISOString(),
    });
    const result = await completeStoredConnection(
      employee,
      accessToken,
      String(req.body?.wabaId || '').trim(),
      String(req.body?.phoneNumberId || '').trim(),
      pendingId,
      String(req.body?.businessId || '').trim(),
      connectionMode,
    );
    if (result.pending) {
      return res.status(409).json({
        pending: true,
        error: 'Meta connected the number. The CRM is still waiting for the phone details.',
      });
    }
    return res.json({ ok: true, ...result });
  } catch (err) {
    console.error('WhatsApp coexistence connect failed:', err.causeMessage || graphMessage(err));
    return res.status(err.statusCode || 500).json({
      error: err.statusCode ? err.message : `Could not connect this WhatsApp number. ${graphMessage(err)}`,
    });
  }
}

async function finishNumber(req, res) {
  try {
    const employee = await employeeFromRequest(req);
    if (!employee?.employee_id) {
      return res.status(401).json({ error: 'Sign in with an employee account before connecting a WhatsApp number.' });
    }
    const pendingId = pendingPhoneId(employee.employee_id);
    let { data, error } = await supabase
      .from('whatsapp_coexistence_numbers')
      .select('phone_number_id, waba_id, access_token, status, connection_mode')
      .eq('employee_id', employee.employee_id)
      .eq('phone_number_id', pendingId)
      .maybeSingle();
    if (error && /connection_mode/i.test(error.message || '')) {
      const fallback = await supabase
        .from('whatsapp_coexistence_numbers')
        .select('phone_number_id, waba_id, access_token, status')
        .eq('employee_id', employee.employee_id)
        .eq('phone_number_id', pendingId)
        .maybeSingle();
      data = fallback.data;
      error = fallback.error;
    }
    if (error) {
      return res.status(500).json({ error: 'Could not load the saved WhatsApp connection.' });
    }
    if (!data?.access_token) {
      return res.status(400).json({
        error: 'There is no saved Meta connection to finish. Connect the number again.',
      });
    }
    const connectionMode = normalizeConnectionMode(data?.connection_mode);
    const result = await completeStoredConnection(
      employee,
      data.access_token,
      data.waba_id && data.waba_id !== 'pending' ? data.waba_id : '',
      '',
      pendingId,
      '',
      connectionMode,
    );
    if (result.pending) {
      return res.status(409).json({
        pending: true,
        error: 'The saved Meta connection still has no phone number. Connect the number again.',
      });
    }
    return res.json({ ok: true, ...result });
  } catch (err) {
    console.error('WhatsApp coexistence finish failed:', err.causeMessage || graphMessage(err));
    return res.status(err.statusCode || 500).json({
      error: err.statusCode ? err.message : `Could not finish this WhatsApp connection. ${graphMessage(err)}`,
    });
  }
}

async function accessTokenForPhoneNumber(phoneNumberId) {
  const testIds = [process.env.WHATSAPP_TEST_PHONE_NUMBER_ID, process.env.WHATSAPP_TEST_PHONE_NUMBER_ID_2]
    .filter(Boolean)
    .map(String);
  if (phoneNumberId && testIds.includes(String(phoneNumberId)) && process.env.WHATSAPP_TEST_ACCESS_TOKEN) {
    return process.env.WHATSAPP_TEST_ACCESS_TOKEN;
  }
  if (phoneNumberId) {
    const { data } = await supabase
      .from('whatsapp_coexistence_numbers')
      .select('access_token')
      .eq('phone_number_id', String(phoneNumberId))
      .maybeSingle();
    if (data?.access_token) return data.access_token;
  }
  return process.env.WHATSAPP_ACCESS_TOKEN || '';
}

function setupStatus(database) {
  const { appId, appSecret } = appCredentials();
  return {
    backendEnv: Boolean(appId && appSecret),
    database: Boolean(database),
  };
}

async function listLines(req, res) {
  try {
    const employee = await employeeFromRequest(req);
    if (!employee?.employee_id) {
      return res.status(401).json({ error: 'Sign in with an employee account to see WhatsApp lines.' });
    }
    const { data, error } = await supabase
      .from('whatsapp_coexistence_numbers')
      .select('phone_number_id, display_phone_number, status, employee_id')
      .not('phone_number_id', 'is', null);
    if (error) {
      console.error('WhatsApp coexistence lines failed:', error.message);
      return res.json({ lines: [] });
    }
    const rows = (data || []).filter((row) => {
      const id = String(row.phone_number_id || '').trim();
      return id && !id.startsWith('pending:');
    });
    const employeeIds = [...new Set(rows.map((row) => Number(row.employee_id)).filter((id) => Number.isFinite(id)))];
    const names = new Map();
    if (employeeIds.length) {
      const { data: employees } = await supabase
        .from('tenants_employee')
        .select('id, display_name')
        .in('id', employeeIds);
      for (const employeeRow of employees || []) {
        if (employeeRow.display_name) names.set(Number(employeeRow.id), employeeRow.display_name);
      }
    }
    return res.json({
      lines: rows.map((row) => ({
        phone_number_id: row.phone_number_id,
        display_phone_number: row.display_phone_number,
        status: row.status,
        employee_id: row.employee_id,
        employee_name: names.get(Number(row.employee_id)) || null,
      })),
    });
  } catch (err) {
    console.error('WhatsApp coexistence lines failed:', err?.message || err);
    return res.status(500).json({ error: 'Could not load WhatsApp lines.', lines: [] });
  }
}

async function listConnectedEmployees(req, res) {
  try {
    const { data, error } = await supabase
      .from('whatsapp_coexistence_numbers')
      .select('employee_id, phone_number_id, display_phone_number')
      .not('phone_number_id', 'is', null);
    if (error) {
      console.error('WhatsApp coexistence connected employees failed:', error.message);
      return res.json({ employee_ids: [], numbers_by_employee: {} });
    }
    const numbersByEmployee = {};
    for (const row of data || []) {
      const phoneNumberId = String(row.phone_number_id || '').trim();
      const employeeId = Number(row.employee_id);
      if (!phoneNumberId || phoneNumberId.startsWith('pending:')) continue;
      if (!Number.isFinite(employeeId) || employeeId <= 0) continue;
      if (!numbersByEmployee[employeeId]) numbersByEmployee[employeeId] = [];
      numbersByEmployee[employeeId].push({
        phone_number_id: phoneNumberId,
        display_phone_number: row.display_phone_number || null,
      });
    }
    return res.json({
      employee_ids: Object.keys(numbersByEmployee).map((id) => Number(id)),
      numbers_by_employee: numbersByEmployee,
    });
  } catch (err) {
    console.error('WhatsApp coexistence connected employees failed:', err?.message || err);
    return res.status(500).json({ error: 'Could not load WABA connections.', employee_ids: [], numbers_by_employee: {} });
  }
}

async function listForEmployee(req, res) {
  try {
    const employeeId = Number(req.params.employeeId);
    if (!Number.isFinite(employeeId) || employeeId <= 0) {
      return res.status(400).json({ error: 'A valid employee id is required.', numbers: [] });
    }
    const listed = await supabase
      .from('whatsapp_coexistence_numbers')
      .select('id, employee_id, phone_number_id, waba_id, display_phone_number, status, history_sync_status, connected_at, auto_create_leads')
      .eq('employee_id', employeeId)
      .order('connected_at', { ascending: false });
    let data = listed.data;
    let error = listed.error;
    if (error && /auto_create_leads/i.test(error.message || '')) {
      const fallback = await supabase
        .from('whatsapp_coexistence_numbers')
        .select('id, employee_id, phone_number_id, waba_id, display_phone_number, status, history_sync_status, connected_at')
        .eq('employee_id', employeeId)
        .order('connected_at', { ascending: false });
      data = fallback.data;
      error = fallback.error;
    }
    if (error) {
      console.error('WhatsApp coexistence employee list failed:', error.message);
      const missing = /whatsapp_coexistence_numbers|schema cache|does not exist/i.test(error.message || '');
      return res.json({ numbers: [], error: missing ? '' : 'Could not load WhatsApp numbers.' });
    }
    const numbers = (data || []).filter((row) => {
      const id = String(row.phone_number_id || '').trim();
      return id && !id.startsWith('pending:');
    });
    return res.json({ numbers });
  } catch (err) {
    console.error('WhatsApp coexistence employee list failed:', err?.message || err);
    return res.status(500).json({ error: 'Could not load WhatsApp numbers.', numbers: [] });
  }
}

async function requesterIsSuperuser(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return false;
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) return false;
  const { data: userRow } = await supabase
    .from('users')
    .select('is_superuser')
    .eq('auth_id', data.user.id)
    .maybeSingle();
  return userRow?.is_superuser === true || userRow?.is_superuser === 't' || userRow?.is_superuser === 'true';
}

async function listAll(req, res) {
  try {
    const listed = await supabase
      .from('whatsapp_coexistence_numbers')
      .select('id, employee_id, phone_number_id, waba_id, display_phone_number, status, history_sync_status, connected_at, auto_create_leads')
      .order('connected_at', { ascending: false });
    let data = listed.data;
    let error = listed.error;
    if (error && /auto_create_leads/i.test(error.message || '')) {
      const fallback = await supabase
        .from('whatsapp_coexistence_numbers')
        .select('id, employee_id, phone_number_id, waba_id, display_phone_number, status, history_sync_status, connected_at')
        .order('connected_at', { ascending: false });
      data = fallback.data;
      error = fallback.error;
    }
    if (error) {
      console.error('WhatsApp coexistence all-lines list failed:', error.message);
      const missing = /whatsapp_coexistence_numbers|schema cache|does not exist/i.test(error.message || '');
      return res.json({ numbers: [], error: missing ? '' : 'Could not load WhatsApp numbers.' });
    }
    const numbers = (data || []).filter((row) => {
      const id = String(row.phone_number_id || '').trim();
      return id && !id.startsWith('pending:') && row.status !== 'pending';
    });
    const employeeIds = [...new Set(numbers.map((row) => Number(row.employee_id)).filter((id) => Number.isFinite(id) && id > 0))];
    const names = new Map();
    if (employeeIds.length) {
      const { data: employees } = await supabase
        .from('tenants_employee')
        .select('id, display_name')
        .in('id', employeeIds);
      for (const employeeRow of employees || []) {
        if (employeeRow.display_name) names.set(Number(employeeRow.id), employeeRow.display_name);
      }
    }
    return res.json({
      numbers: numbers
        .map((row) => ({
          ...row,
          employee_name: names.get(Number(row.employee_id)) || null,
        }))
        .sort((left, right) => {
          const nameDiff = String(left.employee_name || '').localeCompare(String(right.employee_name || ''));
          if (nameDiff) return nameDiff;
          return String(left.display_phone_number || '').localeCompare(String(right.display_phone_number || ''));
        }),
    });
  } catch (err) {
    console.error('WhatsApp coexistence all-lines list failed:', err?.message || err);
    return res.status(500).json({ error: 'Could not load WhatsApp numbers.', numbers: [] });
  }
}

async function listMine(req, res) {
  try {
    const employee = await employeeFromRequest(req);
    if (!employee?.employee_id) {
      return res.status(401).json({
        error: 'Sign in with an employee account to see your WhatsApp numbers.',
        setup: setupStatus(false),
      });
    }
    const listed = await supabase
      .from('whatsapp_coexistence_numbers')
      .select('id, employee_id, phone_number_id, waba_id, display_phone_number, status, history_sync_status, connected_at, auto_create_leads, connection_mode')
      .eq('employee_id', employee.employee_id)
      .order('connected_at', { ascending: false });
    let data = listed.data;
    let error = listed.error;
    if (error && /auto_create_leads|connection_mode/i.test(error.message || '')) {
      const fallback = await supabase
        .from('whatsapp_coexistence_numbers')
        .select('id, employee_id, phone_number_id, waba_id, display_phone_number, status, history_sync_status, connected_at')
        .eq('employee_id', employee.employee_id)
        .order('connected_at', { ascending: false });
      data = fallback.data;
      error = fallback.error;
    }
    if (error) {
      console.error('WhatsApp coexistence list failed:', error.message);
      const missing = /whatsapp_coexistence_numbers|schema cache|does not exist/i.test(error.message || '');
      return res.json({
        numbers: [],
        setup: setupStatus(false),
        error: missing ? '' : 'Could not load your WhatsApp numbers.',
      });
    }
    return res.json({ numbers: data || [], setup: setupStatus(true) });
  } catch (err) {
    console.error('WhatsApp coexistence list failed:', err?.message || err);
    return res.status(500).json({ error: 'Could not load your WhatsApp numbers.', setup: setupStatus(false) });
  }
}

async function setAutoCreateLeads(req, res) {
  try {
    const employee = await employeeFromRequest(req);
    if (!employee?.employee_id) {
      return res.status(401).json({ error: 'Sign in with an employee account to change this setting.' });
    }
    const phoneNumberId = String(req.body?.phone_number_id || '').trim();
    const enabled = Boolean(req.body?.enabled);
    if (!phoneNumberId) {
      return res.status(400).json({ error: 'A WhatsApp number is required.' });
    }
    const isSuperuser = await requesterIsSuperuser(req);
    let updateQuery = supabase
      .from('whatsapp_coexistence_numbers')
      .update({ auto_create_leads: enabled, updated_at: new Date().toISOString() })
      .eq('phone_number_id', phoneNumberId);
    if (!isSuperuser) updateQuery = updateQuery.eq('employee_id', employee.employee_id);
    const { data, error } = await updateQuery
      .select('phone_number_id, auto_create_leads')
      .maybeSingle();
    if (error) {
      const missing = /auto_create_leads|schema cache|does not exist/i.test(error.message || '');
      return res.status(missing ? 503 : 500).json({
        error: missing
          ? 'Run sql/2026-12-28_whatsapp_coexistence_auto_create_leads.sql, then try again.'
          : 'Could not save the auto-create lead setting.',
      });
    }
    if (!data) {
      return res.status(404).json({
        error: isSuperuser
          ? 'That WhatsApp number is not connected.'
          : 'That WhatsApp number is not connected to your account.',
      });
    }

    if (enabled) {
      const { scanNumberForAutoLeads } = require('./whatsappCoexistenceAutoLeadService');
      setImmediate(() => {
        scanNumberForAutoLeads(phoneNumberId).catch((scanError) => {
          console.warn('WABA auto lead scan failed:', scanError.message || scanError);
        });
      });
    }
    return res.json({ ok: true, phone_number_id: data.phone_number_id, auto_create_leads: data.auto_create_leads });
  } catch (err) {
    console.error('WhatsApp coexistence auto-create setting failed:', err?.message || err);
    return res.status(500).json({ error: 'Could not save the auto-create lead setting.' });
  }
}

module.exports = {
  handleCoexistenceChange,
  connectNumber,
  finishNumber,
  listMine,
  listAll,
  listForEmployee,
  listConnectedEmployees,
  listLines,
  accessTokenForPhoneNumber,
  setAutoCreateLeads,
};
