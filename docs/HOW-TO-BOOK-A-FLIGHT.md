# Booking Your First Flight — Step by Step

Open `../web/index.html` in a browser to start. Everything is typed at the `>` prompt and submitted with **Enter**. Commands aren't case-sensitive, but standard GDS convention is ALL CAPS.

---

### 1. Sign in

```
SI
```
Confirms sign-in with a demo agent sine and pseudo city code (PCC). Nothing else works until you're signed in.

---

### 2. Shop fares and check the schedule (optional, before booking)

Format: `FQ` + origin + destination, for an indicative fare quote independent of any booking

```
FQDFWORD
```
Shows a per-class table of indicative base fare, taxes, and total for that city pair — no PNR involved, nothing is booked. Useful for a quick "what would this cost" before searching availability.

Add a date (`FQDFWORD15AUG`) to name the travel date, or `‡B{CLASS}` to check a class's fare rules instead of its price:

```
FQDFWORD‡BY
```
Shows that class's change fee, cancellation fee, refundability, minimum/maximum stay, advance-purchase requirement, and checked-baggage allowance — the same rule data shown after you price an itinerary with `WP` (step 9), but queryable up front for any class on any route, no booking required.

To see what flies a route across a whole week rather than one date — times and equipment only, no booking classes or seat counts, since it's not tied to sellable inventory:

```
S15AUGDFWORD
```

To compare fares across nearby dates before committing to one — a fare-calendar style view, lowest indicative fare per day across a ±3 day window around the given date, nonstop only:

```
AF15AUGDFWORD
```
This is a shopping tool only — not bookable directly. Once you've picked a date, search it with `1` (step 3) to see and sell actual flights.

---

### 3. Search flight availability

Format: `1` + day + month + origin + destination. Availability always starts with the digit `1` — typing `A15AUGDFWORD` is rejected with `INVALID ACTION CODE`, exactly as in a real Sabre session.

```
115AUGDFWORD
```
This requests flights from **DFW** (Dallas/Ft Worth) to **ORD** (Chicago O'Hare) on **August 15**. You'll get back a numbered list of flights, each with airline, flight number, seats open per class (F/J/C/Y/B/M), departure/arrival times. Most lines share the searched city pair, but a few may show a different one — that's a connecting flight's leg (see the next step).

A flight may show an `OPERATED BY {AIRLINE} ({CODE}{NUMBER})` line underneath it — that's a codeshare: the listed airline sells and tickets the seat, but another airline actually operates the flight, same as a real GDS display.

A long enough flight departing late in the day lands after midnight — its arrival time shows a `+1` suffix (e.g. `1206A+1`) to mark that it's the next calendar day, the same convention real Sabre uses. This shows up anywhere an arrival time is printed: availability, schedule display, the PNR, and the itinerary document.

> Any real-world IATA airport code works — the simulator ships with data for ~6,000 airports worldwide.

**Narrowing the display (optional qualifiers).** Append a departure time, a stops filter and/or an airline to any availability entry, in that order:

```
115AUGDFWORD11A        only flights departing at or after 11:00 AM (12-hour; 1100 works too)
115AUGDFWORD/N         non-stop flights only   (/D = direct flights only)
115AUGDFWORD‡AA        only American (‡ is the Cross of Lorraine key, some fonts show it as ¥; / also works)
115AUGDFWORD11A‡AA     time and airline together
```
A filtered display is renumbered from line 1 — the line numbers on screen are the ones you sell from. A connection only stays in a filtered display if both of its legs pass. If nothing matches, you get `NO AVAILABILITY FOR REQUESTED CRITERIA` and the previous display stays in context.

**Return availability (`1R`) — the second half of a round trip.** A round trip is two separately sold segments, and `1R` is the shortcut for finding the return: it reverses the city pair of the last availability display, so you don't retype it.

```
1R                     same date, city pair reversed
1R20AUG                that date  (1R20 = the 20th, this month or the next that still lies ahead)
1R‡5                   5 days after the last display's date  (¥ and + also work)
1R20AUG11A‡AA          the same time and airline filters as above
```
Dates resolve relative to the date you last searched, not today — `1R10JAN` after a 15NOV search means January of next year. The entry needs an availability display already on screen; if there isn't one you'll get `NO AVAILABILITY DISPLAY IN CONTEXT`.

---

### 4. Sell a seat from the list

Format: `0` + line number + class letter + number of seats

```
04Y1
```
Sells **1 seat in Y class from line 4** of the availability display you just pulled up. The simulator confirms the segment and shows your PNR so far (currently just that flight segment). Selling reduces that class's remaining seat count for the rest of the session — sell it down to 0 and the next sell in that class waitlists (status `HL`) instead of being blocked.

You can also sell a specific flight directly, without pulling up availability first (a "long sell"). Format: `0` + airline + flight number + class + date + origin/destination + status code + party size:

```
0AA100Y15AUGDFWORDNN1
```

If two lines' cities and times line up (one line's destination matches another's origin, with a workable connection time), sell them together as a connecting itinerary in one entry: seats, then class + line number for each leg:

```
02Y1M2
```
Sells 2 seats — Y class on line 1, M class on line 2 — as two segments that are **married**: they were sold as one connection, so cancelling one later requires cancelling both together (`X1,2`), rather than silently leaving the other leg behind.

"Workable connection time" means the layover clears minimum connect time (MCT) at the connecting airport: **45 minutes** if both legs stay within the same country, **90 minutes** if either leg crosses a border (extra time for immigration, security, or re-check-in). A layover that's too short is rejected with the required and actual minutes shown.

---

### 5. Add the passenger's name

Format: `-` + SURNAME + `/` + GIVEN NAME + TITLE

```
-SMITH/JOHN MR
```

To add **more than one passenger with the same surname** in a single entry, prefix the surname with a count and chain additional given-name/title pairs with `/`:

```
-2SMITH/JOHN MR/JANE MRS
```

For passengers with different surnames, add a separate `-` entry for each.

To add a **lap infant** traveling with a passenger, append `(INF{SURNAME}/{GIVEN}/{DOB})` to that passenger's name entry (`DOB` is `DDMONYY`):

```
-SMITH/JOHN MR(INFSMITH/BABY/12JAN26)
```

To tag one passenger in a multi-name entry as a **child fare** — still a fully named, seat-occupying passenger, just priced at a discount off the adult base fare — append `(CHD)` to that passenger's given-name/title:

```
-2SMITH/JOHN MR/JOHNNY MSTR(CHD)
```

Unlike a lap infant, a child fare occupies a seat and counts against the party size sold on the itinerary; pricing (`WPRQ`) automatically splits each segment's fare between adult and child portions.

**Booking a group (10 or more passengers):** if the names aren't finalized yet, add placeholder passengers in one entry instead of spelling out each one:

```
-12TBA/TBA
```
Adds 12 identical `TBA/TBA` placeholders — real groups are held this way, with names filled in closer to departure. A group needs a deposit on file before it can be saved:

```
3DEPS
```
To finalize a placeholder later, cancel it and add the real name — the same two entries you'd use to fix any other passenger's name:

```
X5
-SMITH/JOHN MR
```

---

### 6. Add passenger travel documents (APIS) (optional)

Format: `3DOCS/` + document type + `/` + issuing country + `/` + number + `/` + nationality + `/` + date of birth + `/` + sex + `/` + expiry date + `/` + surname + `/` + given name + `-` + passenger reference (`-1.1` = passenger 1)

```
3DOCS/P/US/123456789/US/12JAN90/M/25DEC30/SMITH/JOHN-1.1
```
This is Advance Passenger Information (APIS) / Secure Flight-style data, tied to a specific passenger by the `-N.1` reference (`-1.1` above means passenger 1 in the name field); if you leave the suffix off, the passenger is matched by the surname/given name in the entry. `TYPE` is `P` for passport. Dates are `DDMONYY`, sex is `M` or `F`.

**For a lap infant**, enter the infant's own surname and given name (as given in the adult's `(INF…)` clause) and leave off the suffix — the document is filed against the adult the infant travels with:

