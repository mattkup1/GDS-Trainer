# Special Keys Guide

GDS Trainer uses a few non-alphanumeric characters as control keys, the same way a real GDS terminal does — each one changes how the rest of an entry is read, rather than being part of the data itself. This guide covers exactly what each one does here, (most US keyboards have no dedicated key for `‡`/`¥`/`¤`).

Type `HELP` at any time for a condensed version of this same reference.

---

## Quick reference

| Key | Name | Fallback | Does |
|---|---|---|---|
| `*` | Display key | — | Retrieves or displays PNR data |
| `‡` | Cross of Lorraine | `/` for an airline filter, `+` for a `1R` date shift | Separates a qualifier from an entry (airline filter, `1R` date shift, `W‡PQ1‡F…` ticketing, `PE‡…‡` email, `FQ…‡B{class}`), and also chains several commands on one line |
| `¥` | Same key as `‡` | — | Accepted anywhere `‡` is; many fonts and keyboards show the Cross of Lorraine as `¥` |
| `¤` | Change key | `~` | Edits one line of a field in place |

In real Sabre the Cross of Lorraine is one key with one job: it separates the parts of an entry. This simulator follows that. Whether `‡` is a qualifier or a chain break depends on the entry in front of it: if the whole line is one valid qualified entry (`115AUGDFWORD‡AA`, `W‡PQ1‡FCASH`), it runs as one command; otherwise each piece runs as its own command in order (`SI‡115AUGDFWORD`).

None of these keys are ever valid as ordinary data (a name, a remark, a phone number), so there is no ambiguity with free text.

---

## Typing the real characters

Where a key has an ASCII fallback you never *have* to type the real character — but if you want to, same as a real GDS terminal's own keymap would let you, here's how.

**Browser edition — in-app shortcuts.** Press the combo with the cursor in the command line; it inserts the real character right there, same as typing any other key:

| Press | Inserts |
|---|---|
| `Ctrl` + `\` | `‡` |
| `Ctrl` + `[` | `¥` |
| `Ctrl` + `]` | `¤` |

**OS-level input.** These work in *any* text field on your system, not just this app:

- **Windows** — hold `Alt` and type the code on the numeric keypad: `0135` for `‡`, `0165` for `¥`, `0164` for `¤`.
- **Mac** — `Option+Y` types `¥` directly; for `¤` and `‡`, press `Control+Command+Space` to open Character Viewer and search by name ("currency sign," "double dagger").
- **Any platform** — copy the character straight out of this guide, or out of `HELP`'s own output, and paste it in.

---

## `*` — Display key

Retrieves or displays something — never mutates the PNR by itself.

```
*R / *A     Redisplay the current PNR
*H          Display the PNR's chronological activity history
*ABC123     Retrieve a saved PNR by its record locator
```

Partial displays show just one category of PNR element instead of the whole thing — same absolute element numbers a full `*R` would show, so `X{N}` cancellation still works against them directly:

```
*I    Itinerary (segments) only
*N    Names only
*P    Contact fields only (phone + email)
*T    Ticketing only (arrangement + issued tickets)
*PE   Email only
*FF   Frequent flyer numbers only
*PQS  Price quote only
*B    Seats on file (WP*BAG shows the baggage allowance)
```

---

## `‡` — Cross of Lorraine (qualifier and chain key)

**Qualifiers.** Separates an optional qualifier from the entry it modifies:

```
115AUGDFWORD‡AA          Availability, American Airlines only
115AUGDFWORD11A‡AA       Departing at/after 11AM, American Airlines only
1R‡7                     Return availability, 7 days after the outbound date
FQDFWORD‡BY              Fare rules for booking class Y
W‡PQ1‡FCASH              Ticket price quote 1, paying cash
W‡PQ1‡F*VI4111111111111111/0927    ...paying by Visa
PE‡JSMITH@EXAMPLE.COM‡   Add a contact email
```

`/` is the ASCII fallback for the airline filter (`115AUGDFWORD/AA` works the same), and `+` for the `1R` date shift (`1R+7`). `¥` is accepted anywhere `‡` is.

**Chaining.** Any line that isn't a single qualified entry is split on `‡` and each piece runs in order, exactly as if typed and entered on its own, including its own signed-in check:

```
SI‡115AUGDFWORD                     Sign in, then search availability, in one line
115AUGDFWORD‡01Y1‡-SMITH/JOHN MR    Search, sell, and add a name in one line
```

There is deliberately no ASCII fallback for chaining, because a delimiter has to be a character that never shows up in free text. `;` could silently mis-split a remark or OSI note.

---

## `¤` — Change key

Edits one line of a field in place, instead of cancelling (`X{N}`) and re-adding it. Addressed by that field's **own prefix character** plus a line number **scoped to that specific field type** — e.g. `92¤...` means "phone line 2," the 2nd phone on file, not a PNR-wide element number (`X{N}`'s numbering is a different, global scheme that spans every kind of element on the PNR; the change key's numbering only counts within one field type).

```
-1¤SMITH/JANE MRS        Change name line 1
92¤214555-9999-A         Change phone line 2
PE1¤NEW@EXAMPLE.COM      Change email line 1
51¤UPDATED REMARK TEXT   Change general remark line 1
6¤NEW RECEIVED FROM      Change received-from (no line number - only one exists)
```

`~` is the ASCII fallback for `¤` — `92~214555-9999-A` works exactly the same as `92¤214555-9999-A`.

Limited to the five fields above — name, phone, email, general remark, received-from — since those are the only fields with no effect elsewhere in the PNR. Every other field type (a segment, a seat, an SSR, etc.) is still edited by cancelling (`X{N}`) and re-adding, since those carry effects (pricing, passenger-index attribution) an in-place text swap can't safely redo.

---

## Related

- [`HOW-TO-BOOK-A-FLIGHT.md`](HOW-TO-BOOK-A-FLIGHT.md) — the full step-by-step booking walkthrough
- Type `HELP` in either edition for the complete command reference, including a condensed version of this guide
