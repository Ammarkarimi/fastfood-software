# Yumtrix

Billing software for fast food and farsan shops (khaman, dhokla, fafda, jalebi, samosa, vada pav, tea and so on).

Each item has a rate per kg, per 500 g, 250 g or 100 g, per litre, or per piece / plate / dozen / glass. When a customer asks for any quantity, enter the grams (or the amount in rupees) and the bill amount is calculated from the rate.

- Windows desktop application. Works without internet.
- All data is stored on the shop computer.
- Prints on 58 mm and 80 mm thermal printers and on A4 printers.

## Installation (Windows)

1. Open the **Releases** page of this repository (or **Actions > Windows build > latest run > Artifacts**) and download one of:
   - `FastFood-POS-Setup.exe`: installer. Creates a desktop and Start menu shortcut.
   - `FastFood-POS-Portable.exe`: runs without installing, for example from a pen drive.
2. Run the file. The app is not code-signed, so Windows SmartScreen may show "Windows protected your PC". Click **More info > Run anyway**.
3. On first start, enter the licence code (see Licences below), then the shop details, and choose either the sample farsan menu or an empty menu.

Without installing anything, the same software also runs in Chrome or Edge: open https://yumtrix.com, or the single file `dist/FastFood-POS.html`. In this mode the data is stored in that browser.

**Website layout**: `/` is the landing page (home.html: features, screenshots, your contact, Windows download, Shop login and Owner login). The billing app is at `/app`. A device that already has a shop set up skips the landing page and opens billing directly, also offline; `/?home` shows the landing page anyway. The landing page shows the name and phone from **Your details** in the admin panel, with Call and WhatsApp buttons. Moving the app to `/app` keeps every device's bills, because the data belongs to the website address, not the page. To test the website layout locally: `node build-web.js` then `SITE=www node server.js`.

## Tablets

- **Windows tablets** (Surface and similar): install the Windows app as above. Touch works, and buttons are enlarged automatically on touch screens.
- **Android tablets and iPad**: the `.exe` does not run there; use the web version at **https://yumtrix.com**. Open it once in Chrome (Android) or Safari (iPad) with internet, tap **Shop login** and enter the licence code, then choose **Install app** (Chrome menu) or **Share > Add to Home Screen** (Safari). After that it opens without internet, and it always opens from the copy saved on the device, so a slow or weak connection does not delay it. Updates download in the background and are switched in when the billing screen is idle (empty cart, no window open), or at the next start. Bills and products are stored on the tablet itself, so billing never waits for the internet; a cloud copy is kept as well (see Backup).
- On touch screens the on-screen keyboard opens only when a field is tapped, so gram and amount buttons stay visible. In portrait, the bill opens as a full-screen panel from the **View bill** button.
- **Printing from a tablet**: Android needs a print service for the receipt printer (usually the printer maker's app from the Play Store). iPad prints only to AirPrint printers; most small thermal printers are not AirPrint.

## Licences (for the seller)

Every shop needs a licence code to bill. You manage the codes in the admin panel:

**https://yumtrix.com/admin**

1. **New shop**: enter the shop name, the owner's phone and the paid-until date. A code such as `FFP-7K2M-9QXD` is created.
2. **Send on WhatsApp** sends the app link, the code and the end date to the owner.
3. The owner opens the app, enters the code, and can bill until the paid-until date.
4. When they pay again, press **+1 month** (or edit the date). If they do not pay, the licence stops at the end date by itself, or press **Block** to stop it at once. **Unblock** turns it back on.
5. **Desktop app**: every licence works on the website, tablets and phones. For a shop that also wants the Windows app, tick **Windows desktop app** when creating the shop, or turn on the **Desktop app** switch in the list later. It uses the same code. The WhatsApp message then includes the download link `https://yumtrix.com/download/windows`. Turning the switch off stops billing in their Windows app at its next check; the website keeps working. Shops created before this switch existed have the desktop app on.

6. **Menu**: press the button in the Menu column (**Add menu**) and upload a menu file. Every screen that uses that licence code gets the menu: a new screen offers it at shop setup ("Use the menu set up for this shop"), and a screen that is already in use asks once, at its next licence check, whether to load it (bills are kept; the items on that screen are replaced). It can also be loaded any time in Settings > Backup and data > Load shop menu. To make a menu file, set up the items on any screen and use Settings > Backup and data > Create backup; only the items in the file are used. **Download** gives the current menu back as a file, **Remove menu** stops offering it.
7. **Bill together with** (in Edit, for one client with two shops on the same computer or tablet): pick the other shop's licence. Bills are then made in this shop's tab with the items of both shops: one cart, one bill number, one KOT (items grouped by shop) and one customer bill. The name printed on combined bills is set in Settings > Shop details > Combined billing, where it can also be switched off. On saving, each shop's items are saved in that shop, so each tab keeps its own Orders and Reports, and the owner dashboard shows both shops separately. Cancelling a combined bill, or receiving payment for it, changes both parts. The other shop's tab shows a button that opens the combined billing. Shops without this setting are not affected.

8. **Cloud copy for every shop** (Your details): every shop keeps a copy of its bills, items and settings on the server and can restore it on a new device (see Backup). Needs the Vercel Pro plan for its storage writes.

When a licence is blocked, expired or deleted, the shop's app stops billing and shows your name and phone (set them in **Your details**). Orders, reports and backup stay available, so the shop keeps its records.

The app checks the licence when it opens, every 6 hours, and when the internet comes back. Without internet it keeps working for 7 days after the last successful check, then asks to connect. A block therefore reaches a shop the next time its app is online.

The admin password is the `ADMIN_PASSWORD` environment variable of the `fastfood-pos` project on Vercel. To change it: Vercel > fastfood-pos > Settings > Environment Variables > ADMIN_PASSWORD > Edit, then redeploy. The shop list is stored in the private Vercel Blob store `fastfood-pos-licences`.

The check runs in the app on the shop's device, so it stops normal use but cannot stop a technically skilled person who modifies the app.

## Security notes

- **Owner PIN** is stored as a salted hash (PBKDF2), not as text, so it is not readable in settings or backup files. After 5 wrong PINs the app waits 60 seconds before the next try.
- **Admin panel**: after 10 wrong passwords from one address, the server refuses logins from that address for 15 minutes. Use a long password and change it if it has been shared.
- **Licence server**: checks are read through a short cache, and a shop's record is written at most every 10 minutes (plus once a day), so repeated or fake checks cannot run up storage use.
- **Backups**: a restored backup is checked record by record; damaged records are skipped. The licence state of the device is never taken from a backup, so a restored device confirms its licence online.
- **CSV exports**: text that a spreadsheet would treat as a formula (starting with `=`, `+`, `-`, `@`) is prefixed with `'`.
- **Website**: served with a strict Content-Security-Policy (scripts only from the app itself), no framing, and no camera, microphone or location access.
- **Windows app**: the window cannot be navigated away from the app, only web, phone and mail links open outside it, developer tools are switched off in the installed app, and all device permissions are refused.
- **Limits**: data is stored on the shop's device. A technically skilled person with access to the device can still change the stored data (in the browser version through the browser's developer tools). The Windows app makes this harder because its developer tools are switched off.

