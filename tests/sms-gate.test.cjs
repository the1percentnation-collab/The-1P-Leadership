// The outbound SMS gate, against the shipped source.
//
// What this is: smsSendBlockReason is extracted from functions/index.js and
// fed the exact contact shape each public form produces, then the source is
// checked to confirm both send paths go through it and the forms send what
// the server expects. What this is not: an end-to-end invocation of the
// callables — the repo has no Cloud Functions test runner (no
// firebase-functions-test, no firebase-admin under tests/), so the callable
// bodies are covered by source assertions rather than executed.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'functions', 'index.js'), 'utf8');
const rd = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function grab(name) {
  const i = src.indexOf(`function ${name}(`);
  if (i < 0) throw new Error('not found: ' + name);
  const bodyStart = src.indexOf(') {', i) + 2;
  let d = 0, started = false;
  for (let j = bodyStart; j < src.length; j++) {
    if (src[j] === '{') { d++; started = true; }
    else if (src[j] === '}') { d--; if (started && d === 0) return src.slice(i, j + 1); }
  }
  throw new Error('unbalanced: ' + name);
}
const smsSendBlockReason = new Function(grab('smsSendBlockReason') + '\nreturn smsSendBlockReason;')();

let fails = 0;
const t = (name, cond, detail) => {
  console.log((cond ? 'OK   ' : 'FAIL ') + name + (cond || !detail ? '' : '\n       got: ' + detail));
  if (!cond) fails++;
};
const slice = (s, from, to) => s.slice(s.indexOf(from), s.indexOf(to, s.indexOf(from)));

// ── 1. A contact created through /contact-us is refused ──
// submitLeadForm with formType 'contact' and consent:false writes no consent
// field at all; upsertCrmContact never touches consent. This is that shape.
const viaContactUs = {
  name: 'Callback Lead', email: 'lead@example.com', phone: '+14055550100',
  source: 'Contact Form', stage: 'new', tags: ['Contact Form'], createdBy: 'system'
};
const r1 = smsSendBlockReason(viaContactUs);
t('contact-us contact (no consent field) is refused', r1 !== null, String(r1));
t('…with the no-consent-on-record reason', /No SMS consent is on record/.test(r1 || ''), String(r1));
const contactLead = rd('public/js/contact-lead.js');
t('contact-us handler no longer asserts consent: true', /consent: false/.test(contactLead) && !/consent: true/.test(contactLead));
t('contact-us handler sends no per-channel consent', !/consents/.test(contactLead));

