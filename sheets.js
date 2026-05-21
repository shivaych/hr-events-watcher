const { google } = require('googleapis');
const path = require('path');
require('dotenv').config();

const SPREADSHEET_ID = process.env.SPREADSHEET_ID;
const SHEET_NAME = 'Event Speakers';
const HEADERS = [
  'ICP Status', 'Name', 'Role (Parsed)', 'Company (Parsed)', 'Raw Headline',
  'Industry', 'Event', 'Session Title', 'Session Topic', 'Speaker Role',
  'Outreach Hook', 'Profile URL', 'Source Snippet', 'Search Query',
  'ICP Notes', 'Scraped At', 'Source URL',
];

function getAuth() {
  const scopes = ['https://www.googleapis.com/auth/spreadsheets'];

  if (process.env.GOOGLE_CREDENTIALS_BASE64) {
    const decoded = Buffer.from(process.env.GOOGLE_CREDENTIALS_BASE64, 'base64').toString('utf8');
    return new google.auth.GoogleAuth({ credentials: JSON.parse(decoded), scopes });
  }

  return new google.auth.GoogleAuth({
    keyFile: path.join(__dirname, 'credentials.json'),
    scopes,
  });
}

async function ensureSheet(sheets) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SPREADSHEET_ID });
  const exists = meta.data.sheets.some(s => s.properties.title === SHEET_NAME);
  if (!exists) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: SPREADSHEET_ID,
      resource: { requests: [{ addSheet: { properties: { title: SHEET_NAME } } }] },
    });
    console.log(`📄 Created tab "${SHEET_NAME}"`);
  }
}

// A:Q = 17 cols matching HEADERS
const RANGE = `${SHEET_NAME}!A1:Q1`;
const APPEND_RANGE = `${SHEET_NAME}!A:Q`;

async function ensureHeaders() {
  const sheets = google.sheets({ version: 'v4', auth: getAuth() });
  await ensureSheet(sheets);

  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: RANGE,
  });

  const current = res.data.values?.[0] || [];
  const matches = current.length === HEADERS.length &&
    HEADERS.every((h, i) => current[i] === h);

  if (!matches) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: RANGE,
      valueInputOption: 'RAW',
      resource: { values: [HEADERS] },
    });
    console.log(current.length === 0
      ? '📋 Headers written to sheet'
      : '📋 Headers updated (schema changed — old rows may be misaligned with new headers)');
  }
}

async function appendToSheet(rows) {
  if (!rows.length) return;
  const sheets = google.sheets({ version: 'v4', auth: getAuth() });
  await sheets.spreadsheets.values.append({
    spreadsheetId: SPREADSHEET_ID,
    range: APPEND_RANGE,
    valueInputOption: 'USER_ENTERED',
    resource: { values: rows },
  });
}

module.exports = { ensureHeaders, appendToSheet, HEADERS };