```
3DOCS/P/US/123456789/US/12JAN26/M/25DEC30/SMITH/BABY
```

---

### 7. Add special service requests / other service info (optional)

Format: `3{SSRCODE}` for a service request (meals, wheelchair, etc.), optionally with free text and a passenger reference: `3{SSRCODE}/{TEXT}-{N}.1`. Format: `3OSI{AIRLINE}{TEXT}` for other-service-info free text to a carrier.

```
3VGML
3WCHR/AISLE SEAT PREFERRED-1.1
3OSIAA VIP PASSENGER
```

Common SSR codes: `WCHR`/`WCHS`/`WCHC` (wheelchair), `VGML`/`BBML`/`CHML`/`KSML`/`MOML`/`DBML`/`SPML` (meals), `BLND`/`DEAF` (accessibility), `UMNR` (unaccompanied minor), `PETC` (pet in cabin), `BSCT` (bassinet), `XBAG` (extra baggage), `EXST` (extra seat purchased), `CBBG` (extra seat for cabin baggage/instrument), `STCR` (stretcher case), `DEPS` (group deposit received — see step 5).

To book an extra seat (a comfort/oversized-passenger purchase, or one held for an instrument), sell one more seat than passengers and tag it with the SSR:

```
04Y2
-SMITH/JOHN MR
3EXST-1.1
```
Sells 2 seats but names only 1 passenger — the fare quote (`WPRQ`) automatically prices for both seats, since it charges per seat sold on the segment, not per name.

A frequent flyer number is entered with `FF` and can optionally name a partner airline (`/BA`) and be tied to a specific passenger:

```
FFAA1234567-1.1
```
The passenger reference and the partner airline are both optional — `FFAA1234567` (no passenger, applies to the PNR generally) and `FFAA1234567/BA-1.1` both work.

To add a contact email, type `PE‡{ADDRESS}‡` — for example `PE‡JSMITH@EXAMPLE.COM‡` (type `==` where the address needs an underscore).

To add an agency-internal note that isn't sent to the airline (distinct from OSI, which is carrier-facing):

```
5VIP CLIENT - HANDLE WITH CARE
```

---

### 8. Assign a seat (optional)

Format: `4G{N}*` to display the seat map for itinerary segment N, then `4G{N}/{SEAT}` to assign one, optionally tied to a specific passenger with `-{N}.1`. `4G{N}/W` and `4G{N}/A` pick the first open window or aisle seat for you, `4GX{N}/{SEAT}` deletes a seat, and `*B` displays the seats on file.

```
4G1*
4G1/14A
```

