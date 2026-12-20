const axios = require('axios');
const { createClient } = require('@supabase/supabase-js');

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

async function wabaFromToken(token, appId, appSecret) {
  const { data } = await axios.get(`${GRAPH}/debug_token`, {
    params: { input_token: token, access_token: `${appId}|${appSecret}` },
    timeout: 20000,
  });
  const scopes = data?.data?.granular_scopes || [];
  const match = scopes.find((scope) =>
    scope.scope === 'whatsapp_business_management' || scope.scope === 'whatsapp_business_messaging'
  );
  const target = match?.target_ids?.[0];
  return target ? String(target) : '';
}

async function phoneForWaba(wabaId, token, preferredId) {
  const { data } = await axios.get(`${GRAPH}/${wabaId}/phone_numbers`, {
    headers: { Authorization: `Bearer ${token}` },
    timeout: 20000,
  });
  const rows = Array.isArray(data?.data) ? data.data : [];
  const chosen = rows.find((row) => String(row.id) === String(preferredId)) || rows[0];
  if (!chosen) return { id: preferredId || '', display: '' };
  return {
    id: String(chosen.id || preferredId || ''),
    display: chosen.display_phone_number || '',
  };
}

async function subscribeWaba(wabaId, token) {
  try {
    await axios.post(
      `${GRAPH}/${wabaId}/subscribed_apps`,
      {},
      { headers: { Authorization: `Bearer ${token}` }, timeout: 20000 },
    );
    return { ok: true, warning: null };
  } catch (err) {
    return {
      ok: false,
      warning: `The number is saved. Meta did not subscribe this account to the CRM webhook: ${graphMessage(err)}`,
    };
  }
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
    const saved = await processIncomingMessage(echo, value.contacts || [], {
      businessPhoneNumberId: phoneNumberId,
      wabaId,
      customerPhone: echo.to,
      direction: 'out',
      ingestSource: 'echo',
      skipNotify: true,
    });
    if (saved === false) failed = true;
  }
  return !failed;
}

async function ingestHistory(value, wabaId, processIncomingMessage) {
  const phoneNumberId = value.metadata?.phone_number_id || null;
  const displayPhone = digits(value.metadata?.display_phone_number);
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
        const saved = await processIncomingMessage(message, value.contacts || [], {
          businessPhoneNumberId: phoneNumberId,
          wabaId,
          customerPhone: customer,
          direction: outbound ? 'out' : 'in',
          ingestSource: 'history',
          skipNotify: true,
        });
        if (saved === false) failed = true;
      }
    }
  }

  if (!failed && blocks.length === 0) {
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
    if (field === 'smb_message_echoes') {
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
    const accessToken = await exchangeCode(appId, appSecret, code, redirectUri);
    let phoneNumberId = String(req.body?.phoneNumberId || '').trim();
    let wabaId = String(req.body?.wabaId || '').trim();
    let displayPhone = String(req.body?.displayPhone || '').trim();

    if (!wabaId) wabaId = await wabaFromToken(accessToken, appId, appSecret);
    if (wabaId) {
      const phone = await phoneForWaba(wabaId, accessToken, phoneNumberId);
      phoneNumberId = phone.id || phoneNumberId;
      displayPhone = displayPhone || phone.display || '';
    }
    if (!phoneNumberId || !wabaId) {
      return res.status(400).json({
        error: 'Meta did not return the phone number id and WhatsApp account id. Finish the connection window and try again.',
      });
    }

    const subscribed = await subscribeWaba(wabaId, accessToken);
    const now = new Date().toISOString();
    const { error } = await supabase.from('whatsapp_coexistence_numbers').upsert({
      employee_id: employee.employee_id,
      phone_number_id: phoneNumberId,
      waba_id: wabaId,
      display_phone_number: displayPhone || null,
      access_token: accessToken,
      status: 'connected',
      history_sync_status: 'pending',
      connected_by_user_id: employee.id || null,
      updated_at: now,
    }, { onConflict: 'phone_number_id' });

    if (error) {
      console.error('WhatsApp coexistence store failed:', error.message);
      const missing = /whatsapp_coexistence_numbers|schema cache/i.test(error.message || '');
      return res.status(500).json({
        error: missing
          ? 'Run sql/2026-12-16_whatsapp_coexistence.sql in Supabase, then connect the number again.'
          : 'The number connected at Meta, and the CRM could not store it.',
      });
    }

    return res.json({
      ok: true,
      phoneNumberId,
      wabaId,
      displayPhone: displayPhone || null,
      subscribed: subscribed.ok,
      warning: subscribed.warning,
    });
  } catch (err) {
    console.error('WhatsApp coexistence connect failed:', graphMessage(err));
    return res.status(500).json({ error: `Could not connect this WhatsApp number. ${graphMessage(err)}` });
  }
}

function accessTokenForPhoneNumber(phoneNumberId) {
  const testIds = [process.env.WHATSAPP_TEST_PHONE_NUMBER_ID, process.env.WHATSAPP_TEST_PHONE_NUMBER_ID_2]
    .filter(Boolean)
    .map(String);
  if (phoneNumberId && testIds.includes(String(phoneNumberId)) && process.env.WHATSAPP_TEST_ACCESS_TOKEN) {
    return process.env.WHATSAPP_TEST_ACCESS_TOKEN;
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

async function listMine(req, res) {
  try {
    const employee = await employeeFromRequest(req);
    if (!employee?.employee_id) {
      return res.status(401).json({
        error: 'Sign in with an employee account to see your WhatsApp numbers.',
        setup: setupStatus(false),
      });
    }
    const { data, error } = await supabase
      .from('whatsapp_coexistence_numbers')
      .select('id, employee_id, phone_number_id, waba_id, display_phone_number, status, history_sync_status, connected_at')
      .eq('employee_id', employee.employee_id)
      .order('connected_at', { ascending: false });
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

module.exports = {
  handleCoexistenceChange,
  connectNumber,
  listMine,
  accessTokenForPhoneNumber,
};
