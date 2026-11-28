# 🍽️ Fast Food POS — easy billing for fast food & farsan shops

Billing software for shops that sell **khaman, dhokla, fafda, jalebi, samosa, vada pav, chai** or any other fast food.
Set a price **per kg, per 100 g, per piece (or plate, glass, dozen…)**. When a customer asks for any amount, tap the item, choose the grams, and **the price is worked out for you**.

- Works **offline**. No internet, no account, no monthly fee.
- Runs in **Chrome or Edge** on a Windows PC, laptop, Android tablet or phone.
- Your data stays **on your device**.

---

## ▶️ How to start

**Easiest: one file.**
1. Download [`dist/FastFood-POS.html`](dist/FastFood-POS.html).
2. Double-click it to open it in Chrome or Edge. That's it.
3. Bookmark it, or drag it to the desktop / taskbar.

**Or run the full folder:**
- Double-click `index.html`, or
- Run `npm start` (needs [Node.js](https://nodejs.org)) and open <http://localhost:8080>. When it is served like this, Chrome shows an **Install** button in the address bar, so you can install it as an app.

On the first start, type your shop name. Then either **load the sample menu** (khaman, dhokla, samosa, chai…) and change the prices, or **start empty** and add your own items.

---

## 💰 How the pricing works

| You set in Products            | Customer asks for     | Bill shows              |
|--------------------------------|-----------------------|-------------------------|
| Khaman **₹240 per kg**         | 250 g                 | 250 g = **₹60.00**      |
| Khaman **₹240 per kg**         | “₹50 worth”           | 208 g = **₹50.00**      |
| Sev Khamani **₹30 per 100 g**  | 350 g                 | 350 g = **₹105.00**     |
| Dhokla **₹200 per 500 g**      | 1.5 kg                | 1.5 kg = **₹600.00**    |
| Samosa **₹15 per piece**       | 6 pieces              | 6 pieces = **₹90.00**   |
| Chaas **₹60 per litre**        | 250 ml                | 250 ml = **₹15.00**     |

Items can be sold **by weight** (g / kg), **by piece** (piece, plate, half plate, dozen, packet, box, glass, cup, bowl, bottle) or **by volume** (ml / litre).

---

## 🧾 Billing a customer (Billing screen)

1. **Tap an item.**
   - **Weight items** open a popup. Tap a quick button (50 g, 100 g, 250 g, 500 g, 1 kg…), type the grams (or switch to **kg**), or use **− / +**.
     If the customer says *“give me ₹50 of khaman”*, open **By amount** and type 50. The software works out the grams.
   - **Piece items** (samosa, chai…) are added straight away. Tap again for one more, or use **− / +** on the bill.
2. To change a weight, tap it on the bill. To remove an item, tap **✕**.
3. Optional: **％ Disc.** gives a discount in ₹ or %. You can also pick the order type (Takeaway, Dine-in, Parcel…).
4. Tap **Pay**, then choose:
   - **Cash**: tap the note the customer gave (₹100, ₹500…) and the **change to return** is shown in big text.
   - **UPI**: shows a **scan-to-pay QR code with the exact amount** filled in. Add your UPI ID in Settings first.
   - **Card**
   - **Pay later** (udhaar): saved as *due*. Collect it later from Orders.
5. **Save** or **Save & Print**. The token number goes up by one.

**Hold** parks a bill (for example *“Table 2”*) so you can serve the next customer, then **Resume** it later.
**Custom item** adds anything that is not on the menu.
**🖨️ Last bill** reprints the last receipt.

### Keyboard shortcuts (PC)
| Key | Action |
|---|---|
| Start typing, or `/` | Search items. `Enter` adds the first match. |
| `Enter` in the quantity popup | Add to bill |
| `F2` or `Ctrl + Enter` | Pay |
| `F4` | Hold bill |
| `Esc` | Close the popup |

---

## 📋 All the features

| Screen | What you can do |
|---|---|
| **Billing** | Item tiles with category filters and search · weight / amount / piece entry · live price · discount · tax · round-off · hold & resume bills · cash change calculator · UPI QR · pay later · custom items · token numbers · reprint · the unfinished bill is kept if the page reloads |
| **Orders** | Every bill by date (Today, Yesterday, 7 days, Month) · search by token, customer or item · filter by paid / due / cancelled and by cash / UPI / card · view & reprint · **mark due bills as paid** · cancel a bill (stock is returned) · export to CSV (Excel) |
| **Products** | Add / edit / duplicate / delete · price per kg, 500 g, 250 g or 100 g, per litre, or per piece / plate / dozen… · shows what the customer pays for 100 g, 250 g, 500 g and 1 kg as you type · change a price right in the list · **raise or lower many prices by %** · categories, icons, colours · hide items from the menu · **stock tracking** with low-stock warning |
| **Expenses** | Record daily spending (raw material, oil, gas, salary, rent…) · totals by type · export to CSV |
| **Reports** | Sales, bills, average bill, expenses, **profit** · sales by hour (one day) or by day / month · payment split · sales by category & order type · **item-wise kg / pieces sold** · print the day-end summary on the receipt printer · export to CSV |
| **Settings** | Shop name, address, phone, GSTIN, bill message · quick weight & amount buttons · rounding · GST (included in price or added on top) · UPI ID · paper size (58 mm / 80 mm / A4) · token resets daily · **owner PIN** · light / dark theme · **backup & restore** |

### 🔒 Owner PIN
Set a PIN in **Settings → Owner PIN**. Staff can then use only **Billing** and **Orders**. Products, Expenses, Reports, Settings and cancelling a bill need the PIN. To lock again, tap 🔒 in the top bar.

---

## 🖨️ Printer setup

- Works with any printer Windows / Android can print to, including **58 mm and 80 mm thermal receipt printers** and normal A4 printers.
- Choose the paper size in **Settings → Printing**, then tap **Print test bill**.
- In Chrome's print dialog, choose your receipt printer and set **Margins: None**. Turn off **Headers and footers** once; Chrome remembers it.
- **No print dialog (optional):** start Chrome with `--kiosk-printing` and it prints straight to the default printer.

---

## 💾 Your data & backups

- Everything is saved **in this browser on this device**, in the browser's IndexedDB storage. It can hold years of bills.
- Go to **Settings → Backup & data → Download backup** about once a week. Keep the file on a pen drive, Google Drive, or send it to yourself on WhatsApp.
- To move to a new computer, open the software there, then use **Restore from backup** and pick the file.
- ⚠️ Clearing the browser's *site data / cookies* deletes the shop data. Keep a backup.

---

## 🛠️ For developers

Plain HTML, CSS and JavaScript. There is no framework, no build step and nothing to install.

```
index.html            app shell
css/style.css         all styles (light/dark, desktop/tablet/phone, receipt print)
js/pricing.js         pricing engine – pure functions, unit tested
js/db.js              IndexedDB storage (falls back to localStorage)
js/app.js             router, settings, modals, toasts, PIN, helpers
js/billing.js         point-of-sale screen
js/products.js        menu management
js/orders.js          bill history
js/expenses.js        expenses
js/reports.js         reports & charts
js/settings.js        settings, backup/restore
js/receipt.js         receipt layout, printing, UPI QR
js/sample-data.js     sample farsan menu
js/vendor/qrcode.js   QR code generator (MIT, Kazuhiko Arase)
sw.js, manifest.webmanifest   offline / installable app
server.js             tiny local web server (npm start)
build.js              makes dist/FastFood-POS.html (everything in one file)
tests/                unit tests for the pricing engine
```

```bash
npm test        # run the pricing tests
npm start       # http://localhost:8080
npm run build   # rebuild dist/FastFood-POS.html after changing the code
```