With a solo passenger on file, the passenger number can be omitted — it's assigned to them automatically. With more than one name on the PNR, it's required (there's no way to guess whose seat it is):

```
4G1/14A-1.1
4G1/14B-2.1
```

---

### 9. Price the itinerary

Format: `WPRQ` (once segments and at least one name are on the PNR)

```
WPRQ
```
Prices the itinerary and shows a base fare, itemized taxes, a total, the trip type (one way/round trip/circle trip/open jaw — worked out from how your segments' origins and destinations connect), fare rules (change fee, refundability, advance-purchase requirement), and the checked-baggage allowance for the booked class — `WPRQ` prices and **saves the quote as PQ1**, which is **required before ticketing**. Plain `WP` shows the same price without saving it, `WPNC`/`WPNCS` price without a negotiated fare (`WPNCS` = lowest fare regardless of seat availability, informational only), and `*PQS` / `*PQ1` redisplay the stored quote. `WP*BAG` shows just the baggage allowance.

To apply an account/corporate fare code, add `AC*` and the code:

```
WPAC*ACME01
```
An unrecognized code is rejected with the list of valid codes; a valid one applies its discount to the base fare and is noted on the quote.

---

### 10. Add a contact phone number

Format: `9` + phone number + `-` + location code (`A`=Agency, `H`=Home, `B`=Business, `C`/`M`=Cell, `F`=Fax, `HTL`=Hotel)

```
9214555-1234-A
```

---

### 11. Add "received from" (who the booking request came from)

Format: `6` + text

```
6JSMITH
```

---

### 12. Add a ticketing arrangement

```
7TAW/
```
This means "ticket at will" (no ticketing deadline). There's also `7TAX16AUG/1800` to set a ticketing time limit of Aug 16 at 6:00 PM.

---

### 13. Choose the form of payment (given at ticketing)

There is no separate form-of-payment entry, as in real Sabre: the form of payment goes inside the ticketing entry in step 15. The options are `FCASH`, `FCHECK`, or `F*{TYPE}{CARDNUMBER}/{MMYY}` for a credit card (`TYPE` is `VI`=Visa, `CA`=MasterCard, `AX`=Amex, `DC`=Diners Club, `DS`=Discover, `JC`=JCB), for example `F*VI4111111111111111/0927`. Card numbers are masked to the last 4 digits once stored.

---

### 14. End the transaction (save the booking)

```
ER
```
This saves the PNR and gives you a **6-character record locator** — your confirmation code. `ER` redisplays the saved PNR; `ET` saves it and clears the screen for a new booking. The minimum a PNR needs before it saves is the real **P.R.I.N.T.** list — **P**hone (step 10), **R**eceived-from (11), **I**tinerary (3), **N**ame (5) and **T**icketing arrangement (12). A fare quote and a form of payment are *not* needed to save; they come at ticketing. (A group PNR — 10 or more names — additionally needs a deposit on file; see step 5.)

---

### 15. Issue the ticket (optional)

```
W‡PQ1‡FCASH
```
This is the step people often assume `ER` already did — it doesn't. Saving a PNR (`ER`/`ET`) and **ticketing** it are two different things: the "ticketing arrangement" you added in step 12 just sets a deadline (or "ticket at will"), it doesn't issue anything. `W‡PQ1‡FCASH` is the actual ticketing entry — it takes the saved price quote (`WPRQ`, step 9) and the form of payment in one entry (`W‡PQ1‡FCHECK`, `W‡PQ1‡F*VI4111111111111111/0927`), requires the PNR to already be saved (has a record locator) with a ticketing arrangement on file, and it generates a real-format ticket number (airline numeric code + serial) per passenger, including infants.

If you change the itinerary after ticketing (sell or cancel a segment), the ticket(s) are automatically voided along with the fare quote — you'll need to `WPRQ` and `W‡PQ1‡FCASH` again. Three more entries handle a ticketed PNR from there: `WV` (or `WV{N}` for one ticket line) voids the ticket(s) same-day, no penalty, leaving the fare quote in place so `W‡PQ1‡FCASH` can reissue right away; `WFRATR{N}` displays the refund information and `WFRATR{N}/REF` refunds them (blocked if the fare basis isn't refundable); `WFR{TICKET#}` (13 digits, dash optional) exchanges an already-issued ticket after a later fare/itinerary change — applies its value toward the newly-priced total, shows an additional collection or a residual, and reissues.

---

### 16. Print or save the customer a copy of the itinerary/invoice (optional)

```
EMI
```
`EMI` ends the transaction (same requirements as `ER`/`ET`) and generates a formatted itinerary/invoice document — passenger names, flights, seats, the fare breakdown, form of payment, and ticket numbers if `W‡PQ1‡FCASH` has already run. In the browser edition this opens in a new tab you can print or "Save as PDF" from your browser's print dialog; the CLI edition prints the same content directly in the terminal. Two related entries generate narrower documents the same way: `EM` (itinerary only, no fare/payment) and `EMT` (ticket-focused, notes "NOT YET TICKETED" if you haven't run `W‡PQ1‡FCASH` yet). All three clear the work area on success, like `ET`.

---

### 17. Look up the booking again later

```
*ABC123
```
(using the actual locator you were given)

To see the full chronological history of everything that's been added, changed, or cancelled on the PNR:

```
*H
```

To see just one part of the PNR instead of the whole thing, use a partial display: `*I` (itinerary only), `*N` (names only), `*P` (contact fields — phone and email), `*T` (ticketing arrangement and tickets), `*PE` (email only), `*FF` (frequent flyer numbers only), `*PQS` (price quote only), or `*B` (the seats on file; `WP*BAG` shows the baggage allowance once priced). Element numbers in a partial display are the same absolute numbers `*R` would show, so `X{N}` cancellation still works against them directly.

