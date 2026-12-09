# IslandTill POS

Point of sale for shops, bars and liquor stores, sold by monthly subscription. One codebase (`src/app.html`) gives you three separate pieces:

| Piece | Who uses it | Where |
|---|---|---|
| **IslandTill POS** (register) | Cashiers | Android app. Download `IslandTill-POS.apk` from **Releases** |
| **Back office** | Business owners | https://islandtill.netlify.app |
| **HQ** (platform admin) | You only | https://islandtill.netlify.app/hq/ (not linked anywhere, hidden from search) |

`python tools/build.py` turns `src/app.html` into `www/index.html` (back office), `www/hq/index.html` (HQ) and `app/` (register app). GitHub Actions runs it on every push and builds the APK.

Every device signed in to a business shares the same data through Supabase (project `tally-pos`), with live updates. Registers keep selling offline and send their sales when the connection comes back.

## Update the app

Edit `src/app.html`, run `python tools/build.py`, and commit. The website updates, and a new APK builds in about 5 minutes. Installing the new APK over the old one keeps each device's sign-in and data.

## Accounts

- **Platform admin**: Open /hq/, then "Create your admin account" with your admin email and the one-time setup code.
- **Business owners**: In the Back office, choose "Create a business account" (14-day trial). If you add the business from the admin panel first, the owner signs up with the email you entered and the business links to them automatically.
- **Registers**: Sign in once with the owner's account and pick the business. Staff then sign in with their 4-digit employee codes.
- **Free accounts**: In the admin panel, open Manage, then "Make free". A free business is never billed and never locked.

## Printing

On each register, go to More → Printer:
- **Bluetooth receipt printer**: 58mm or 80mm thermal printers that use Bluetooth Low Energy (BLE). Works in the Android app and in Chrome.
- **Printer on this computer**: USB, Wi-Fi or network printers, through the print window. Available when printing receipts from the back office website.

## Connections (HostView, Skooli Concierge)

In the Back office, go to Connections, then "Add connection" to get a private key. The other system then sends each confirmed payment to:

    POST https://ncresafgvlyrwsgthcdt.supabase.co/functions/v1/ingest
    x-islandtill-key: itk_...

See `supabase/functions/ingest/index.ts` for the fields. Payments arrive as sales marked Online and show in receipts, the dashboard and cash outs.

## Notes

- The APK is a debug build. It installs on any Android device, but the Play Store needs a signed release build.
- The database enforces the subscription lockout. A business more than the grace period overdue can't read or write its data on any device until a payment is recorded, unless it's a free account.