// ── 2. A contact created through /financial-services with box 1 ticked is allowed ──
// registerServiceInterest → recordFormConsent with consents.sms === true
// writes smsConsent: true and the displayed wording. This is that shape.
const smsLabelText = 'By checking this box, you agree to receive text messages from The One Percent Nation related to your inquiry, bookings, or program updates. Message frequency may vary. Message and data rates may apply. Reply HELP for assistance or STOP to opt out. Consent is not a condition of purchase.';
const viaFinancial = {
  name: 'Bookkeeping Lead', email: 'books@example.com', phone: '+14055550101',
  source: 'Financial Services', stage: 'new', tags: ['Bookkeeping', 'Opt-In: Calls/SMS/Email'],
  smsConsent: true, smsConsentAt: new Date(), smsConsentText: smsLabelText
};
const r2 = smsSendBlockReason(viaFinancial);
t('financial-services contact with SMS box ticked is allowed', r2 === null, String(r2));
const fsJs = rd('public/js/financial-services.js');
t('financial-services bookkeeping form sends consents + consentText',
  /consents: \{ sms: \$\('bk-sms'\)\.checked, marketing: \$\('bk-mkt'\)\.checked \}/.test(fsJs) && /consentText: \{ sms: consentTextFor\('bk-sms'\)/.test(fsJs));
t('financial-services waitlist form (no SMS box) does NOT send consents',
  !/consents:/.test(fsJs.slice(fsJs.indexOf("formId: 'wl-form'"))));
t('financial-services insurance form (no SMS box) does NOT send consents',
  fsJs.includes("formId: 'ins-form'")
    && !/consents:/.test(fsJs.slice(fsJs.indexOf("formId: 'ins-form'"), fsJs.indexOf("formId: 'wl-form'"))));
const rsi = slice(src, 'exports.registerServiceInterest = onCall(', "type: 'service_interest'");
t('registerServiceInterest records consent through the shared helper', /recordFormConsent\(db, ref/.test(rsi) && /parseFormConsent\(data\)/.test(rsi));
const corpJs = rd('public/js/corporate.js');
t('corporate form sends consents + consentText',
  /consents: \{ sms: \$\('a-sms'\)\.checked, marketing: \$\('a-mkt'\)\.checked \}/.test(corpJs) && /consentTextFor\('a-sms'\)/.test(corpJs));

// ── 3. The gate's other edges ──
t('explicit decline is refused', /declined SMS consent/.test(smsSendBlockReason({ ...viaFinancial, smsConsent: false }) || ''));
t('opted-out is refused even with consent on record', /opted out/.test(smsSendBlockReason({ ...viaFinancial, smsOptedOut: true }) || ''));
t('a missing contact is refused', smsSendBlockReason(null) !== null);
t('consent recorded manually (recordSmsConsent shape) is allowed',
  smsSendBlockReason({ phone: '+1', smsConsent: true, smsConsentText: 'Consent recorded by Anthony: asked on call' }) === null);

// ── 3b. Texting first is permission to answer, and nothing more ──
const texter = { phone: '+1', source: 'SMS', smsConversationalAt: new Date(), smsConversationalText: 'Texted us first from +14055550102' };
t('someone who texted first can be answered one to one', smsSendBlockReason(texter, 'reply') === null);
t('…but gets no automated text about an inquiry', /texted first/.test(smsSendBlockReason(texter, 'follow-up') || ''), String(smsSendBlockReason(texter, 'follow-up')));
t('…and no marketing text', /texted first/.test(smsSendBlockReason(texter, 'marketing') || ''));
t('…and an unnamed purpose is held to the form-consent rule', smsSendBlockReason(texter) !== null);
// Records written before this rule kept it in the consent fields.
const legacyTexter = { phone: '+1', source: 'SMS', smsConsent: true, smsConsentText: 'Texted us first from +14055550102' };
t('an older texted-first record can still be answered', smsSendBlockReason(legacyTexter, 'reply') === null);
t('…and is not read as a ticked box', smsSendBlockReason(legacyTexter, 'follow-up') !== null && smsSendBlockReason(legacyTexter, 'marketing') !== null && smsSendBlockReason(legacyTexter) !== null);
t('a texter who replied STOP cannot be answered', /opted out/.test(smsSendBlockReason({ ...texter, smsOptedOut: true }, 'reply') || ''));
t('a phone number alone is never consent, even for a reply',
  smsSendBlockReason({ phone: '+14055550100' }, 'reply') !== null && smsSendBlockReason({ phone: '+14055550100' }, 'marketing') !== null);
t('a declined box is not opened by the reply purpose', /declined SMS consent/.test(smsSendBlockReason({ phone: '+1', smsConsent: false }, 'reply') || ''));

// ── 3c. A marketing text needs the second box as well as the first ──
const mktLabelText = 'By checking this box, you agree to receive marketing and promotional text messages from The One Percent Nation, including special offers, discounts, and new program updates.';
const bothBoxes = { ...viaFinancial, marketingConsent: true, marketingConsentAt: new Date(), marketingConsentText: mktLabelText };
t('first box only: a follow-up text is allowed', smsSendBlockReason(viaFinancial, 'follow-up') === null);
t('first box only: a marketing text is refused', /second consent box/.test(smsSendBlockReason(viaFinancial, 'marketing') || ''), String(smsSendBlockReason(viaFinancial, 'marketing')));
t('both boxes: a marketing text is allowed', smsSendBlockReason(bothBoxes, 'marketing') === null);
t('the earlier wording of the second box counts too',
  smsSendBlockReason({ ...bothBoxes, marketingConsentText: 'By checking this box, you agree to receive marketing and promotional messages from The One Percent Nation.' }, 'marketing') === null);
t('second box only, first box not ticked: refused',
  smsSendBlockReason({ phone: '+1', smsConsent: false, marketingConsent: true, marketingConsentText: mktLabelText }, 'marketing') !== null);
t('email marketing opt-in from a form with no SMS box is not the second box',
  /second consent box/.test(smsSendBlockReason({ ...viaFinancial, marketingConsent: true, marketingConsentText: 'Opted in via product interest form' }, 'marketing') || ''));
t('the Academy signup box is not the second box',
  /second consent box/.test(smsSendBlockReason({ ...viaFinancial, marketingConsent: true, marketingConsentText: 'I agree to receive calls, text messages (SMS), and emails from The One Percent Nation' }, 'marketing') || ''));
t('the second box survives a later form rewriting the email wording',
  smsSendBlockReason({ ...viaFinancial, marketingConsent: true, marketingConsentText: 'Opted in via early-access form', smsMarketingConsent: true }, 'marketing') === null);
t('both boxes and a STOP: refused', /opted out/.test(smsSendBlockReason({ ...bothBoxes, smsOptedOut: true }, 'marketing') || ''));
t('a texter with the second box on an old form still gets no marketing text',
  smsSendBlockReason({ ...texter, marketingConsent: true, marketingConsentText: mktLabelText }, 'marketing') !== null);

// ── 4. Both send paths use the one gate ──
const sendSms = slice(src, 'exports.sendSms = onCall(', 'exports.telnyxInboundWebhook');
t('sendSms calls smsSendBlockReason as a reply', /smsSendBlockReason\(cSnap\.data\(\), 'reply'\)/.test(sendSms));
t('sendSms has no inline consent check of its own', !/smsConsent ===|smsConsent !==|smsOptedOut ===/.test(sendSms));
const seq = slice(src, "if (step.channel === 'sms')", "if (step.channel === 'email')");
t('sequence sender calls smsSendBlockReason, marketing by default',
  /smsSendBlockReason\(contact, seq\.smsPurpose === 'inquiry' \? 'follow-up' : 'marketing'\)/.test(seq));
t('only the reply path may use the reply purpose', (src.match(/smsSendBlockReason\(.*, 'reply'\)/g) || []).length === 1);
t('every send through Telnyx goes through the one helper that adds the brand',
  (src.match(/telnyx\('POST', '\/messages'/g) || []).length === 1 && /withSmsBrand\(body\)/.test(grab('sendTelnyxSms')));
t('sequence sender has no inline consent check of its own', !/smsConsent ===|smsConsent !==|smsOptedOut ===/.test(seq));
t('the gate itself requires smsConsent === true', /smsConsent !== true/.test(grab('smsSendBlockReason')));

// ── 5. An inbound text is conversational consent only ──
const inbound = slice(src, 'exports.telnyxInboundWebhook = onRequest(', 'exports.telnyxStatusWebhook');
t('inbound webhook records a texter in the conversational fields', /Texted us first from/.test(inbound) && /smsConversationalAt: FV\.serverTimestamp\(\)/.test(inbound));
t('inbound webhook never writes the form consent fields',
  !/smsConsent:|smsConsentAt|smsConsentText|marketingConsent|smsMarketingConsent/.test(inbound.replace(/meta: \{[^\n]*\}/g, '')));
t('inbound webhook records nothing conversational on a STOP keyword', /!STOP_WORDS\.includes\(kw\) && contactDoc\.data\(\)\.smsOptedOut !== true/.test(inbound));
t('a first-time texter is created with automations held', /_automationSuppressed: true/.test(inbound) && /createdHere \? \{ _automationSuppressed: FV\.delete\(\) \}/.test(inbound));
t('inbound webhook starts no sequence', !/autoEnroll\(/.test(inbound));

// ── 6. HELP is answered with the filed message, or not at all ──
const help = slice(src, 'function smsHelpReply(', 'exports.telnyxInboundWebhook = onRequest(');
t('the HELP message comes from configuration, not from code', /process\.env\.SMS_HELP_REPLY/.test(help) && !/the1pnation\.com|@/.test(help.replace(/\/\*\*[\s\S]*?\*\//g, '')));
t('unset means silent', /if \(!reply\) return 'not configured'/.test(help));
t('the HELP reply is sent word for word', /sendTelnyxSms\(\{ to, body: reply, exact: true \}\)/.test(help));
t('the HELP reply is capped per number', /action: 'smsHelpReply'/.test(help) && /max: 3/.test(help));
t('HELP grants no consent', !/smsConsent|marketingConsent/.test(help));
const wf = rd('.github/workflows/firebase-deploy-backend.yml');
t('the deploy passes the HELP message through', /SMS_HELP_REPLY: \$\{\{ secrets\.SMS_HELP_REPLY \}\}/.test(wf) && /TELNYX_MESSAGING_PROFILE_ID SMS_HELP_REPLY/.test(wf));

// ── 7. The second box has fields of its own, written once ──
const rfc = grab('recordFormConsent');
t('the second box is stored in its own fields', /consentPatch\.smsMarketingConsent = true/.test(rfc) && /smsMarketingConsentText = consentTextFor\('marketing'\)/.test(rfc));
t('…only where the two boxes were shown', rfc.indexOf('smsMarketingConsent = true') < rfc.indexOf('} else if (consent) {'));
t('…and never rewritten once recorded', /const already = prior\.exists && prior\.data\(\)\.smsMarketingConsent === true/.test(rfc) && /!otherNumber && !already/.test(rfc));
t('the existing consent fields are written as before',
  /consentPatch\.smsConsentText = consentTextFor\('sms'\) \|\| fallbackText/.test(rfc) && /consentPatch\.marketingConsentText = consentTextFor\('marketing'\) \|\| fallbackText/.test(rfc));

// ── 7a. Consent on record is never replaced or blanked ──
t('a first box already on record keeps its wording and time',
  /const boxOnRecord = priorSms === true/.test(rfc) && /if \(!boxOnRecord\) \{\s*consentPatch\.smsConsent = true;/.test(rfc));
t('…but an older "Texted us first" entry gives way to a real tick', /!\/\^Texted us first\/\.test\(String\(prior\.data\(\)\.smsConsentText/.test(rfc));
t('a marketing opt-in already on record keeps its wording and time',
  (rfc.match(/if \(!\(prior\.exists && prior\.data\(\)\.marketingConsent === true\)\) \{/g) || []).length === 2);
t('a ticked box is always logged, even when nothing stored changes',
  /const ticked = hasChannels \? \(smsConsent \|\| marketingConsent\) : consent;/.test(rfc)
    && /if \(!Object\.keys\(consentPatch\)\.length && !ticked\) return \{ smsOutcome \};/.test(rfc));
t('nothing ticked and nothing to record writes nothing', /if \(Object\.keys\(consentPatch\)\.length\) await ref\.set\(consentPatch, \{ merge: true \}\);/.test(rfc));
const once = grab('recordMarketingOptInOnce');
t('the plain opt-in helper writes once and never blanks',
  /if \(snap\.exists && snap\.data\(\)\.marketingConsent === true\) return false;/.test(once) && !/null\s*\}|: null,/.test(once.replace('text || null', '')));
t('product interest, early access and member onboarding all go through it',
  (src.match(/await recordMarketingOptInOnce\(ref, /g) || []).length === 3);
t('no form path writes the marketing wording or time directly any more',
  (src.match(/marketingConsentText\s*[:=]/g) || []).length === 4 && !/marketingConsentAt: marketingConsent \? /.test(src));
t('member onboarding with the box unticked writes no consent field at all',
  /if \(marketingConsent\) await recordMarketingOptInOnce\(ref, consentText \|\| null\);/.test(src)
    && !/marketingConsentText: marketingConsent \? \(consentText \|\| null\) : null/.test(src));

// ── 7b. No browser can write what the gate reads ──
const rulesSrc = rd('firestore.rules');
const contactRule = rulesSrc.slice(rulesSrc.indexOf('match /contacts/{contactId}'), rulesSrc.indexOf('match /notes/'));
for (const f of ['marketingConsent', 'marketingConsentAt', 'marketingConsentText', 'smsMarketingConsent', 'smsMarketingConsentAt',
  'smsMarketingConsentText', 'smsConversationalAt', 'smsConversationalFirstAt', 'smsConversationalText', 'smsOptedOut', 'smsOptedOutAt', 'smsOptedInAt']) {
  t(`rules keep ${f} server-written, on create and on update`, (contactRule.match(new RegExp(`'${f}'`, 'g')) || []).length === 2);
}

// ── 8. The CRM screens follow the same rule, and the editor asks ──
const crmJs = rd('public/js/crm.js');
t('the contact card allows a reply to someone who texted first', /export function smsReplyAllowed\(c\)/.test(crmJs) && /c\.smsConsent === true \|\| !!c\.smsConversationalAt/.test(crmJs));
t('…and never after STOP', /if \(!c \|\| c\.smsOptedOut === true\) return false;/.test(crmJs));
t('the card says replies only', /Texted you first\. You can reply; sequence and marketing texts are not sent\./.test(crmJs));
t('a new sequence texts as marketing unless told otherwise', /smsPurpose: data\.smsPurpose === 'inquiry' \? 'inquiry' : 'marketing'/.test(crmJs));
const seqPage = rd('public/js/sequences-page.js');
t('the sequence editor asks what its texts are for', /id="seq-sms-purpose"/.test(seqPage) && /ticked both text consent boxes/.test(seqPage));

console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);
