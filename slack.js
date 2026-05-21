const axios = require('axios');
require('dotenv').config();

const WEBHOOK = process.env.SLACK_WEBHOOK_URL;

// Slack webhook posting can be rate-limited (~1 msg/sec). We sleep a beat
// between posts to stay polite when a run produces many qualified leads.
function delay(ms) {
  return new Promise(r => setTimeout(r, ms));
}

/**
 * Post one Slack message per qualified lead. Uses Block Kit so the message
 * renders with a heading, fields grid, and the outreach hook in a quote block.
 *
 * @param {object} lead - {
 *   name, role, company, event, sessionTitle, sessionTopic, speakerRole,
 *   profileUrl, sourceUrl, outreachHook
 * }
 */
async function postLeadToSlack(lead) {
  if (!WEBHOOK) {
    console.log('  ⚠️  SLACK_WEBHOOK_URL not set — skipping Slack post');
    return false;
  }

  const sessionLine = lead.sessionTitle
    ? `*Session:* ${lead.sessionTitle}`
    : lead.sessionTopic
      ? `*Topic:* ${lead.sessionTopic}`
      : `*Role at event:* ${lead.speakerRole || 'Speaker'}`;

  const blocks = [
    {
      type: 'header',
      text: { type: 'plain_text', text: `🎤 ${lead.name} — ${lead.event}` },
    },
    {
      type: 'section',
      fields: [
        { type: 'mrkdwn', text: `*Role:*\n${lead.role}` },
        { type: 'mrkdwn', text: `*Company:*\n${lead.company}` },
        { type: 'mrkdwn', text: sessionLine, },
        { type: 'mrkdwn', text: `*Format:*\n${lead.speakerRole || 'Speaker'}` },
      ],
    },
  ];

  if (lead.outreachHook) {
    blocks.push({
      type: 'section',
      text: { type: 'mrkdwn', text: `*Suggested opener:*\n>${lead.outreachHook.replace(/\n/g, '\n>')}` },
    });
  }

  // Link buttons row
  const elements = [];
  if (lead.profileUrl) {
    elements.push({
      type: 'button',
      text: { type: 'plain_text', text: '🔗 LinkedIn profile' },
      url: lead.profileUrl,
    });
  }
  if (lead.sourceUrl && lead.sourceUrl !== lead.profileUrl) {
    elements.push({
      type: 'button',
      text: { type: 'plain_text', text: '📄 Source' },
      url: lead.sourceUrl,
    });
  }
  if (elements.length) {
    blocks.push({ type: 'actions', elements });
  }

  // Plain-text fallback for notifications + clients that don't render blocks
  const text = `🎤 ${lead.name} (${lead.role} @ ${lead.company}) — ${lead.event}`;

  try {
    await axios.post(WEBHOOK, { text, blocks });
    return true;
  } catch (err) {
    console.error(`  ⚠️  Slack post failed: ${err.message}`);
    return false;
  }
}

async function postLeadsToSlack(leads) {
  let posted = 0;
  for (const lead of leads) {
    const ok = await postLeadToSlack(lead);
    if (ok) posted++;
    await delay(1200);
  }
  return posted;
}

module.exports = { postLeadToSlack, postLeadsToSlack };
