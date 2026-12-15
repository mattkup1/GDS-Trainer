/* GDS Trainer — quiz question bank.
 *
 * Every entry is a function that returns one question, so templated entries
 * (routes, dates, names, seat counts...) come out different on every run.
 * Questions are one of:
 *   { type:'command', level, prompt, check, canonical, explain }
 *       check: RegExp or function(normalizedUpperCaseInput) -> boolean
 *   { type:'mc', level, prompt, correct, wrong:[3 strings], explain }
 *       options are shuffled when a quiz is built
 * level: 1 = Foundations, 2 = Working agent, 3 = Expert
 *
 * Every fact here is checked against spec/ and web/script.js. When the
 * simulator's behavior changes, change the matching question.
 */
(function(root){
  'use strict';

  const pick = a => a[Math.floor(Math.random() * a.length)];
  const int = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));
  const pad2 = n => String(n).padStart(2, '0');
  const esc = s => s.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');
  const exact = s => new RegExp('^' + esc(s) + '$');
  const T = (level, prompt, check, canonical, explain) => ({ type:'command', level, prompt, check, canonical, explain });
  const M = (level, prompt, correct, wrong, explain) => ({ type:'mc', level, prompt, correct, wrong, explain });

  const ROUTES = [
    ['DFW', 'Dallas/Ft. Worth', 'ORD', "Chicago O'Hare"],
    ['JFK', 'New York JFK', 'LAX', 'Los Angeles'],
    ['ATL', 'Atlanta', 'MIA', 'Miami'],
    ['DEN', 'Denver', 'SEA', 'Seattle'],
    ['BOS', 'Boston', 'ORD', "Chicago O'Hare"],
    ['SFO', 'San Francisco', 'DEN', 'Denver'],
    ['MSP', 'Minneapolis', 'DFW', 'Dallas/Ft. Worth'],
    ['LAX', 'Los Angeles', 'LAS', 'Las Vegas']
  ];
  const MONTHS = [['AUG','August'], ['SEP','September'], ['OCT','October'], ['NOV','November'], ['DEC','December']];
  const NAMES = [
    ['GARCIA','MARIA','MRS'], ['SMITH','JOHN','MR'], ['CHEN','LI','MS'], ['OKAFOR','ADA','MS'],
    ['PATEL','RAJ','MR'], ['NOVAK','PETRA','MRS'], ['SILVA','CARLOS','MR'], ['BROWN','TAYLOR','MS']
  ];
  const TITLE_WORD = { MR:'Mr.', MRS:'Mrs.', MS:'Ms.' };
  const route = () => pick(ROUTES);
  const dateParts = () => { const d = int(1, 28), m = pick(MONTHS); return { d, mon: m[0], monName: m[1] }; };
  const fullName = n => `${n[0]}/${n[1]} ${n[2]}`;

  const bank = [];
  const add = (...fns) => fns.forEach(f => bank.push(f));

  /* ======================================================================
     LEVEL 1 — FOUNDATIONS
     ====================================================================== */
  add(
    () => T(1, "You've just opened the terminal. Sign in with the simulator's default sine and PCC. No arguments.",
      exact('SI'), 'SI',
      "SI with no arguments signs you in under the default sine (9TAA) and PCC (DFW1). SI{sine}/{pcc}, such as SI1234AA/DFW1, signs in under specific credentials instead."),

    () => T(1, "Your shift is over. Sign out of the terminal.",
      exact('SO'), 'SO',
      "SO signs you out. Anything unsaved in the work area is not kept, so end the transaction (ER or ET) first if you want to keep it."),

    () => { const r = route(), p = dateParts();
      return T(1, `A customer wants to see flights from <b>${r[1]} (${r[0]})</b> to <b>${r[3]} (${r[2]})</b> on <b>${p.monName} ${p.d}</b>. Pull the availability display.`,
        new RegExp(`^10?${p.d}${p.mon}${r[0]}${r[2]}$`), `1${pad2(p.d)}${p.mon}${r[0]}${r[2]}`,
        "1{DD}{MON}{ORIG}{DEST} pulls availability for a city pair on a date. Availability always starts with the digit 1 - an entry that starts with A is rejected with INVALID ACTION CODE."); },

    () => { const l = int(1, 6), c = pick(['Y','M','B']), s = int(1, 4);
      return T(1, `An availability display is on screen. Sell <b>${s} seat${s > 1 ? 's' : ''}</b> in <b>${c} class</b> on <b>line ${l}</b>.`,
        exact(`0${l}${c}${s}`), `0${l}${c}${s}`,
        "0{LINE}{CLASS}{SEATS} sells straight off the last availability display. Read it left to right: 0 (sell), the line, the booking class, then the number of seats."); },

    () => { const n = pick(NAMES);
      return T(1, `Add a passenger name to the PNR: <b>${n[1][0] + n[1].slice(1).toLowerCase()} ${n[0][0] + n[0].slice(1).toLowerCase()}</b> (${TITLE_WORD[n[2]]}).`,
        exact('-' + fullName(n)), '-' + fullName(n),
        "-{SURNAME}/{GIVEN} {TITLE}: surname first, a slash, the given name, then the title."); },

    () => T(1, "The PNR has a segment and a name on file. Price the itinerary <b>and save the quote</b> so it can be ticketed later.",
      exact('WPRQ'), 'WPRQ',
      "WP prices the itinerary; WPRQ prices it and saves the quote as PQ1 in one entry. Ticketing works from a saved price quote."),

    () => T(1, "Everything is on the PNR and you're happy with it. Save it and <b>keep the PNR on screen</b>.",
      exact('ER'), 'ER',
      "ER ends the transaction: it saves the PNR (assigning a record locator the first time) and redisplays it."),

    () => T(1, "Save the PNR and <b>clear the work area</b> so you can start the next booking.",
      exact('ET'), 'ET',
      "ET saves exactly as ER does, then clears the work area. ER keeps the PNR displayed, ET moves on."),

    () => T(1, "Redisplay the PNR you're currently working on.",
      /^\*R?$/, '*R',
      "*R (or just *) shows the whole current PNR. The partial displays, such as *I, *N and *T, show one slice of it."),

    () => { const a = pick([['ORD',"Chicago O'Hare"], ['LHR','London Heathrow'], ['NRT','Tokyo Narita'], ['CDG','Paris Charles de Gaulle'], ['SYD','Sydney']]);
      return T(1, `You see the code <b>${a[0]}</b> on a display and want to know which airport it is. Decode it.`,
        exact('W/*' + a[0]), 'W/*' + a[0],
        "W/*{CODE} decodes a three-letter airport or city code. To go the other way, from a name to a code, use W/-CC{CITY} or W/-AP{AIRPORT}."); },

    () => { const f = pick([['FCASH','cash'], ['FCHECK','check']]);
      return T(1, `The PNR has a saved price quote (PQ1). Ticket it, paying by <b>${f[1]}</b>.`,
        new RegExp(`^W[‡¥]PQ1[‡¥]${f[0]}$`), `W‡PQ1‡${f[0]}`,
        "W‡PQ1‡{FOP} tickets price quote 1 and carries the form of payment in the same entry. There is no separate form-of-payment entry before ticketing."); },

    () => { const n = int(1, 3);
      return T(1, `You want to look at the seat map for <b>segment ${n}</b> of the itinerary.`,
        exact(`4G${n}*`), `4G${n}*`,
        "4G{N}* displays the seat map for itinerary segment N. 4G{N}/{SEAT} assigns a seat."); },

    () => T(1, "The PNR is saved and its price quote is stored as PQ1. The customer pays by cash. <b>Issue the ticket.</b>",
      /^W[‡¥]PQ1[‡¥]FCASH$/, 'W‡PQ1‡FCASH',
      "W‡PQ1‡FCASH issues the ticket numbers. It is separate from the 7TAW ticketing arrangement, which only records a deadline."),

    () => { const s = pick(['JSMITH','AGENT1','MKELLER','RPATEL']);
      return T(1, `Record who asked for this booking: the received-from name is <b>${s}</b>.`,
        exact('6' + s), '6' + s,
        "6{TEXT} sets the received-from field, which is required before a PNR can be saved."); },

    () => T(1, "You've been editing a PNR and want to throw away everything unsaved. Which entry?",
      exact('I'), 'I',
      "I (ignore) discards unsaved work in the work area. A previously saved copy of the PNR is not touched. IR ignores and redisplays the saved copy.")
  );

  add(
    () => M(1, "What is the difference between <code>ER</code> and <code>ET</code>?",
      "Both save the PNR. ER leaves it displayed, ET clears the work area for the next booking.",
      ["ER saves the PNR and ET discards it.",
       "ET issues the ticket and ER only saves.",
       "ER ends the session and ET ends only the current entry."],
      "Both end the transaction and save. They differ only in what happens afterwards: ER redisplays the PNR, ET clears the work area. Both behaviors matter for training."),

    () => M(1, "You added a segment and a name, then regretted it. Nothing has been saved. Which entry throws it all away?",
      "I",
      ["XI", "SO", "ET"],
      "I discards unsaved work. XI cancels the itinerary, which is itself an edit you'd still have to save. ET would save it, and SO signs you out."),

    () => M(1, "A new PNR displays <code>RLOC: (NOT SAVED - END TRANSACT TO STORE)</code>. What does that mean?",
      "It has no record locator yet. The first ER or ET saves it and assigns one.",
      ["The fare quote has expired.",
       "Another agent is working on this PNR.",
       "The PNR was saved but the airline has not confirmed it."],
      "A record locator is only generated when the PNR is first saved with ER or ET. Until then the PNR only exists in your work area."),

    () => M(1, "Which of these is <b>not</b> required to save (ER or ET) a brand-new PNR?",
      "A fare quote",
      ["A phone number", "A received-from entry", "A ticketing arrangement"],
      "A PNR needs the P.R.I.N.T. elements to save: Phone, Received-from, Itinerary, Name and Ticket arrangement. A fare quote and a form of payment are only needed later, when you ticket."),

    () => M(1, "What does the P.R.I.N.T. memory aid stand for?",
      "Phone, Received-from, Itinerary, Name, Ticketing arrangement",
      ["Price, Record locator, Itinerary, Name, Ticket number", "Phone, Remarks, Itinerary, Name, Time limit", "Passenger, Route, Inventory, Name, Tax"],
      "These are the five elements a PNR must have before it can be saved. The simulator's completeness check is exactly this list."),

    () => M(1, "A PNR has a segment and a name, and nothing else. You enter <code>ER</code>. Which problem is reported first?",
      "The missing phone number",
      ["The missing fare quote", "The missing itinerary segment", "The missing form of payment"],
      "Completeness is checked in a fixed order: segment, name, phone, received-from, ticketing arrangement. The segment and name are present, so the phone is the first thing missing."),

    () => M(1, "What does <code>7TAW/</code> do?",
      "It records a ticketing arrangement (at will). It does not issue a ticket.",
      ["It issues the ticket immediately.", "It holds the seat for 7 days.", "It voids the ticket issued today."],
      "7TAW and 7TAX only set a deadline. W‡PQ1‡{FOP} is the entry that actually issues ticket numbers."),

    () => M(1, "You type <code>A15AUGDFWORD</code> to see flights. What does the system answer?",
      "INVALID ACTION CODE. Availability starts with the digit 1: 115AUGDFWORD.",
      ["It shows the same availability as 115AUGDFWORD.", "It shows a seven-day schedule.", "It sells a seat on the first flight."],
      "Real Sabre has no A availability entry; the display entry starts with 1. The schedule entry uses S, and sells begin with 0."),

    () => M(1, "A segment displays <code>HL1</code> instead of <code>HK1</code>. What does that tell you?",
      "The seat is waitlisted rather than confirmed.",
      ["The seat is held for one hour.", "The segment was cancelled by the airline.", "The ticket has been issued."],
      "HK is a confirmed segment, HL is a waitlist request. Selling a class that shows 0 seats creates a waitlist request instead of being blocked."),

    () => M(1, "Which code is used for a <b>MasterCard</b> in the form of payment entry?",
      "CA",
      ["MC", "MA", "MS"],
      "Card types are VI (Visa), CA (MasterCard), AX (American Express), DC (Diners Club), DS (Discover) and JC (JCB)."),

    () => M(1, "You only know the city name, Chicago, and need its airport codes. Which entry helps?",
      "W/-CCCHICAGO",
      ["W/*CHICAGO", "ACHICAGO", "FQCHICAGO"],
      "W/-CC{CITY} encodes a city name into its code (W/-AP does the same for an airport name). W/*{CODE} goes the other way and decodes a three-letter code."),

    () => M(1, "Which of these is a correctly formatted name entry?",
      "-SMITH/JOHN MR",
      ["-JOHN SMITH MR", "-SMITH,JOHN MR", "-SMITH JOHN/MR"],
      "Names are entered surname first, then a slash, then the given name, then the title: -{SURNAME}/{GIVEN} {TITLE}."),

    () => M(1, "What does the entry <code>04Y1</code> do, read left to right?",
      "Sells (0) line 4 in class Y for 1 seat.",
      ["Sells 4 seats in class Y on line 1.", "Sells 1 seat in class 4 on line Y.", "Sells line 0 for 4 seats in class Y."],
      "0{LINE}{CLASS}{SEATS}: the leading 0 means sell, then the availability line number, the booking class and the seat count."),

    () => M(1, "A ticket number looks like <code>006-1219098970</code>. What is the three-digit prefix?",
      "The airline numeric code of the validating carrier",
      ["The number of passengers on the ticket", "The agent's sine", "The first three letters of the record locator"],
      "Ticket numbers begin with the validating carrier's IATA numeric code. In this simulator the validating carrier is the carrier of the first segment."),

    () => M(1, "In this simulator, are the flights and fares real?",
      "No. They are generated from a seeded random generator, so the same route and date always give the same flights.",
      ["Yes, they come from a live airline feed.", "They are real but cached once a day.", "They change every time you search."],
      "Everything is synthetic and deterministic. Searching 115AUGDFWORD twice gives the identical display, and nothing leaves your machine."),

    () => M(1, "Which booking class carries the <b>highest</b> fare in this simulator?",
      "F",
      ["Y", "B", "M"],
      "Fare multipliers run F (5.5), J, C, Y, B and M (1.0). M is the cheapest and most restricted class, F the most expensive and most flexible."),

    () => M(1, "What does <code>*H</code> show?",
      "A chronological log of what has been done to the PNR",
      ["Only the hotel segments", "The help screen", "The PNR's price history by day"],
      "*H is the PNR activity history: timestamped, sine-stamped actions such as sells, names, pricing and saves. *R shows the PNR as it is now."),

    () => M(1, "An availability display shows an arrival time of <code>1206A+1</code>. What does the +1 mean?",
      "The flight lands on the next calendar day.",
      ["It is the first of two arrival times.", "One hour was added for the time zone.", "The flight has one stop."],
      "A +N suffix marks an arrival that falls N calendar days after departure, as on a red-eye or a long-haul flight.")
  );

  /* ======================================================================
     LEVEL 2 — WORKING AGENT
     ====================================================================== */
  add(
    () => T(2, "The customer will ticket whenever they like before departure. Add a ticketing arrangement that sets <b>no deadline</b>.",
      /^7TAW\/?$/, '7TAW/',
      "7TAW/ is the open, at-will ticketing arrangement. It only records the arrangement; W‡PQ1‡{FOP} issues the tickets."),

    () => { const d = int(10, 28), h = pick([['1800','6:00 PM'], ['1200','noon'], ['0900','9:00 AM']]);
      return T(2, `The customer must ticket by <b>${d} AUG at ${h[1]}</b>. Add the ticketing <b>time limit</b>.`,
        exact(`7TAX${d}AUG/${h[0]}`), `7TAX${d}AUG/${h[0]}`,
        "7TAX{DD}{MON}/{HHMM} is a hard ticketing time limit. It always needs a date and a time, so 7TAX/ on its own is invalid, unlike 7TAW/."); },

    () => { const c = pick([['ACME01','ACME Corp'], ['GLOBEX1','Globex Industries']]);
      return T(2, `The PNR is ready to price. The customer works for <b>${c[1]}</b>, whose negotiated fare code is <b>${c[0]}</b>. Price the itinerary with that code.`,
        exact('WPAC*' + c[0]), 'WPAC*' + c[0],
        "WPAC*{CODE} applies an account code while pricing. This simulator knows ACME01 (10% off) and GLOBEX1 (15% off), and rejects any other code."); },

    () => { const m = pick([['KSML','a kosher meal'], ['VGML','a vegetarian meal'], ['DBML','a diabetic meal'], ['MOML','a Muslim meal'], ['BBML','a baby meal'], ['CHML','a child meal']]), p = int(1, 3);
      return T(2, `Passenger <b>${p}</b> needs <b>${m[1]}</b>. Add the special service request for that passenger.`,
        exact(`3${m[0]}-${p}.1`), `3${m[0]}-${p}.1`,
        "3{CODE}-{N}.1 adds a special service request for one passenger. Meal codes are four letters, such as VGML, KSML, DBML, MOML, BBML and CHML."); },

    () => { const w = pick([
        ['WCHR','can walk to and from their seat but needs help getting to the gate'],
        ['WCHS','can manage the seat but must be carried a short distance, such as up or down steps'],
        ['WCHC','is immobile and has to be carried to the seat']]);
      return T(2, `Passenger 1 ${w[1]}. Add the wheelchair SSR that matches, tied to passenger 1.`,
        exact(`3${w[0]}-1.1`), `3${w[0]}-1.1`,
        "WCHR, WCHS and WCHC describe three different levels of help. Picking the wrong one misstates what the airline has to arrange."); },

    () => { const row = int(5, 40), seat = pick(['A','C','D','F','H','K']), p = int(1, 3);
      return T(2, `The PNR has several passengers and the segment 1 seat map is on screen. Assign seat <b>${row}${seat}</b> on segment 1 to <b>passenger ${p}</b>.`,
        exact(`4G1/${row}${seat}-${p}.1`), `4G1/${row}${seat}-${p}.1`,
        "4G{SEG}/{ROW}{LETTER}-{N}.1. With more than one name on file the passenger number is required. With a single name it is optional because it is unambiguous."); },

    () => { const v = pick([
        { p: "Cancel element <b>5</b> of the displayed PNR.", ok: /^X5$/, c: 'X5' },
        { p: "Cancel elements <b>2 through 4</b> with a single entry.", ok: /^X(2-4|2,3,4)$/, c: 'X2-4' },
        { p: "Cancel elements <b>2 and 6</b> (and nothing between them) with a single entry.", ok: /^X2[,\/]6$/, c: 'X2/6' }]);
      return T(2, v.p, v.ok, v.c,
        "X accepts a single number, a range (X2-4) or a list separated by / (X2/6). The numbers always refer to the most recently displayed PNR, so redisplay with *R if you are not sure."); },

    () => { const c = pick([
        ['VI', 'Visa', '4111111111111111', '1226'],
        ['CA', 'MasterCard', '5555555555554444', '0827'],
        ['AX', 'American Express', '378282246310005', '1125'],
        ['DS', 'Discover', '6011111111111117', '0328']]);
      return T(2, `The customer pays with a <b>${c[1]}</b>, number <b>${c[2]}</b>, expiring <b>${c[3].slice(0,2)}/${c[3].slice(2)}</b> (month/year). Ticket price quote 1 with that card.`,
        new RegExp(`^W[‡¥]PQ1[‡¥]F\\*${c[0]}${c[2]}/${c[3]}$`), `W‡PQ1‡F*${c[0]}${c[2]}/${c[3]}`,
        "F*{TYPE}{NUMBER}/{MMYY} is the credit-card form of payment inside the ticketing entry. The simulator stores only the last four digits of the card, never the full number."); },

    () => { const r = route(), withClass = Math.random() < 0.4, c = pick(['Y','M','J']);
      return T(2, `Without building a PNR, get indicative fares for <b>${r[0]} to ${r[2]}</b>${withClass ? ` and the fare rules for <b>${c} class</b>` : ''}.`,
        new RegExp(`^FQ${r[0]}${r[2]}${withClass ? '[‡¥]B' + c : ''}$`), `FQ${r[0]}${r[2]}${withClass ? '‡B' + c : ''}`,
        "FQ{ORIG}{DEST} is a stand-alone fare shop that needs no itinerary or PNR. Adding ‡B{CLASS} shows that class's rules: change fee, refundability, stay limits and baggage."); },

    () => { const plus = Math.random() < 0.5;
      return plus
        ? T(2, "You just searched the outbound flights. Now show the <b>return</b> flights on the date <b>7 days after</b> the outbound.",
            /^1R[‡¥+]7$/, '1R‡7',
            "1R reverses the city pair of the last availability display. 1R‡{N} moves the date N days after the last search date. ¥ is the same key in some fonts, and + works as an ASCII fallback.")
        : T(2, "You just searched the outbound flights. Now show the <b>return</b> flights on the <b>same date</b> with the city pair reversed.",
            exact('1R'), '1R',
            "1R reverses the city pair of the last availability display, so the return half of a round trip doesn't need the whole entry retyped."); },

    () => { const r = route(), p = dateParts();
      return T(2, `Which day is cheapest? Show the lowest indicative fare per day around <b>${p.monName} ${p.d}</b> for <b>${r[0]} to ${r[2]}</b>.`,
        new RegExp(`^AF0?${p.d}${p.mon}${r[0]}${r[2]}$`), `AF${pad2(p.d)}${p.mon}${r[0]}${r[2]}`,
        "AF{DD}{MON}{ORIG}{DEST} is flexible-date availability: the lowest indicative fare per day across a window of three days either side. It is a lookup only, so you go back to 1 to book."); },

    () => { const r = route(), p = dateParts();
      return T(2, `You want a seven-day <b>schedule</b> (times and equipment only, no booking classes) for <b>${r[0]} to ${r[2]}</b> starting <b>${p.monName} ${p.d}</b>.`,
        new RegExp(`^S0?${p.d}${p.mon}${r[0]}${r[2]}$`), `S${pad2(p.d)}${p.mon}${r[0]}${r[2]}`,
        "S{DD}{MON}{ORIG}{DEST} has the same shape as an availability entry but answers 'what flies this route' across seven days, without classes or seat counts."); },

    () => T(2, "Add the passenger <b>John Smith (Mr.)</b> with a <b>lap infant</b>, <b>Baby Smith</b>, born <b>12 January 2026</b>.",
      exact('-SMITH/JOHN MR(INFSMITH/BABY/12JAN26)'), '-SMITH/JOHN MR(INFSMITH/BABY/12JAN26)',
      "A lap infant rides on an adult's lap, so it is attached to the adult's name with (INF{SURNAME}/{GIVEN}/{DOB}). It takes no seat and carries no fare."),

    () => T(2, "Add <b>Johnny Smith</b> (Mstr.), a <b>child</b> who needs his own seat at a child fare.",
      exact('-SMITH/JOHNNY MSTR(CHD)'), '-SMITH/JOHNNY MSTR(CHD)',
      "(CHD) after the title prices the passenger at the child fare (75% of the adult fare here). Unlike a lap infant, a child is a named passenger who occupies a seat."),

    () => T(2, "Add two passengers with the same surname in <b>one</b> entry: <b>John Smith (Mr.)</b> and <b>Jane Smith (Mrs.)</b>.",
      exact('-2SMITH/JOHN MR/JANE MRS'), '-2SMITH/JOHN MR/JANE MRS',
      "-{N}{SURNAME}/{GIVEN1} {TITLE1}/{GIVEN2} {TITLE2} adds several passengers who share a surname. The leading number is the party size."),

    () => T(2, "Add the contact email <b>jsmith@example.com</b> to the PNR.",
      /^PE[‡¥]JSMITH@EXAMPLE\.COM[‡¥]?$/, 'PE‡JSMITH@EXAMPLE.COM‡',
      "PE‡{ADDRESS}‡ adds an email contact. It is optional, unlike a phone number, which a saved PNR must have. Type == where the address needs an underscore."),

    () => T(2, "Add the other service information for American Airlines: <b>VIP PASSENGER</b>.",
      /^3OSIAA\s*VIP PASSENGER$/, '3OSIAA VIP PASSENGER',
      "3OSI{AL} {TEXT} gives a carrier free-text information. It is not a request for a specific service, which is what an SSR with a four-letter code is."),

    () => { const code = pick(['YASQ3M','K7BN2P','QZ4W8T','R3MD6A']);
      return T(2, `Retrieve the saved PNR with record locator <b>${code}</b>.`,
        exact('*' + code), '*' + code,
        "*{LOCATOR} retrieves a saved PNR by its six-character record locator."); },

    () => { const f = pick([
        ['*I', 'only the <b>itinerary</b> segments'],
        ['*N', 'only the <b>passenger names</b>'],
        ['*T', 'only the <b>ticketing</b> information'],
        ['*PQS', 'only the stored <b>price quote</b>'],
        ['*B', 'only the <b>seat assignments</b>'],
        ['*FF', 'only the <b>frequent flyer</b> numbers'],
        ['*P', 'only the <b>contact</b> fields (phone and email)']]);
      return T(2, `Display ${f[1]} from the PNR, not the whole thing.`,
        exact(f[0]), f[0],
        "The * partial displays each show one slice of the PNR. They keep the real element numbers, so X{N} cancellation still works from them."); },

    () => { const v = pick([
        [/^WV[12]?$/, 'WV1', 'You ticketed this booking <b>earlier today</b> and the customer changed their mind within the same day. <b>Void</b> the first ticket, with no penalty.', "WV{N} voids the ticket on that line. The saved price quote and ticketing arrangement stay on file, so it can be reissued immediately."],
        [/^WFRATR1\/REF$/, 'WFRATR1/REF', "The ticket was issued and the customer wants their money back. Process a <b>refund</b> of the first ticket.", "WFRATR{N}/REF refunds issued tickets. WFRATR{N} alone only displays the refund information. It is blocked for non-refundable fares, deducts any cancellation fee, and clears the fare quote too."]]);
      return T(2, v[2], v[0], v[1], v[3]); },

    () => { const q = pick([
        ['QP/25', 'Place the current PNR on <b>queue 25</b>.', 'QP/{N} places the current (saved) PNR on a queue. Queue 25 is the ticketing follow-up queue.'],
        ['Q/1', 'Retrieve the next PNR from <b>queue 1</b> (schedule changes).', 'Q/{N} pulls the next PNR from a queue. Queue 1 collects PNRs whose flights had a schedule change.'],
        ['QC/', "Show this PCC's <b>queue counts</b>.", 'QC/ lists how many PNRs sit on each queue.']]);
      return T(2, q[1], exact(q[0]), q[0], q[2]); },

    () => { const v = pick([
        ['D2', 'Divide <b>passenger 2</b> out of the PNR into a new, separate PNR.', 'D{N} splits a passenger out into a new, separately-located PNR. Use D{N}/{M} for more than one.'],
        ['D2/3', 'Divide <b>passengers 2 and 3</b> out into one new PNR.', 'D{N}/{M} divides several passengers into a single new PNR.']]);
      return T(2, v[1], exact(v[0]), v[0], v[2]); },

    () => { const d = pick([
        ['EM', 'a customer <b>itinerary</b> document'],
        ['EMI', 'a customer <b>invoice</b> (itinerary plus fare and payment details)'],
        ['EMT', 'an <b>e-ticket</b> notification document']]);
      return T(2, `End the transaction and generate ${d[1]}.`, exact(d[0]), d[0],
        "EM, EMI and EMT end the transaction like ET (same completeness checks, and the work area is cleared) and also produce a document: EM itinerary only, EMI adds the fare and payment, EMT is ticket-focused."); },

    () => { const s = int(1, 3), c1 = pick(['Y','M']), c2 = pick(['Y','B']), l1 = int(1, 3), l2 = int(4, 6);
      return T(2, `Availability shows a connection as two lines: line <b>${l1}</b> (first flight) and line <b>${l2}</b> (second flight). Sell <b>${s} seat${s > 1 ? 's' : ''}</b>, class <b>${c1}</b> on the first line and class <b>${c2}</b> on the second.`,
        exact(`0${s}${c1}${l1}${c2}${l2}`), `0${s}${c1}${l1}${c2}${l2}`,
        "0{SEATS}{CLASS1}{LINE1}{CLASS2}{LINE2} is the connection sell. It only works if the first flight's destination is the second flight's origin and the layover meets minimum connect time."); },

    () => { const r = route(), p = dateParts(), al = pick(['AA','DL','UA']);
      return T(2, `Search <b>${r[0]} to ${r[2]}</b> on <b>${p.monName} ${p.d}</b>, showing only <b>${al}</b> flights. (Use the ‡ key, or / on a plain keyboard.)`,
        new RegExp(`^10?${p.d}${p.mon}${r[0]}${r[2]}[‡¥/]${al}$`), `1${pad2(p.d)}${p.mon}${r[0]}${r[2]}‡${al}`,
        "Availability qualifiers are appended to the entry: a departure time first, then ‡{AIRLINE}. ‡ is the Cross of Lorraine key (some fonts show it as ¥), and / is an ASCII fallback."); },

    () => { const r = route(), p = dateParts(), t = pick(['9A','11A','2P','4P']);
      return T(2, `Search <b>${r[0]} to ${r[2]}</b> on <b>${p.monName} ${p.d}</b>, showing only flights that depart <b>at or after ${t.slice(0, -1)}:00 ${t.slice(-1) === 'A' ? 'AM' : 'PM'}</b>.`,
        new RegExp(`^10?${p.d}${p.mon}${r[0]}${r[2]}${t}$`), `1${pad2(p.d)}${p.mon}${r[0]}${r[2]}${t}`,
        "A trailing {TIME}{A|P}, such as 11A or 2P (or a 24-hour time such as 1100), filters availability to flights departing at or after that time."); },

    () => { const n = pick([['214','555','0182'], ['312','555','0147'], ['617','555','0120']]);
      return T(2, `Add the contact phone <b>${n.join('-')}</b> with location code <b>A</b>.`,
        s => s.startsWith('9') && s.endsWith('-A') && s.slice(1, -2).replace(/-/g, '') === n.join(''),
        `9${n[0]}${n[1]}-${n[2]}-A`,
        "9{NUMBER}-{LOC} adds a phone. The location code goes after the final hyphen (A, H, B, C, M, F or HTL). A saved PNR must have at least one phone."); },

    () => T(2, "The PNR you saved is wrong from top to bottom. <b>Cancel the entire itinerary</b> with one entry.",
      exact('XI'), 'XI',
      "XI cancels every segment at once. For a saved PNR, ER or ET afterwards makes the cancellation permanent.")
  );

  add(
    () => M(2, "A PNR is priced, then you sell another segment. What happens to the fare quote?",
      "It is cleared as stale. You must price and save it again with WPRQ before ticketing.",
      ["It is recalculated automatically.", "It stays valid, because fares don't depend on the itinerary.", "Only the taxes are cleared."],
      "Changing the itinerary makes a stored fare quote out of date, so it is invalidated. If the PNR was already ticketed, the tickets are voided as well."),

    () => M(2, "Which order works for the <b>first</b> ticketing of a new booking?",
      "Build the PNR, ER, WPRQ, then W‡PQ1‡FCASH",
      ["Build the PNR, W‡PQ1‡FCASH, then ER", "WPRQ, W‡PQ1‡FCASH, then build the PNR", "ER, W‡PQ1‡FCASH, then WPRQ"],
      "Ticketing needs a saved PNR (a record locator), a ticketing arrangement and a saved price quote. The form of payment travels inside the ticketing entry itself."),

    () => M(2, "You enter <code>W‡PQ1‡FCASH</code> on a PNR that has a saved quote but has <b>not been end-transacted</b>. What happens?",
      "It is refused until you end the transaction (ER or ET).",
      ["It issues tickets and saves the PNR.", "It issues tickets but shows no locator.", "It queues the PNR for ticketing."],
      "UNABLE TO TICKET - END TRANSACT (ER OR ET) BEFORE TICKETING. Ticketing is deliberately separate from saving."),

    () => M(2, "After <code>WV1</code>, which is true?",
      "The saved price quote and ticketing arrangement are still on file, so it can be reissued right away.",
      ["The PNR is cancelled.", "You must price again before ticketing.", "A refund is owed to the customer."],
      "A void is a same-day reversal, not an itinerary change, so pricing stays valid. A refund (WFRATR{N}/REF) clears the fare quote too."),

    () => M(2, "A passenger holds a <b>Y class</b> ticket and you enter <code>WFRATR1/REF</code>. What happens?",
      "It is blocked, because the Y fare is non-refundable.",
      ["The full fare is refunded.", "The fare is refunded minus the change fee.", "The ticket is voided instead."],
      "Only F and J fares are refundable in this simulator. The refund entry checks the fare rules before refunding anything."),

    () => M(2, "A <b>J class</b> ticket is refundable with a $50 cancellation fee. After <code>WFRATR1/REF</code>, what is refunded?",
      "The fare total minus the $50 cancellation fee",
      ["The full fare total", "Only the taxes", "Nothing, because refunds are never given on J"],
      "Cancellation fee is the one fare-rule field that changes behavior: a refund deducts it, floored at zero, from the refunded total."),

    () => M(2, "How does <code>WV1</code> differ from <code>WFRATR1/REF</code>?",
      "WV leaves the fare quote valid. The refund checks refundability and clears the fare quote.",
      ["WV refunds money, the refund entry does not.", "They are identical but the refund is for groups.", "WV works on any PNR, the refund needs a ticketing arrangement."],
      "Void is a clean reversal and the PNR can be reticketed immediately. Refund is a financial transaction against a refundable fare and the itinerary must be re-priced afterwards."),

    () => M(2, "A passenger is priced in <b>M class</b>. How many free checked bags does the fare include?",
      "None",
      ["One", "Two", "Three"],
      "Free checked bags by class: F 3, J 2, C 2, Y 1, B 1, M 0. M is the deep-discount fare, with no free bag. WP*BAG shows the allowance for a priced PNR."),

    () => M(2, "Which class has the <b>highest change fee</b>?",
      "M ($250)",
      ["F ($0)", "J ($75)", "Y ($150)"],
      "Change fees climb as the fare gets cheaper: F 0, J 75, C 100, Y 150, B 200, M 250."),

    () => M(2, "You hold a 70-minute layover at ORD between JFK-ORD and ORD-LHR. Can you sell it as a connection?",
      "No. A connection that crosses a border needs 90 minutes.",
      ["Yes, 45 minutes is the minimum.", "Yes, any layover over 30 minutes works.", "No. All connections need 120 minutes."],
      "Minimum connect time defaults to 45 minutes when both legs stay in the connecting airport's country and 90 minutes if either leg crosses a border."),

    () => M(2, "You sold a connection with <code>02Y1M2</code>, so segments 2 and 3 are married. You enter <code>X2</code>. What happens?",
      "It is blocked, and you are told to cancel both legs together.",
      ["Only the first leg is cancelled.", "Both legs are cancelled automatically.", "The second leg is converted to a standalone flight."],
      "Married legs are linked: cancelling only some of a married group is refused with UNABLE TO CANCEL - CANCEL BOTH TOGETHER (X2,3)."),

    () => M(2, "You try <code>02Y1M2</code>, but line 1 flies DFW-ORD and line 2 flies DFW-LAX. What happens?",
      "It is rejected, because the first flight's destination must be the second flight's origin.",
      ["It sells both lines as a connection.", "It sells line 1 only.", "It sells line 2 only."],
      "A connection sell validates the pair before changing anything, so a mismatch (or a short layover) never leaves the PNR half sold."),

    () => M(2, "In an availability display, how does a connection appear?",
      "As two separately numbered lines, each with its own city pair",
      ["As one line with a stopover marker", "In a separate connections screen", "As a line marked CNX with both flight numbers"],
      "Like a real GDS, a connection is never a system-bundled line. Each leg is its own ordinary flight, and you sell the pair with the connection entry."),

    () => M(2, "You sell a class that shows <b>0</b> seats left. What happens?",
      "A waitlist request is created, shown as status HL",
      ["The sell is blocked with an error.", "A seat is taken from another class.", "The segment sells as HK with 0 seats."],
      "A class at 0 remaining sells as a waitlist request. Asking for more seats than a class actually has is still blocked."),

    () => M(2, "The PNR has <b>two names</b> and you enter <code>4G1/14A</code> without a passenger number. What happens?",
      "It is refused, and you are asked to specify the passenger number.",
      ["Seat 14A goes to passenger 1.", "Seat 14A goes to every passenger.", "The seat is assigned but left unattributed."],
      "With several names on file, 4G{SEG}/{SEAT}-{N}.1 needs the passenger number. An unattributed seat couldn't follow the right passenger through a later divide."),

    () => M(2, "On a <b>regional jet with a 2-2 layout</b>, you enter <code>4G1/14F</code>. What happens?",
      "It is rejected, because seat letter F doesn't exist on that layout.",
      ["The seat is assigned.", "It is assigned to the nearest seat letter.", "It is rejected because 14 is not a valid row."],
      "Seat letters are checked against the aircraft's own column groups (2-2, 3-3, 3-3-3 and so on), not a fixed A-F."),

    () => M(2, "A child traveling with the (CHD) tag is priced at about what share of the adult fare?",
      "75%, and the child still occupies a seat",
      ["0%, because the child sits on a lap", "50%, and the child shares a seat", "100%, and the child shares a seat"],
      "A child is a named passenger in their own seat at a discounted fare. A lap infant is the free, seatless case."),

    () => M(2, "You sell <code>01Y1</code>, then add two adult names in one entry. What happens?",
      "It is rejected, because the party can't be larger than the seats sold.",
      ["Both names are added, and a second seat is sold.", "Only the first name is added.", "Both names are added, and you must sell a seat later."],
      "The party-size guard stops names exceeding seats. The exception is a lap infant, which needs no seat."),

    () => M(2, "A passenger travels with a lap infant. How many seats do you sell for the adult and infant together?",
      "One",
      ["Two", "None, as the infant travels free", "One, plus one extra for the infant's bassinet"],
      "A lap infant takes no seat and pays no fare, but still gets its own ticket number when ticketed."),

    () => M(2, "A PNR has 2 adults and 1 lap infant. the ticketing entry issues how many tickets?",
      "Three: one per adult and one for the infant",
      ["Two", "One per segment", "One, covering the whole party"],
      "Ticket issuance runs once per named passenger and once per infant."),

    () => M(2, "A passenger wants an <b>extra seat</b> for comfort. What is the correct approach?",
      "Sell two seats with one name on the PNR and add the EXST SSR.",
      ["Sell one seat and add a second name, TBA/TBA.", "Sell one seat and add the XBAG SSR.", "Sell two seats and add a lap infant."],
      "Selling more seats than names is allowed. It is priced for every seat sold, and the SSR (EXST, CBBG or STCR) records why."),

    () => M(2, "What is the difference between an <b>SSR</b> and an <b>OSI</b>?",
      "An SSR is a coded service request using a four-letter code. An OSI is free-text information for a carrier.",
      ["An SSR is for hotels, an OSI is for flights.", "An SSR is internal only, an OSI goes to the airline.", "They are the same thing with different prefixes."],
      "SSRs (3VGML-1.1) ask for a specific, standardized service. OSIs (3OSIAA VIP PASSENGER) just pass on information."),

    () => M(2, "Which of these is <b>agency-internal</b> and not sent to the carrier?",
      "A general remark, entered with 5",
      ["An OSI", "An SSR", "A frequent flyer number"],
      "5{TEXT} adds a general remark for your own agency. OSIs, SSRs and frequent flyer numbers are all transmitted to the airline."),

    () => M(2, "What does <code>115AUGDFWORD‡AA</code> do?",
      "Shows availability limited to American Airlines flights",
      ["Shows availability for two airports named AA", "Sells a seat on AA", "Runs two separate commands"],
      "‡ separates a qualifier from the rest of an availability entry. Because the whole line is one entry, it is not split into two chained commands. / works as a fallback on keyboards without ‡."),

    () => M(2, "What does <code>115AUGDFWORD/N</code> return?",
      "Only non-stop flights, with the connections dropped",
      ["Only flights numbered N", "Flights that depart at night", "The next day's flights"],
      "/N limits availability to non-stop flights; /D limits it to direct flights. The generated connections are removed from the display."),

    () => M(2, "What does <code>115AUGDFWORD11A</code> return?",
      "Flights departing at or after 11:00 AM",
      ["Flights arriving by 11:00 AM", "Only flights on the 11th", "Flights with 11 or more seats"],
      "A trailing {TIME}{A|P} filters on departure time, at or after the time given."),

    () => M(2, "Why can't you sell directly from an <code>AF</code> display?",
      "It is a lookup of indicative fares by day. You choose a date, then search with A to sell.",
      ["It is only for hotels.", "You can. It sells like any display.", "AF displays have no flights in them."],
      "Flexible-date availability shows the lowest indicative fare across seven days, nonstop only, and is not bookable directly."),

    () => M(2, "What does an <code>S</code> schedule display show?",
      "A seven-day window of flights with times and equipment, but no booking classes or seat counts",
      ["Only today's flights, with seat counts", "A thirty-day fare calendar", "Seat maps for every flight"],
      "S has the same shape as an availability entry but answers 'what flies this route' across seven days."),

    () => M(2, "Which of these needs an <b>itinerary segment</b> on the PNR to work?",
      "WP",
      ["FQDFWORD", "W/*ORD", "S15AUGDFWORD"],
      "WP prices what is on the PNR. FQ shops fares by city pair, and W/* and S are plain lookups. None of those needs a PNR."),

    () => M(2, "How do <code>EM</code>, <code>EMI</code> and <code>EMT</code> differ?",
      "EM is an itinerary, EMI adds fare and payment (an invoice), and EMT focuses on the ticket.",
      ["EM saves, EMI issues, EMT voids.", "They produce the same document in different languages.", "EM is for groups, EMI for infants, EMT for transfers."],
      "All three end the transaction like ET (same completeness checks, work area cleared) and generate a document."),

    () => M(2, "You enter <code>WPAC*ZZZ999</code>. What happens?",
      "It is rejected as an unknown corporate code.",
      ["It prices the itinerary and ignores the code.", "It prices with a 10% discount.", "It prices the itinerary and cancels the PNR."],
      "Corporate codes are validated against a fixed list (ACME01 and GLOBEX1 here). An unknown code is refused, and the valid ones are shown."),

    () => M(2, "After ticketing with <code>W‡PQ1‡F*VI4111111111111111/1226</code>, how does the PNR display the card?",
      "Masked to its last four digits",
      ["The full card number", "Only the card type", "Only the expiry date"],
      "The full number is never stored, even in this synthetic training context."),

    () => M(2, "Which of these is <b>not</b> a valid phone location code?",
      "Z",
      ["A", "H", "M"],
      "Valid location codes are A, H, B, C, M, F and HTL."),

    () => M(2, "Which entry adds a frequent flyer number for passenger 1?",
      "FFAA1234567-1.1",
      ["3FQTVAA1234567-1", "9FFAA1234567", "FFLYAA1234567-1"],
      "FF{AIRLINE}{NUMBER} adds a frequent flyer number, with -{N}.1 naming the passenger. An optional /{AIRLINE} names the partner carrier."),

    () => M(2, "A PNR is priced with <code>01Y2</code> (two seats). Compared with <code>01Y1</code>, the fare is...",
      "Doubled, since each seat sold is priced",
      ["The same, because it is one passenger", "Halved", "Unchanged, with a taxes surcharge"],
      "Pricing multiplies the base fare by the number of seats sold on each segment, not by the number of names."),

    () => M(2, "What does <code>NN1</code> mean at the end of <code>0AA100Y15AUGDFWORDNN1</code>?",
      "The booking status requested (NN), then the number of seats (1)",
      ["Two flights, numbered 1 and 1", "No name, 1 night", "NN is the airline and 1 is the flight"],
      "The long sell is 0{AL}{FLT}{CLASS}{DDMON}{ORIG}{DEST}{STATUS}{SEATS}. It lets you sell without an availability display on screen.")
  );

  /* ======================================================================
     LEVEL 3 — EXPERT
     ====================================================================== */
  add(
    () => { const n = pick([['SMITH','JANE','MRS'], ['GARCIA','ANA','MS'], ['CHEN','WEI','MR']]), line = int(1, 2);
      return T(3, `Passenger ${line}'s name was spelled wrong. <b>Change name line ${line} in place</b> to <b>${n[1][0] + n[1].slice(1).toLowerCase()} ${n[0][0] + n[0].slice(1).toLowerCase()} (${TITLE_WORD[n[2]]})</b>, without cancelling anything. (Use ¤, or ~ on a plain keyboard.)`,
        new RegExp(`^-${line}[¤~]${esc(fullName(n))}$`), `-${line}¤${fullName(n)}`,
        "The change key edits one line of a field in place. It is addressed by the field's own prefix and a line number scoped to that field: -1¤{SURNAME}/{GIVEN} {TITLE}."); },

    () => T(3, "The <b>second phone</b> on the PNR is wrong. Replace it in place with <b>214555-9999-A</b>. (Use ¤, or ~ on a plain keyboard.)",
      /^92[¤~]214555-9999-A$/, '92¤214555-9999-A',
      "9{N}¤{NUMBER}-{LOC} changes phone line N. N counts phones, not PNR elements, so the second phone is 92 whatever its element number on the display."),

    () => T(3, "Change the <b>received-from</b> to <b>MKELLER</b> in place. (Use ¤, or ~ on a plain keyboard.)",
      /^6[¤~]MKELLER$/, '6¤MKELLER',
      "6¤{TEXT} changes received-from. It takes no line number because received-from is a single field, not a list."),

    () => T(3, "In <b>one line</b>, sign in and then search availability <b>DFW to ORD on 15 AUG</b>. Chain them with the chain key ‡.",
      /^SI[‡¥]115AUGDFWORD$/, 'SI‡115AUGDFWORD',
      "‡ runs several commands from one line, each as if entered separately - unless the whole line is one entry that uses ‡ as a qualifier separator, as in 115AUGDFWORD‡AA."),

    () => T(3, "Add a passport (type P) for <b>passenger 1</b>: country US, number <b>123456789</b>, nationality US, date of birth <b>12JAN90</b>, male, expiring <b>25DEC30</b>.",
      /^3DOCS\/P\/US\/123456789\/US\/12JAN90\/M\/25DEC30\/[A-Z]+\/[A-Z]+-1(\.1)?$/, '3DOCS/P/US/123456789/US/12JAN90/M/25DEC30/SMITH/JOHN-1.1',
      "3DOCS/{TYPE}/{COUNTRY}/{NUMBER}/{NATIONALITY}/{DOB}/{SEX}/{EXPIRY}/{SURNAME}/{GIVEN}-{N}.1. The passenger's name is part of the entry."),

    () => { const t = '006' + String(int(1000000000, 9999999999));
      return T(3, `You re-priced and saved the quote after an itinerary change. Exchange the previously issued ticket <b>${t}</b>.`,
        exact('WFR' + t), 'WFR' + t,
        "WFR{TICKET#} applies the old ticket's value to the newly priced itinerary and shows an additional collection or a residual. The 13-digit number is typed without a dash, and a fresh quote must come first."); },

    () => T(3, "Build a group PNR with <b>ten placeholder passengers</b> whose names aren't known yet, in one entry.",
      exact('-10TBA/TBA'), '-10TBA/TBA',
      "Group bookings use identical TBA/TBA placeholders, entered as -{N}TBA/TBA. Real names are added later, closer to departure."),

    () => T(3, "The group has 12 passengers and the airline requires the group deposit to be recorded before you can save. Add the SSR for it.",
      /^3DEPS$/, '3DEPS',
      "A PNR of 10 or more passengers can't be saved without a DEPS SSR on file: PNR INCOMPLETE - GROUP DEPOSIT REQUIRED FOR 10+ PASSENGERS."),

    () => T(3, "A passenger buys an extra seat for a musical instrument that travels in the cabin. Add the SSR for that.",
      exact('3CBBG'), '3CBBG',
      "CBBG marks an extra seat for cabin baggage. EXST is an extra seat for the passenger's own comfort, and STCR is a stretcher case."),

    () => T(3, "Your last search was the outbound on 15 AUG. Show the <b>return</b> flights on <b>20 AUG</b>.",
      exact('1R20AUG'), '1R20AUG',
      "1R{DD}{MON} shows the reversed city pair on that date. The date is resolved relative to the last search, not to today's date."),

    () => T(3, "Segments 2 and 3 are the two married legs of a connection. Cancel <b>both</b> in one entry.",
      /^X(2-3|2[,\/]3)$/, 'X2/3',
      "A married connection can only be cancelled with all of its legs named together. X2/3 and X2-3 both do it."),

    () => T(3, "Add frequent flyer number <b>1234567</b> on <b>AA</b> for <b>passenger 1</b>.",
      exact('FFAA1234567-1.1'), 'FFAA1234567-1.1',
      "FF{AL}{NUMBER}[-{N}.1]: the passenger reference is optional. It replaces the old 3FQTV form."),

    () => T(3, "Seat the first passenger in a <b>window</b> seat on segment 1, letting the system choose which one.",
      exact('4G1/W'), '4G1/W',
      "4G{N}/W assigns the first open window seat and 4G{N}/A the first open aisle seat. 4GX{N}/{SEAT} deletes a seat again."),

    () => T(3, "The customer's ticket was issued by mistake today. Void the <b>second</b> ticket in the ticket field.",
      exact('WV2'), 'WV2',
      "WV{N} voids the ticket on line N of the ticket field."),

    () => T(3, "No availability display is on screen. Sell <b>1 seat</b> on <b>AA flight 100</b>, class <b>Y</b>, <b>15 AUG</b>, <b>DFW to ORD</b>, with status <b>NN</b>.",
      exact('0AA100Y15AUGDFWORDNN1'), '0AA100Y15AUGDFWORDNN1',
      "The long sell is 0{AL}{FLT}{CLASS}{DDMON}{ORIG}{DEST}{STATUS}{SEATS}. It sells a flight you name directly."),

    () => T(3, "The email on file is wrong. Replace email line 1 in place with <b>jsmith@example.com</b>. (Use ¤, or ~ on a plain keyboard.)",
      /^PE1[¤~]JSMITH@EXAMPLE\.COM$/, 'PE1¤JSMITH@EXAMPLE.COM',
      "PE{N}¤{ADDRESS} changes email line N in place.")
  );

  add(
    () => M(3, "A PNR is displayed as <code>1 NM1</code>, <code>2 SEG1</code>, <code>3 SEG2</code>, <code>4 PHONE</code>, <code>5 PHONE</code>. Which entry changes the <b>second phone</b>?",
      "92¤ followed by the new number",
      ["95¤ followed by the new number", "X5 followed by the new number", "9¤2 followed by the new number"],
      "The change key addresses a line within its own field type. The second phone is 92, even though the PNR shows it as element 5. Only X uses PNR-wide element numbers."),

    () => M(3, "Which of these <b>cannot</b> be edited in place with the change key?",
      "A segment, a seat or an SSR (cancel it and add it again)",
      ["A name", "A phone number", "The received-from"],
      "The change key covers names, phones, emails, general remarks and received-from. Segments, seats and SSRs carry knock-on effects (pricing, passenger attribution) and go through X then re-add."),

    () => M(3, "Which special character runs <b>several commands from one typed line</b>?",
      "‡",
      ["¤", "*", "/"],
      "‡ chains commands, and also separates qualifiers inside one entry (such as 115AUGDFWORD‡AA). ¤ is the change key and * is the display key. Some fonts draw ‡ as ¥, and both are accepted."),

    () => M(3, "A PNR is displayed with <code>*I</code>, which shows the segments as elements 2 and 3. How do you cancel the second segment?",
      "X3. Filtered displays keep the real element numbers.",
      ["X2, since it is the second item shown", "X1, since numbering restarts at 1", "You can't cancel from a filtered display."],
      "Partial displays print each element's absolute number, so X{N} resolves against the same numbering a full *R would show."),

    () => M(3, "Your last search was <code>115NOVJFKLAX</code>. You enter <code>1R10JAN</code>. Which date does it search?",
      "10 January of the following year, resolved from the last search date",
      ["10 January of the current year, which has passed", "Today's date", "It is rejected, because the month is before November"],
      "1R dates resolve relative to the last search, not to today. 1R10JAN after a 15 NOV outbound means next January."),

    () => M(3, "You enter <code>1R</code>, then <code>1R</code> again. What does the second one show?",
      "The original direction again, since each 1R reverses whatever was last displayed",
      ["The same return flights again", "An error, since 1R can only be used once", "The outbound flights on the following day"],
      "1R always works from the last display, so repeating it flips the city pair back and forth."),

    () => M(3, "Which PNRs can have an <b>airline-initiated event</b> (schedule change, carrier cancellation or waitlist clearing) happen when they are saved?",
      "Only PNRs that were retrieved from history, on their first save after retrieval",
      ["Every PNR on every save", "Only PNRs that are ticketed", "Only brand-new PNRs"],
      "A brand-new booking flow is never disrupted. These events are rolled on the first save after a PNR is retrieved with *{LOCATOR}."),

    () => M(3, "You retrieve a PNR and it shows a schedule-change alert. What do you need to do before ticketing it again?",
      "Price it again with WPRQ, since a schedule change clears the fare quote.",
      ["Nothing, the fare is still valid.", "Cancel and rebuild the itinerary.", "Enter ER twice."],
      "A schedule change shifts the flight times, clears the pricing and tickets, and queues the PNR on queue 1. If it was ticketed, WFR is the alternative to ticketing again from scratch."),

    () => M(3, "Which queue collects PNRs affected by a <b>schedule change</b>?",
      "Queue 1",
      ["Queue 2", "Queue 18", "Queue 25"],
      "Queue 1 is schedule change, 2 is flight cancelled (rebooking required), 18 is waitlist cleared, 25 is ticketing follow-up and 97 is minimum connect time."),

    () => M(3, "A passenger was waitlisted, and the waitlist has cleared. Which queue gets the PNR?",
      "Queue 18",
      ["Queue 1", "Queue 2", "Queue 97"],
      "Queue 18 is WAITLIST CLEARED. Unlike a schedule change, a cleared waitlist needs no follow-up action."),

    () => M(3, "You see the <b>waitlist cleared</b> notice after <code>ER</code>, then redisplay with <code>*R</code>. Does the notice show again?",
      "No. It is shown once, since clearing needs no follow-up from the agent.",
      ["Yes, on every redisplay", "Yes, until you enter WPRQ", "Yes, until you ticket again"],
      "The schedule-change alert persists until you re-price, because it needs action. The waitlist notice shows once and then stops."),

    () => M(3, "Which is required before <code>WFR{ticket}</code> can run?",
      "A previously issued ticket that has since been invalidated, and a fresh fare quote",
      ["A form of payment change", "An empty itinerary", "A void of the old ticket (WV)"],
      "WFR needs a stash of the old ticket and fare, created when a ticketed PNR is invalidated, plus a current quote to compare against. Ticketing from scratch clears that stash."),

    () => M(3, "A WFR exchange shows <code>ADCOLL</code>. What does that mean?",
      "The new itinerary costs more than the old ticket's value, so an additional collection is due.",
      ["The old ticket was worth more than the new fare.", "The exchange was refused.", "The ticket was sent to the carrier for collection."],
      "WFR compares the new total with the old. If the new total is higher you collect the difference, and if lower there is a residual."),

    () => M(3, "A PNR has a 3-digit airline code on its ticket. Which segment decides it?",
      "The first segment's carrier, the validating carrier",
      ["The last segment's carrier", "The cheapest segment's carrier", "The carrier of segment 2"],
      "The validating carrier is the marketing carrier of the first segment. For a codeshare that is the marketing carrier, not the one operating the flight."),

    () => M(3, "A flight displays <code>OPERATED BY</code> another airline's name beneath it. What does this tell you?",
      "A codeshare: the flight is marketed by one carrier and operated by another.",
      ["The flight is cancelled and replaced.", "The flight needs a separate ticket.", "The flight is a charter."],
      "Codeshares only happen between carriers in the same alliance that actually fly the route. The segment is shown with OPR BY after sale."),

    () => M(3, "You enter <code>XI</code> then <code>ER</code> on a <b>saved</b> PNR. What happens?",
      "The cancellation is saved under the same locator, which is now an empty, cancelled PNR.",
      ["It does nothing, because a saved PNR can't be cancelled.", "The old itinerary is restored.", "It asks for a refund."],
      "ER skips the usual completeness checks for a PNR with a locator and no segments, and prints PNR CANCELLED. I would instead discard the edit and leave the old itinerary retrievable."),

    () => M(3, "You enter <code>D2</code> on a PNR with three passengers. Which statement is true afterwards?",
      "Passenger 2 gets a new, immediately saved PNR with the itinerary copied. The original still needs ER, and both need a fresh WPRQ.",
      ["The itinerary moves to the new PNR, leaving the original without one.", "Both PNRs keep their fare quotes.", "The original PNR is saved automatically."],
      "Divide copies the itinerary, contact fields and ticketing to the new PNR. Party size changed on both sides, so both pricings are invalidated and seats are rescaled to each side's headcount."),

    () => M(3, "Which parts of a PNR move with a passenger when you divide?",
      "The name, any linked infant, their documents and their seat assignments",
      ["Only the name", "Everything, including the itinerary", "The name and the phone numbers"],
      "Names, infants (matched to the adult by name), docs and seats attributed to that passenger move. A seat with no passenger attribution has no owner, so it is dropped from both."),

    () => M(3, "In <code>3DOCS/P/US/123456789/US/12JAN90/M/25DEC30/SMITH/JOHN-1.1</code>, what does the <code>-1.1</code> at the end identify?",
      "Passenger 1 on the PNR",
      ["Passenger 1, segment 1", "The first page of the document", "Version 1.1 of the document"],
      "-{N}.1 names the passenger the document belongs to, the same way it does in SSR, frequent flyer and seat entries."),

    () => M(3, "In <code>3DOCS/P/US/123456789/US/12JAN90/M/25DEC30/SMITH/JOHN-1.1</code>, which date is the passport expiry?",
      "25DEC30",
      ["12JAN90", "Both are expiry dates", "Neither. The expiry is the number 123456789"],
      "The order is type, issuing country, number, nationality, date of birth, sex and then expiry."),

    () => M(3, "How does <code>WPRQ</code> differ from <code>WP</code>?",
      "WPRQ also saves the quote as PQ1, which ticketing needs.",
      ["WPRQ prices without taxes.", "WPRQ prices for no children.", "WPRQ ticketing skips the form of payment."],
      "WP shows a price; WPRQ prices and saves it in one entry. W‡PQ1‡{FOP} then tickets that saved quote."),

    () => M(3, "A seat is assigned on 14A. Does the simulator check whether another PNR has taken that seat?",
      "No. Seats are checked only against the generated seat map and this PNR's own seats.",
      ["Yes, against every booking made this session", "Yes, but only on the same flight number", "Yes, for window seats only"],
      "There is no shared inventory across simulated PNRs. The occupied and open grid is generated deterministically from the flight, date and route."),

    () => M(3, "A ticketed PNR has its itinerary changed, which voids the tickets. What are the two ways to get ticketed again?",
      "WPRQ then W‡PQ1‡{FOP} to reissue fresh, or WPRQ then WFR to exchange the old ticket",
      ["WV then WFRATR", "ER then ET", "XI then ER"],
      "Changing the itinerary stashes the old ticket and fare. Ticketing again reissues from scratch, and WFR applies the old value toward the new fare."),

    () => M(3, "Which entry is invalid, and why?<br><code>7TAW/</code> · <code>7TAW16AUG/1800</code> · <code>7TAX16AUG/1800</code> · <code>7TAX/</code>",
      "7TAX/, because a hard ticketing time limit always needs a date and a time",
      ["7TAW/, because it has no date", "7TAW16AUG/1800, because TAW can't take a date", "7TAX16AUG/1800, because it has both a date and a time"],
      "Only 7TAW can be left open with just a trailing slash. 7TAW can also be queued to a date and time, but 7TAX is a hard deadline."),

    () => M(3, "The PNR shows 7 elements: 1 name, 2 segment, 3 seat, 4 SSR, 5 phone, 6 received-from, 7 ticketing arrangement. You enter <code>X3,5-7</code>. What is cancelled?",
      "Elements 3, 5, 6 and 7",
      ["Elements 3 through 7", "Elements 3 and 5 only", "Nothing, because X takes a single number"],
      "The list and range combine: 3, plus 5 through 7. Element 4 is untouched. Multi-element cancels run from the highest number down so no splice shifts a queued index."),

    () => M(3, "An availability search is run for a route and date, then run again for the same route and date. Compared with the first search, the second shows...",
      "The identical flights, since results are seeded from the route and date",
      ["Different flights, since availability is live", "The same flights with fewer seats", "The same flights with higher fares"],
      "Flights, times and seat counts are generated by a seeded random generator, so the same route and date always give the same display."),

    () => M(3, "Why does <code>WP*BAG</code> sometimes refuse to show a baggage allowance?",
      "The itinerary hasn't been priced, and the allowance comes from the stored fare quote.",
      ["The passenger has no frequent flyer number.", "Baggage is only shown after ticketing.", "*B only works in business class."],
      "Baggage allowance is read from the stored price quote's fare basis. Without a priced itinerary there is nothing to read it from.")
  );

  root.QUIZ_BANK = bank;
  root.QUIZ_LEVELS = [
    { id: 1, name: 'Foundations',   blurb: 'Core entries and what each one does' },
    { id: 2, name: 'Working agent', blurb: 'Building, pricing and ticketing real bookings' },
    { id: 3, name: 'Expert',        blurb: 'Edge cases, changes, exchanges and the why behind the rules' }
  ];
})(typeof window !== 'undefined' ? window : globalThis);