To fix a mistake in a name, phone, email, or general remark entry without cancelling and re-adding it, change it in place with the change key (`¤`, or `~` as an ASCII fallback) — addressed by that field's own prefix plus a line number scoped to that field (e.g. "phone line 2"), not a PNR-wide element number:

```
92¤214555-9999-A
```
This changes **phone line 2** — the 2nd phone entry, regardless of what element number `*R` happens to show it as. The same pattern works for names (`-1¤SMITH/JANE MRS`), email (`PE1¤NEW@EXAMPLE.COM`), and general remarks (`51¤NEW TEXT`); received-from has no line number since there's only ever one (`6¤NEW TEXT`). Other field types (segments, seats, SSR, etc.) still need cancel (`X{N}`) then re-add, since they have effects elsewhere in the PNR that a simple in-place edit can't safely redo.

> **Typing `¥`/`‡`/`¤` directly:** press `Ctrl+\` (`‡`), `Ctrl+[` (`¥`) or `Ctrl+]` (`¤`) with the cursor in the command line to insert the real character — no need to remember an OS-level input method. See [`docs/SPECIAL-KEYS-GUIDE.md`](SPECIAL-KEYS-GUIDE.md) for the full reference, including CLI/OS-level typing methods.

---

### 18. Divide the PNR into two bookings (optional)

Format: `D` + passenger number(s)  (a one-step simplification of the real, multi-step divide)

```
D2
```
Splits passenger 2 out of the current PNR into a brand-new, separately-locatored PNR — the itinerary and contact/ticketing info are copied to both. Needs a saved PNR (`ER`/`ET` already run) to work from; both resulting PNRs need a fresh `WPRQ` (and `W‡PQ1‡FCASH` if already ticketed) before they can be saved again, since the party size changed on each side — each side's `WPRQ` prices for its own headcount, not the original combined party. Any seat assignment tied to the divided passenger (see step 8) follows them into the new PNR; seats tied to passengers who stay behind stay with the original.

---

### 19. Queue the PNR for follow-up (optional)

Format: `QP/` + queue number (once the PNR has been saved with `ER`/`ET`)

```
QP/25
```
Places the saved PNR on queue **25** for later work — real agencies route PNRs to numbered queues for things like ticketing follow-up or schedule changes, rather than an agent handling everything in one sitting. Queuing clears the work area, the same as `ET`.

To see how many PNRs are waiting on each queue:

```
QC/
```
Or check one specific queue:
```
QC/25
```

To pull the next PNR off a queue and load it into the work area:

```
Q/25
```
This works one PNR at a time, first-in-first-out — exactly how an agent works a real queue. An empty or unused queue number just reports there's nothing there.

Three queues populate themselves automatically as you work a PNR, no entry required: queue **1** picks up a PNR whose flight time changed after booking (a schedule change), queue **2** picks up one whose flight was cancelled outright by the carrier, and queue **18** picks up one whose waitlisted segment cleared to confirmed. All three are discovered the same way — checking `QC/`/`Q/{N}`, or noticing the on-screen note the next time the PNR is redisplayed. A cancelled segment (queue 2) is the strictest of the three: the itinerary can't be re-priced with `WP` until you cancel that segment (`X{n}`) and sell a replacement — unlike a schedule change, which just needs a fresh `WP`.

---

## Quick reference

| Step | Command | Example |
|---|---|---|
| Sign in | `SI` | `SI` |
| Shop fares by city pair (no PNR needed) | `FQ{ORIG}{DEST}` | `FQDFWORD` |
| Check a class's fare rules by city pair (no PNR needed) | `FQ{ORIG}{DEST}‡B{CLASS}` | `FQDFWORD‡BY` |
| Flight schedule, 7-day window (no booking classes/seats) | `S{DD}{MON}{ORIG}{DEST}` | `S15AUGDFWORD` |
| Flexible-date fare calendar, ±3 days (not bookable) | `AF{DD}{MON}{ORIG}{DEST}` | `AF15AUGDFWORD` |
| Search flights | `1{DD}{MON}{ORIG}{DEST}[{TIME}][/N][‡{AL}]` | `115AUGDFWORD` |
| Sell from list | `0{LINE}{CLASS}{SEATS}` | `04Y1` |
| Sell a connection (two avail lines) | `0{SEATS}{CLASS}{LINE}{CLASS}{LINE}` | `02Y1M2` |
| Long/direct sell | `0{AL}{FLT}{CLASS}{DD}{MON}{ORIG}{DEST}{STATUS}{SEATS}` | `0AA100Y15AUGDFWORDNN1` |
| Add name | `-{SURNAME}/{GIVEN} {TITLE}` | `-SMITH/JOHN MR` |
| Add multiple passengers | `-{N}{SURNAME}/{G1} {T1}/{G2} {T2}` | `-2SMITH/JOHN MR/JANE MRS` |
| Add lap infant | `-...(INF{SURNAME}/{GIVEN}/{DOB})` | `-SMITH/JOHN MR(INFSMITH/BABY/12JAN26)` |
| Tag a passenger as a child fare | `-.../{GIVEN} {TITLE}(CHD)` | `-2SMITH/JOHN MR/JOHNNY MSTR(CHD)` |
| Add a group of placeholder names (10+ = a group) | `-{N}TBA/TBA` | `-12TBA/TBA` |
| Record a group deposit (required to save a 10+ name PNR) | `3DEPS` | `3DEPS` |
| Add travel document (APIS) | `3DOCS/{TYPE}/{CTY}/{NUM}/{NATL}/{DOB}/{SEX}/{EXP}/{SURNAME}/{GIVEN}[-{N}.1]` | `3DOCS/P/US/123456789/US/12JAN90/M/25DEC30/SMITH/JOHN-1.1` |
| Add SSR | `3{SSRCODE}[/{TEXT}][-{N}.1]` | `3VGML` or `3VGML/NO SOY-1.1` |
| Add OSI | `3OSI{AL}{TEXT}` | `3OSIAA VIP PASSENGER` |
| Add frequent flyer number (+ pax) | `FF{AL}{NUMBER}[/{AL2}][-{N}.1]` | `FFAA1234567-1.1` |
| Add general remark | `5{TEXT}` | `5VIP CLIENT` |
| Seat map / assign seat (+ pax) | `4G{N}*` / `4G{N}/{SEAT}[-{N}.1]` | `4G1*` / `4G1/14A` or `4G1/14A-1.1` |
| Decode airport code | `W/*{CODE}` | `W/*ORD` |
| Search airports by name | `W/-CC{TEXT}` | `W/-CCCHICAGO` |
| Price itinerary (WPRQ also saves it as PQ1) | `WP[RQ]` / `WPAC*{CODE}` | `WPRQ` or `WPAC*ACME01` |
| Add phone | `9{NUMBER}-{LOC}` | `9214555-1234-A` |
| Add received-from | `6{TEXT}` | `6JSMITH` |
| Add ticketing | `7TAW/` | `7TAW/` |
| Save booking | `ER` or `ET` | `ER` |
| Issue ticket (form of payment inside the entry) | `W‡PQ1‡F{CASH\|CHECK\|*{TYPE}{NUM}/{MMYY}}` | `W‡PQ1‡FCASH` |
| Void ticket (same-day, no penalty) | `WV[{N}]` | `WV` |
| Refund ticket (blocked for nonrefundable fares; no `/REF` = display only) | `WFRATR{N}[/REF]` | `WFRATR1/REF` |
| Exchange ticket after a fare/itinerary change | `WFR{TICKET#}` | `WFR0451234567890` |
| Print/save itinerary, invoice, or e-ticket document | `EM`, `EMI`, `EMT` | `EMI` |
| Redisplay PNR | `*A`, `*R` or `*` | `*A` |
| Show PNR activity history | `*H` | `*H` |
| Retrieve saved PNR | `*{LOCATOR}` | `*ABC123` |
| Partial PNR display | `*I`/`*N`/`*P`/`*T`/`*PE`/`*FF`/`*PQS`/`*B` | `*I` |
| Change a line in place, by field (name/phone/email/remark/received-from only) | `{FIELDPREFIX}{N}¤{NEWVALUE}` | `92¤214555-9999-A` |
| Chain several commands in one line | `{CMD1}‡{CMD2}` | `SI‡115AUGDFWORD` |
| Divide passenger(s) into a new PNR | `D{N}` or `D{N}/{M}` | `D2` |
| Place PNR on a queue | `QP/{N}` | `QP/25` |
| Show queue counts | `QC/` or `QC/{N}` | `QC/` or `QC/25` |
| Retrieve next PNR from a queue | `Q/{N}` | `Q/25` (queue `1` auto-populates on a schedule change, `2` on a flight cancellation, `18` on a waitlist clearing) |
| Cancel an item | `X{N}`, `X{N}-{M}`, `X{N}/{M}` | `X2` or `X2/5/7` |
| Cancel entire itinerary | `XI` | `XI` |
| Discard unsaved work / and redisplay the saved copy | `I` / `IR` | `I` |
| Full command list | `HELP` | `HELP` |

**Full walkthrough, start to finish:**
```
SI
115AUGDFWORD
04Y1
-SMITH/JOHN MR
3DOCS/P/US/123456789/US/12JAN90/M/25DEC30/SMITH/JOHN-1.1
3VGML
4G1/14A
9214555-1234-A
6JSMITH
7TAW/
WPRQ
ER
W‡PQ1‡FCASH
```

---

## Command &amp; terminology keymap, by PNR stage

Every command and every piece of jargon from this guide, grouped by where it fits in building a PNR from scratch.

### 1. Sign on

| Command | Does |
|---|---|
| `SI` | Sign in |
| `SI{sine}/{pcc}` | Sign in with a specific agent sine and pseudo city code |
| `SO` | Sign out |
| `HELP` | Full in-app command reference |

**Terminology**
- **Sine** — the agent's identifying code, shown on every sign-in and stamped on the PNR's activity log
- **PCC** (Pseudo City Code) — the agency/office identifier an agent is signed in under
- **GDS** (Global Distribution System) — the reservation platform itself; PNRs, fares, and inventory all live in it

### 2. Shop for fares &amp; schedules

| Command | Does |
|---|---|
| `FQ{ORG}{DST}` | Fare quote shop by city pair — indicative only, no PNR involved |
| `FQ{ORG}{DST}/{CLASS}` | Fare rules for that class on that route (change fee, cancellation fee, refundable, min/max stay, advance purchase) — no PNR involved |
| `S{DD}{MON}{ORG}{DST}` | Flight schedule across a 7-day window — no booking classes or seats |
| `AF{DD}{MON}{ORG}{DST}` | Flexible-date fare calendar, ±3 days around the given date — not bookable directly |
| `1R` / `1R{DD}[{MON}]` / `1R+{N}` / `1R-{N}` | Return availability — the last display's city pair reversed, on the same / a given / a shifted date |
| `A{DD}{MON}{ORG}{DST}{TIME}{A\|P}` / `...‡{AL}` | Availability filtered to departures at/after a time, and/or one airline |

**Terminology**
- **Fare shop** — an indicative, per-class fare check by city pair, independent of any itinerary; distinct from `WPRQ`, which prices an already-sold itinerary
- **Fare rules** — the change fee, cancellation fee, refundability, minimum/maximum stay, and advance-purchase requirement tied to a booking class; viewable stand-alone via `FQ.../{CLASS}` or automatically shown after pricing with `WP`. The cancellation fee is deducted from the refund amount when `WFRATR1/REF` is used on a refundable fare.
- **Baggage allowance** — the number of free checked bags tied to a booking class (0 for the lowest discount class up to 3 for first class), shown alongside fare rules via `FQ.../{CLASS}` or after pricing with `WP`
- **Schedule display** — a several-day view of what flies a route, independent of sellable inventory; distinct from availability, which shows one date's bookable classes/seats

### 3. Shop for availability

| Command | Does |
|---|---|
| `A{DD}{MON}{ORG}{DST}` | Air availability |
| `1{DD}{MON}{ORG}{DST}` | Air availability (alternate entry, same result) |
| `W/*{CODE}` | Decode a 3-letter airport/city code |
| `W/-CC{TEXT}` | Search airports/cities by name |

**Terminology**
- **Availability display** — the numbered list of flights returned by an `A`/`1` entry
- **Line number** — the number to the left of each flight on the availability display, used to sell it
- **Class of service** — the single-letter fare class (`F` First, `J`/`C` Business, `Y`/`B`/`M` Economy) shown with a seat count per flight
- **EQP** — the aircraft equipment code (e.g. `738`, `320`) shown on each flight line
- **Codeshare** — a flight sold under one airline's code but operated by another; shown as an `OPERATED BY` line under the flight on the availability/schedule display, and carried onto the segment once sold

### 4. Sell the itinerary

| Command | Does |
|---|---|
| `0{LINE}{CLASS}{SEATS}` | Sell from an availability line |
| `0{SEATS}{CLASS}{LINE}{CLASS}{LINE}` | Sell a connection — both legs in one entry |
| `0{AL}{FLT}{CLASS}{DD}{MON}{ORG}{DST}{STATUS}{SEATS}` | Long/direct sell (no availability display needed) |
| `X{N}` | Cancel element `N` |
| `X{N}-{M}`, `X{N},{M}` | Cancel a range or list of elements |
| `XI` | Cancel the entire itinerary (all segments) |

**Terminology**
- **Segment** — one sold flight on the PNR
- **Long sell** — selling a specific flight directly by airline/flight number, bypassing the availability display
- **Status code** — the two-letter segment status: `HK` = holds confirmed; `HL` = waitlisted (a class sold down to 0 remaining sells as a waitlist request instead of being blocked); `NN` = need/request, used when typing a long-sell entry by hand
- **Party size** — the number of seats requested in a sell entry; caps how many passenger names the PNR can carry
- **PNR element** — any single numbered line on the PNR display (a name, a segment, a phone, etc.) — what `X{N}` cancels
- **Married segments** — two segments sold together as one connection; the PNR display notes each one's pairing, and cancelling either alone is blocked — both must be cancelled in the same `X` entry
- **Minimum connect time (MCT)** — the shortest layover a connection sell will accept at the connecting airport: 45 minutes if both legs stay within the same country, 90 minutes if either leg crosses a border. A shorter layover is rejected with the required and actual minutes shown

### 5. Add passenger data (name field &amp; documents)

| Command | Does |
|---|---|
| `-{SURNAME}/{GIVEN} {TITLE}` | Add a name |
| `-{N}{SURNAME}/{G1} {T1}/{G2} {T2}` | Add multiple passengers sharing a surname in one entry |
| `-...(INF{SURNAME}/{GIVEN}/{DOB})` | Attach a lap infant to the name just added |
| `-.../{GIVEN} {TITLE}(CHD)` | Tag one passenger (in a multi-name entry) as a child fare — still a fully named, seat-occupying passenger, just priced at a discount off the adult base fare |
| `-{N}TBA/TBA` | Add `N` identical group-placeholder passengers in one entry (`N` &gt; 1) |
| `3DEPS` | Record a group deposit received (required to save a 10+ name PNR) |
| `3DOCS/{TYPE}/{CTY}/{NUM}/{NATL}/{DOB}/{SEX}/{EXP}/{SURNAME}/{GIVEN}[-{N}.1]` | Add a travel document (APIS) for a passenger, or for their infant |

**Terminology**
- **Name field** — the passenger name(s) on the PNR; required before pricing
- **Lap infant** — an infant traveling on an adult's lap rather than in their own seat; doesn't count against the party size/seats-sold limit
- **Child fare** — a fully named, seat-occupying passenger (unlike a lap infant), priced at a discount off the adult base fare and tagged with a `(CHD)` suffix
- **DOB format** — `DDMONYY`, e.g. `12JAN26`
- **Group** — a PNR with 10 or more passengers; typically built with `TBA/TBA` placeholder names finalized closer to departure, and requires a deposit (`3DEPS`) on file before it can be saved
- **APIS** (Advance Passenger Information) — passport/nationality/date-of-birth data governments require for international travel, tied to a specific passenger by number — or, for an infant, by `{PAX#}.{INFANT#}` (Sabre-style decimal notation, since an infant has no name-field entry of its own)

### 6. Special service requests / other service info

| Command | Does |
|---|---|
| `3{SSRCODE}[-{PAX#}][/{TEXT}]` | Add a special service request |
| `3OSI{AL}{TEXT}` | Add other-service-info free text to a carrier |
| `FF{AL}{NUMBER}[/{AL2}][-{N}.1]` | Add a frequent flyer number, optionally with a partner airline, optionally tied to a passenger |
| `5{TEXT}` | Add a general remark (agency-internal, not sent to the carrier) |

**Terminology**
- **SSR** (Special Service Request) — a coded request to the airline: meals, wheelchair assistance, unaccompanied minor, extra baggage, a group deposit (`DEPS`), etc.
- **OSI** (Other Service Info) — free-text information sent to a carrier that isn't a coded SSR
- **FQTV** — frequent flyer number, stored as a special kind of SSR; can be tied to a specific passenger with `-N.1` (like a regular SSR), and can name a partner airline (`/BA`)
- **General remark** — an agency-internal note on the PNR, distinct from OSI (which the carrier sees)

### 7. Seat selection

| Command | Does |
|---|---|
| `4G{N}*` | Display the seat map for segment `N` |
| `4G{N}/{SEAT}[-{N}.1]` | Assign a seat on segment `N`, optionally tied to a passenger |
| `4G{N}/W`, `4G{N}/A` | Assign the first open window / aisle seat |
| `4GX{N}/{SEAT}`, `4GXALL` | Cancel a seat / every seat |

**Terminology**
- **Seat map** — the row/column grid of open (`.`) and occupied (`X`) seats for a segment
- **Seat/passenger attribution** — which specific passenger a seat assignment belongs to; optional and auto-assumed for a solo passenger, required once there's more than one name on the PNR. Matters for `D` (divide): only an attributed seat can follow its passenger into a new PNR

### 8. Price the itinerary

| Command | Does |
|---|---|
| `WP` | Price the itinerary (shown, not saved) |
| `WPRQ` | Price the itinerary and save the quote as PQ1 (needed for ticketing) |
| `WPNCS` | Price at the lowest fare, regardless of seat availability (informational only) |
| `*PQS` / `*PQ1` | Display the stored price quote |
| `WP*BAG` | Display the baggage allowance for the priced itinerary |
| `WPAC*{CODE}`, `WPNC` | Price using an account/corporate code / without a negotiated fare |

**Terminology**
- **Fare quote** — the stored pricing result on the PNR; required before ticketing, and cleared automatically if the itinerary changes afterward
- **Fare basis** — the short code summarizing the fare's class and trip type (e.g. `YOW` = Y class, one-way)
- **Trip type** — the itinerary's shape, printed alongside the fare basis and on every PNR display once a segment is sold: **one way** (a single segment), **round trip** (out and back on the same city pair), **circle trip** (multiple stops that return to the origin), or **open jaw** (the return leg starts or ends at a different city than the outbound)
- **Base fare** — the pre-tax fare amount
- **Taxes/fees** — the itemized government and carrier charges added on top of the base fare
- **Fare rules** — the change fee, refundability, and advance-purchase requirement shown with every fare quote, keyed off the itinerary's class
- **Baggage allowance** — the number of free checked bags shown with every fare quote, keyed off the itinerary's class (higher classes get more; the lowest discount economy class gets none)
- **Account/corporate code** — a code (`WPAC*{CODE}`) that unlocks a discounted fare

### 9. Add contact &amp; booking info

| Command | Does |
|---|---|
| `9{NUMBER}-{LOC}` | Add a phone number |
| `9/{CTY}{NUMBER}-{LOC}` | Add a phone number, out-of-area (with city code) |
| `6{TEXT}` | Add "received from" |

**Terminology**
- **Phone field** — the contact number(s) on the PNR; required before end transaction
- **Location code** — the phone type suffix (`A`=Agency, `H`=Home, `B`=Business, `C`/`M`=Cell, `F`=Fax, `HTL`=Hotel)
- **Received From (RF)** — who requested the booking; required before end transaction, same as a phone field

### 10. Ticketing arrangement

| Command | Does |
|---|---|
| `7TAW/` | Ticketing at will (no deadline) |
| `7TAW{DD}{MON}/{HHMM}` | Ticketing at will, queued to a date/time |
| `7TAX{DD}{MON}/{HHMM}` | Ticketing time limit |

**Terminology**
- **Ticketing arrangement** — the deadline (or lack of one) by which the PNR must be ticketed; not the same as ticketing itself. In this trainer it also stands in for a group's names-finalization deadline.
- **Ticket at will** — no fixed ticketing deadline
- **Time limit** — a fixed date/time by which the PNR must be ticketed or it's expected to cancel
- **Form of payment (FOP)** — how the ticket will be paid for; required before end transaction. Card numbers are masked to the last 4 digits once stored

### 11. End transaction

| Command | Does |
|---|---|
| `ER` | End transaction, redisplay the saved PNR |
| `ET` | End transaction, clear the work area for a new booking |
| `I` | Ignore the PNR (discard unsaved work) |

**Terminology**
- **RLOC** (Record Locator) — the 6-character confirmation code assigned the first time a PNR is end-transacted
- **End transaction** — saving the PNR; requires a segment, a name, a fare quote, a phone, a received-from, a form of payment, and a ticketing arrangement all on file (plus a deposit on file for a 10+ name group)

### 12. Ticket issuance

| Command | Does |
|---|---|
| `W‡PQ1‡FCASH` | Issue ticket number(s) |
| `WV` | Void issued ticket(s) — same-day, no penalty; the fare quote stays on file |
| `WFRATR1/REF` | Refund issued ticket(s) — blocked for a nonrefundable fare basis |
| `WFR{TICKET#}` | Exchange an issued ticket after a fare/itinerary change |

**Terminology**
- **Validating carrier** — the airline whose numeric code prefixes the issued ticket number(s); taken from the first segment
- **Ticketing vs. ticketing arrangement** — the arrangement (`7TAW`/`7TAX`) only sets a deadline; `W‡PQ1‡FCASH` is the entry that actually issues ticket numbers, and requires the PNR to already be saved (has an RLOC)
- **Void** — a same-day ticket reversal with no penalty; unlike a refund, the fare quote and ticketing arrangement stay valid, so `W‡PQ1‡FCASH` can reissue immediately
- **Refund** — cancelling issued ticket(s) and voiding the fare quote with them; blocked outright if the fare basis isn't refundable
- **Exchange** — applying an already-issued ticket's value toward a newly re-priced itinerary, showing either an additional collection (ADCOLL) or a non-refundable residual, then reissuing a new ticket number

### 13. Documents

| Command | Does |
|---|---|
| `EM` | End transaction, generate an itinerary document (no fare/payment) |
| `EMI` | End transaction, generate an invoice document (adds fare summary, form of payment, ticket numbers if issued) |
| `EMT` | End transaction, generate an e-ticket notification document |

**Terminology**
- **Itinerary/invoice document** — a customer-facing formatted document (a printable page/PDF that opens in a new tab), distinct from the PNR display an agent sees — `EM`/`EMI`/`EMT` are end-transaction entries like `ER`/`ET`, requiring the same completeness, and clear the work area on success

### 14. Retrieve &amp; review

| Command | Does |
|---|---|
| `*A`, `*R` or `*` | Redisplay the current PNR |
| `*H` | Show the PNR's chronological activity history |
| `*{LOCATOR}` | Retrieve a saved PNR by its record locator |
| `*I` / `*N` / `*P` / `*T` | Display only: itinerary / names / contact (phone+email) / ticketing |
| `*PE` / `*FF` / `*PQS` / `*B` | Display only: email / frequent flyer / price quote / seating |
| `-{N}¤{SURNAME}/{GIVEN} {TITLE}` | Change name line `N` in place |
| `9{N}¤{NUMBER}-{LOC}` | Change phone line `N` in place |
| `PE{N}¤{ADDRESS}` | Change email line `N` in place |
| `5{N}¤{TEXT}` | Change general remark line `N` in place |
| `6¤{TEXT}` | Change the received-from field in place (no line number - only one exists) |

**Terminology**
- **Activity log / PNR history** — the timestamped, sine-stamped record of every action taken on a PNR, viewed with `*H`, separate from the record-locator lookup done with `*{LOCATOR}`
- **Partial display** — a `*`-prefixed view showing only one category of PNR element instead of the whole thing; element numbers are the same absolute numbers a full `*R` would show, so `X{N}` still cancels correctly against them
- **Change key** — `¤` (or `~` as an ASCII fallback) edits one line of a field in place, addressed by that field's own prefix plus a line number scoped to that field type (e.g. "phone line 2"), never a PNR-wide element number. Limited to fields with no effect elsewhere in the PNR (name, phone, email, general remark, received-from); every other field type is edited by cancelling (`X{N}`) and re-adding
- **Command chaining** — `‡` separates several commands typed on one line, each running in order as if entered separately (e.g. `SI‡115AUGDFWORD`)

### 15. Divide a PNR

| Command | Does |
|---|---|
| `D{N}` | Divide passenger `N` out of the PNR into a new, separately-locatored PNR |
| `D{N}/{M}` | Divide multiple passengers out at once |

**Terminology**
- **Divide** — splitting one or more passengers out of a PNR into a brand-new PNR; the itinerary and contact/ticketing details are copied to both, but each needs its own fresh fare quote (and reissue, if already ticketed) afterward since the party size changed on both sides — each side prices for its own remaining/moved headcount, not the original combined party. A passenger's own seat assignment (if tied to them — see step 8) moves with them; an unattributed seat assignment is dropped from both sides

### 16. Queues

| Command | Does |
|---|---|
| `QP/{N}` | Place the saved PNR on queue `N`; clears the work area |
| `QC/` | Show a count of PNRs on every non-empty queue |
| `QC/{N}` | Show the count of PNRs on queue `N` specifically |
| `Q/{N}` | Retrieve the next (first-in) PNR off queue `N` into the work area |

**Terminology**
- **Queue** — a numbered bucket of PNRs awaiting follow-up work; the backbone of real-world agent workflow, distinct from `*{LOCATOR}` retrieval which requires already knowing the exact record locator
- **Queue count** — how many PNRs are currently sitting on a given queue, shown by `QC/`
- **Working a queue** — repeatedly entering `Q/{N}` to pull PNRs off a queue one at a time, in the order they were placed there
- **Schedule change** — an airline-side change to a booked segment's time, discovered automatically: it auto-queues the PNR to queue **1** and shows a note on its next redisplay until re-priced
- **Flight cancellation** — the airline drops a booked, confirmed (`HK`) flight entirely; the segment's status flips to `UN` and the PNR auto-queues to queue **2**. Unlike a schedule change, `WP` refuses to re-price while the dead segment is still on file — cancel it with `X{n}` and sell a replacement first
- **Waitlist clearing** — a waitlisted (`HL`) segment clearing to confirmed (`HK`), discovered the same way via queue **18** — no re-pricing needed, since the fare and flight are unchanged