## Rates and quantities

| Rate set in Products       | Customer asks for | Amount on the bill |
|----------------------------|-------------------|--------------------|
| Khaman, 240 per kg         | 250 g             | 60.00              |
| Khaman, 240 per kg         | 50 rupees worth   | 208 g = 50.00      |
| Sev Khamani, 30 per 100 g  | 350 g             | 105.00             |
| Dhokla, 200 per 500 g      | 1.5 kg            | 600.00             |
| Samosa, 15 per piece       | 6 pieces          | 90.00              |
| Chaas, 60 per litre        | 250 ml            | 15.00              |

## Billing

1. Click an item.
   - Items sold by weight or volume open the quantity window: click a preset (50 g, 100 g, 250 g, 500 g, 1 kg and so on), type the grams or switch to kg, or use the - / + buttons. Use **By amount** when the customer asks for a fixed amount, for example 50 rupees of khaman. **Packets** sets how many packets of that size, for example 3 packets of 100 g fafda.
   - Items sold by count are added directly. Click again, or use - / + on the bill, to change the quantity.
2. Click a quantity on the bill to change it, or X to remove the line. Items sold by weight show the packet size with - / + for the number of packets below it (100 g, x3).
3. Optional: discount (amount or %), order type (Takeaway, Dine-in, Parcel, Delivery).
4. **Pay** and choose the payment mode:
   - **Cash**: enter or select the cash received; the change to return is shown.
   - **UPI**: a QR code with the bill amount is shown (UPI ID must be set in Settings).
   - **Card**
   - **Credit (pay later)**: saved as due; record the payment later in Orders.
5. **Save bill** saves the bill and prints the KOT (kitchen order ticket: item names and quantities, no prices), 2 copies by default (kitchen and counter). **Save and print bill** also prints the customer bill. Every KOT and the bill show the same **TOKEN / BILL NO.** in large type.

**Hold** keeps a bill aside (for example "Table 2") so the next customer can be billed. **Held bills** brings it back. **Other item** bills something that is not in the menu. **Reprint last** prints the last saved bill again. Orders has **Print KOT** and **Print bill** for any saved bill.

