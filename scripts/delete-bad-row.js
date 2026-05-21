// Helper: delete rows in the Event Speakers tab whose Source URL (col Q)
// matches the URL passed as argv[2]. Used to clean up false positives we've
// since hardened the scraper against.
//
//   node scripts/delete-bad-row.js https://www.peoplematters.in/news/appointments/...
//
// Spot-check the printed "Will delete rows" list before letting it commit —
// it deletes everything that matches, no further confirmation.

const { google } = require('googleapis');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const SPREADSHEET_ID = process.env.SPREADSHEET_ID;
const SHEET_NAME = 'Event Speakers';
const BAD_SOURCE_URL = process.argv[2];

if (!BAD_SOURCE_URL) {
  console.error('Usage: node scripts/delete-bad-row.js <source-url>');
  process.exit(1);
}

function getAuth() {
  return new google.auth.GoogleAuth({
    keyFile: path.join(__dirname, '..', 'credentials.json'),
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });
}

(async () => {
  const sheets = google.sheets({ version: 'v4', auth: getAuth() });

  // 1. Get sheetId for the tab
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SPREADSHEET_ID });
  const sheet = meta.data.sheets.find(s => s.properties.title === SHEET_NAME);
  if (!sheet) { console.error('Tab not found:', SHEET_NAME); process.exit(1); }
  const sheetId = sheet.properties.sheetId;

  // 2. Read all rows
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: `${SHEET_NAME}!A:Q`,
  });
  const rows = res.data.values || [];
  if (rows.length === 0) { console.log('Sheet empty'); return; }

  // 3. Find rows whose Source URL (col Q, index 16) matches.
  const targets = [];
  for (let i = 1; i < rows.length; i++) {
    const sourceUrl = rows[i][16] || '';
    const name = rows[i][1] || '';
    const company = rows[i][3] || '';
    if (sourceUrl === BAD_SOURCE_URL) {
      targets.push({ index: i, name, company });
    }
  }

  if (targets.length === 0) { console.log('No matching bad rows found'); return; }
  console.log('Will delete rows:', targets);

  // 4. Delete in reverse to keep indices stable
  const requests = targets.slice().reverse().map(t => ({
    deleteDimension: {
      range: { sheetId, dimension: 'ROWS', startIndex: t.index, endIndex: t.index + 1 },
    },
  }));

  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: SPREADSHEET_ID,
    requestBody: { requests },
  });
  console.log(`✅ Deleted ${targets.length} row(s)`);
})().catch(e => { console.error('💥', e.message); process.exit(1); });
