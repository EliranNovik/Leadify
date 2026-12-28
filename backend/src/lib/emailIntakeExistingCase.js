function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function extractCaseRefsFromSubject(subject) {
  const text = String(subject || '');
  const refs = [];
  const seen = new Set();
  const add = (value) => {
    const ref = String(value || '').trim();
    if (!ref || seen.has(ref.toLowerCase())) return;
    seen.add(ref.toLowerCase());
    refs.push(ref);
  };

  for (const match of text.matchAll(/\bL\d{3,8}(?:\/\d{1,3})?\b/gi)) {
    add(match[0].toUpperCase());
    add(match[0].replace(/^L/i, ''));
  }
  for (const match of text.matchAll(/\b(\d{3,7})\/(\d{1,3})\b/g)) {
    add(`${match[1]}/${match[2]}`);
    add(match[1]);
  }
  return refs;
}

function emailsFromAdditional(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.flatMap(emailsFromAdditional);
  if (typeof value === 'object') return Object.values(value).flatMap(emailsFromAdditional);
  return String(value)
    .split(/[,;\s]+/)
    .map((item) => normalizeEmail(item.replace(/^additional email:\s*/i, '')))
    .filter((item) => item.includes('@'));
}

function contactHasEmail(contact, email) {
  const wanted = normalizeEmail(email);
  if (!wanted) return false;
  if (normalizeEmail(contact?.email) === wanted) return true;
  return emailsFromAdditional(contact?.additional_emails).includes(wanted);
}

function inboundLooksLinked(inbound) {
  return Boolean(inbound?.client_id || inbound?.legacy_id || inbound?.contact_id);
}

function intakeOwnsExistingLead(session, leadId) {
  const created = session?.intake_created_lead_id;
  return Boolean(created && leadId && String(created) === String(leadId));
}

function shouldSkipExistingCase({
  existingCase,
  session,
  testEmail = false,
} = {}) {
  if (testEmail) return false;
  if (!existingCase?.found) return false;
  if (intakeOwnsExistingLead(session, existingCase.leadId)) return false;
  return true;
}

function inboundContextText({ subject, body, message, text } = {}) {
  return [subject, body, message, text].filter(Boolean).join('\n');
}

function looksLikeExistingCaseFollowUp({ subject, body, message, text } = {}) {
  const context = inboundContextText({ subject, body, message, text });
  if (!context.trim()) return false;

  const refersToLead = extractCaseRefsFromSubject(context).length > 0
    || /(my (lead|file|case)|lead number|file number|case number|existing (lead|file|case)|מספר התיק|התיק שלי|הליד|תיק מספר|בתיק)/i.test(context);
  const asksForUpdate = /(still waiting|waiting for (an |the )?update|any update|status update|following up|follow[- ]?up|update on (my|the|our)|what is the status|ממתינים לעדכון|עדיין ממתינ|מבקש(?:ת)? עדכון|מחכים לעדכון|מה עם העדכון|סטטוס התיק)/i.test(context);
  const officeAlreadyHandling = /(called the office|nobody (?:called|got back)|did not (?:call|get back)|no one (?:called|got back)|התקשרתי למשרד|אף אחד לא חזר|לא חזרו אלי|שיחזרו אלי|לא קיבלתי תשובה)/i.test(context);
  const replyThread = /^(re|fw|fwd)\s*:/i.test(String(subject || '').trim());

  if (refersToLead) return true;
  if (asksForUpdate || officeAlreadyHandling) return true;
  if (replyThread && /(update|status|waiting|callback|call me back|עדכון|סטטוס|ממתינ|תחזרו|התקשרו)/i.test(context)) {
    return true;
  }
  return false;
}

function shouldSkipExistingCaseFollowUp({
  inbound,
  session,
} = {}) {
  if (session?.intake_created_lead_id && String(session.lifecycle || '') !== 'ineligible') {
    return false;
  }
  return looksLikeExistingCaseFollowUp({
    subject: inbound?.subject,
    body: inbound?.message || inbound?.text || inbound?.body,
  });
}

module.exports = {
  extractCaseRefsFromSubject,
  emailsFromAdditional,
  contactHasEmail,
  inboundLooksLinked,
  intakeOwnsExistingLead,
  shouldSkipExistingCase,
  looksLikeExistingCaseFollowUp,
  shouldSkipExistingCaseFollowUp,
};