**Editing a saved bill** (for example the customer asks to remove an item after the KOT is printed): Orders > the bill > **Edit bill** (asks for the owner PIN if one is set). The bill opens on the billing screen marked "Editing"; change the items, discount or payment and save again. The bill keeps its number, date and time; the KOTs and the bill print again marked "(Edited)", stock is corrected, Orders and the owner dashboard show the new amounts with an "Edited" mark, and Reports > **Full report** shows what the bill was before each edit and when it was changed (the GST report shows only the final bills, with no edit marks). A combined bill is edited in the main shop's tab and both shops' parts change together. **Cancel edit** leaves the bill as it was.

**Bill numbers**: one series per shop, restarting daily if set. With combined billing, a bill that has only the other shop's items uses a number of this series but is saved in the other shop; Orders lists such bills too, so no number looks missing. If a bill cannot be saved, its number is given back to the next bill.

### Keyboard

| Key | Action |
|---|---|
| F9 | Search items (Enter adds the first match) |
| F2 | Payment |
| F4 | Hold bill |
| F6 | Discount |
| F8 | Held bills |
| Enter | Confirm the open window |
| Esc | Close the open window |
| Ctrl+1 to Ctrl+6 | Billing, Orders, Products, Expenses, Reports, Settings |

## Screens

| Screen | Functions |
|---|---|
| Billing | Item buttons by category, search by name or item code, quantity by weight / amount / count, discount, GST, round off, hold and resume, cash change, UPI QR, credit bills, bill numbers that restart daily, reprint. An unfinished bill is kept if the app is closed. |
| Orders | Bills by date, search by bill number, customer or item, filter by status and payment mode, view and reprint, edit a bill, receive payment for credit bills, cancel a bill (stock is added back), export to CSV. With combined billing, a **Shop** filter shows both shops (each bill once, at its full amount), one shop's bills (that shop's part of each bill) or only the combined bills; bills can be opened and edited from any of these. |
| Products | Add, edit, duplicate, delete. Rate per kg / 500 g / 250 g / 100 g, per litre / ml, or per piece / plate / half plate / dozen / packet / box / glass / cup / bowl / bottle. Item codes, categories, button colours. Edit rates directly in the list. Revise all rates (or one category) by a percentage. Stock with low-stock warning. |
| Expenses | Daily expenses by type (raw material, oil, gas, salary, rent ...), export to CSV. |
| Reports | Tabs: **Summary** (net sales, bills, average bill, expenses, profit, sales by hour / day / month, payment modes, categories, order types, top items), **GST** (taxable value, CGST, SGST, by tax rate, day-wise and bill-wise, with an **Edit GST settings** button), **Item-wise** (quantity in kg / pieces and sales), **Sales (bill-wise)**, **Daily sales** (bills, running numbers, cash / UPI / card / credit) and **Full report** (every bill with its items, cancelled bills with the time, and for edited bills each earlier version with its items, total and the time of the change). Each tab exports to CSV; Summary, GST, Daily sales and Full report print on the receipt printer. With combined billing, the same **Shop** filter as in Orders (both shops, one shop, or only combined bills) applies to every tab; expenses follow the shop chosen. |
| Settings | Shop details for the bill, quantity and amount presets, round off, GST (inclusive or exclusive), UPI ID, paper size, receipt printer, direct printing, KOT, owner PIN, theme, backup and restore. |

### Language

The screens can be shown in English, Hindi or Gujarati: Settings > Appearance > **Language**, or the language box on the activation screen and on the owner dashboard. The choice belongs to that computer, tablet or phone, so the cashier and the owner can each use their own language. Item names, shop names, customer names and notes stay exactly as typed. Bills and KOTs have their own setting, Settings > Printing > **Language on bills and KOT** (English by default); the footer message is printed as typed, so change it in Shop details if it should be in Hindi or Gujarati. The admin panel stays in English. The words are in `js/lang-text.js`.

### Owner PIN

Settings > Owner PIN. With a PIN set, Products, Expenses, Reports, Settings and bill cancellation ask for the PIN; Billing and Orders stay open for staff. "Lock owner screens" at the bottom of the left menu locks them again.

## Printing

- Settings > Printing: choose the paper size (58 mm, 80 mm or A4) and click **Print test bill** and **Print test KOT**.
- In the desktop app, choose the **Receipt printer**. The KOT and bills go straight to it, without the print dialog (**Print straight to the printer** is on by default). The app never prints to "Microsoft Print to PDF" on its own: if that is the Windows default printer and no receipt printer is chosen, it shows a message instead of asking for a file name.
- **Print a KOT when a bill is saved** is on by default. Turn it off in shops without a kitchen. **KOT copies for each bill** is 2 by default (1 to 3).
- In the browser version, the browser normally shows its print dialog; the KOTs and the bill come in one dialog, on separate pages. Select the receipt printer once (the browser remembers it), set Margins to None and turn off Headers and footers.
- **Website without the print dialog (Chrome or Edge on Windows)**: Settings > Printing > **Print without the print window**. Set the 80 mm printer as the Windows default printer, print one test bill from the dialog (Margins None, Headers and footers off), then **Download direct-print launcher** and open it. It closes the browser once, makes a **Billing - direct print** desktop icon (the browser started with `--kiosk-printing --app=<site>`) and opens the billing; from then on, bills print straight to the default printer. The same browser profile is used, so bills and items stay. **Make the icon myself** shows the shortcut target to create it by hand.

