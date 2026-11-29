# Google Sheets copy

Every RSVP saved in Supabase is copied to a Google Sheet, and deletions are copied as well. Supabase stays the main database. The sheet is a live, shareable copy and a backup.

The same script also sends each guest an email with their table number, from the Google account that owns the script. Supabase asks it to when an organizer presses "שליחה עכשיו לכולם" or "מייל בדיקה אליי" on the seating page (`seating.html`).

## Setup (one time)

1. Create a new Google Sheet. Then open **Extensions → Apps Script**.
2. Replace the contents of `Code.gs` with [Code.gs](Code.gs), then save.
3. Open **Project Settings** (the gear icon), go to **Script Properties**, and add the property `SECRET`. Use a long random value as its value.
4. Pick the `setup` function in the toolbar and click **Run**. Approve the permissions, including sending email as you. This creates the "אישורי הגעה" and "שליחת מיילים" tabs.
5. Click **Deploy → New deployment**. For the type, choose **Web app**. Set *Execute as* to **Me** and *Who has access* to **Anyone**, then click **Deploy**. Copy the web app URL, which ends in `/exec`.
6. Connect Supabase. Replace the URL and the secret in this command, then run it from the repo root:

   ```sh
   node scripts/db.mjs -e "insert into private.settings (key, value) values ('sheets_webhook_url', 'https://script.google.com/macros/s/XXXX/exec?secret=YOUR_SECRET') on conflict (key) do update set value = excluded.value"
   ```

If you change `Code.gs` later, run `setup` again (it asks for any new permission, such as sending email), then use **Deploy → Manage deployments → Edit → Version: New version**. That keeps the same URL.

## Notes

- Columns A–F are written by the script: id, name, phone, guests, date and email. You can add your own columns from G onwards.
- Table emails: a free Gmail account can send to about 100 recipients a day. Every attempt is logged in the "שליחת מיילים" tab. The script remembers who got which table (in Script Properties), so sending again only emails people who haven't had one or whose table changed. Test emails are always sent.
- Rows are matched by the id in column A. Don't edit that column.
- If the sheet stops updating, check the recent calls with:
  `node scripts/db.mjs -e "select created, status_code, left(content, 200) from net._http_response order by created desc limit 10"`