## Backup

**Cloud copy (automatic).** Turned on by the seller for all shops in the admin panel, **Your details > Cloud copy for every shop** (off until turned on; shops with the owner dashboard always have it). Each copy is a write to Vercel Blob, and the free Hobby plan allows only a small number a month, so use it with the Pro plan. Then every shop with a licence keeps a copy of its bills, expenses, items and settings on the server. The app sends what changed every hour from 9:00 am to 11:00 pm (`lastTime` in js/sync.js), or as soon as it is open and online after that, and advance orders within about a minute; billing never waits for it, and the data stays on the device as well, so the app is as fast as before and works without internet. Its state is in Settings > Licence (**Cloud copy**, **Last copy**, **Send now**). The owner dashboard reads when Refresh is pressed, and otherwise shows the copy kept on the owner's device.

**Live channel (cloudflare/live).** When the owner presses Refresh, the billing computer has to hear of it. It keeps a silent WebSocket open to the Cloudflare Worker `yumtrix-live` at `live.yumtrix.com`; the server posts to the shop's room there and the computer then asks the server at once. Only the word "look" passes through Cloudflare. If the Worker cannot be reached, the computer asks every 15 seconds, so Refresh works without it too. Deploy: Cloudflare dashboard, import this repository with root directory `cloudflare/live` and Worker name `yumtrix-live`, then add the custom domain `live.yumtrix.com`. For tests, `LIVE_URL` points the server to another address (`npx wrangler dev` in that folder).

**Second copy on the device (js/copy.js).** Every bill, expense and advance order is also written to a file of its own, flushed to the disk, separate from the browser database; the last 31 days are kept. When the app opens, bills missing in the database (e.g. after a power cut) are put back from it and sent to the cloud. Status and **Bring back missing bills** are in Settings > Backup and data. It belongs to the browser data, so clearing that removes it; the Windows app does not have it.

**Restore from the cloud.** On a new or replaced computer, tablet or phone, enter the same licence code. If the shop has a cloud copy, the app offers it right away ("Restore from the cloud"); **Restore** brings back all bills, expenses, items and settings, and the bill numbers continue after the last bill. **Start fresh** goes to the normal shop setup. It can also be done later with Settings > Backup and data > **Restore from cloud**: bills already on the device are kept and missing ones are added; items and settings are taken from the cloud copy. The owner PIN, the printer and direct printing are not in the cloud copy, so set the PIN again on the new device. With combined billing, the other shop's bills, items and settings are sent from the main tab too; restore it in its own tab after adding it with its licence code. A shop can register up to 3 new devices a day straight away; more are noted within 10 minutes.

**Backup file.** Settings > Backup and data > **Create backup** saves a `.json` file with all products, bills, expenses and settings. Keep a copy outside the computer (pen drive or cloud storage) now and then. **Restore backup** loads such a file, for example on a new computer.

In the desktop app the data is in the Windows user profile (`%APPDATA%\FastFood POS`). Uninstalling the app does not delete it.

## Development

Plain HTML, CSS and JavaScript (no framework). The desktop app is an Electron wrapper around the same files.

```
index.html, css/, js/     the application
admin.html, js/admin.js   licence admin panel
api/, server/             licence server (Vercel functions); local copy runs in server.js
electron/                 desktop window, menu, direct printing
build/icon.png            application icon
tests/                    unit tests for the rate calculations
build.js                  creates dist/FastFood-POS.html (single file for browsers)
server.js                 local web server for the browser version
```

```bash
npm install
npm start           # run the desktop app
npm test            # unit tests
ADMIN_PASSWORD=secret npm run web   # browser version and admin panel at http://localhost:8080
npm run build       # rebuild dist/FastFood-POS.html
npm run dist:win    # Windows installer and portable exe in release/
```

The web version is hosted on Vercel (project `fastfood-pos`). Vercel runs `node build-web.js` and publishes the `www/` folder, as set in `vercel.json`.

The **Windows build** workflow in GitHub Actions builds the installer on a Windows machine. Run it from the Actions tab, or publish a GitHub release (or push a tag) such as `v1.2.0` to attach the files to that release. The website's "Download for Windows" button always points to the newest release.
