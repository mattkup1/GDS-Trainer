(function(){
  "use strict";

  // ---------- DOM ----------
  const outputEl = document.getElementById('output');
  const screenEl = document.getElementById('screen');
  const inputEl  = document.getElementById('cmdline');

  function print(text, cls){
    const lines = String(text).split('\n');
    for(const l of lines){
      const div = document.createElement('div');
      div.className = 'line' + (cls ? ' '+cls : '');
      div.textContent = l.length ? l : ' ';
      outputEl.appendChild(div);
    }
    screenEl.scrollTop = screenEl.scrollHeight;
  }
  function printErr(text){ print(text, 'err'); }
  function printBlank(){ print(''); }

  screenEl.addEventListener('click', ()=> inputEl.focus());
  inputEl.focus();

  // ---------- RNG / hashing ----------
  function hashStr(s){
    let h = 2166136261;
    for(let i=0;i<s.length;i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function mulberry32(a){
    return function(){
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------- reference data ----------
  // Sourced from REFERENCE_DATA (spec/reference-data.json via reference-data.js) so the data
  // lives in one place - see spec/README.md. Local names kept as-is to avoid
  // touching everywhere they're used below.
  const MONTHS = REFERENCE_DATA.months;
  const WEEKDAYS = REFERENCE_DATA.weekdays;
  // AIRLINES_DATA (code -> {name, numericCode}) is loaded globally from
  // spec/airlines.json via airlines.js - see spec/README.md. Kept as three
  // derived views since that's how the rest of this file already reads them.
  const AIRLINES = Object.keys(AIRLINES_DATA);
  const AIRLINE_NUMERIC_CODES = {};
  const AIRLINE_NAMES = {};
  for(const code of AIRLINES){
    AIRLINE_NUMERIC_CODES[code] = AIRLINES_DATA[code].numericCode;
    AIRLINE_NAMES[code] = AIRLINES_DATA[code].name;
  }
  const EQUIP = REFERENCE_DATA.equipment;
  const SEAT_LAYOUTS = REFERENCE_DATA.seatLayouts;
  const CLASSES = REFERENCE_DATA.classes;
  const CLASS_FARE_MULT = REFERENCE_DATA.classFareMultipliers;
  const TAX_POOL = REFERENCE_DATA.taxPool;
  const FARE_FORMULA = REFERENCE_DATA.fareFormula;
  const SCHEDULE_CHANGE = REFERENCE_DATA.scheduleChange;
  const WAITLIST_CLEAR = REFERENCE_DATA.waitlistClear;
  const FLIGHT_CANCELLATION = REFERENCE_DATA.flightCancellation;
  const MIN_CONNECT_TIME = REFERENCE_DATA.minimumConnectTime;
  const CODESHARE = REFERENCE_DATA.codeshare;
  const TAX_POOL_NON_US = REFERENCE_DATA.taxPoolNonUS;

  // ---------- route geography (data in spec/geo.json) ----------
  // Shared data in spec/geo.json (via generated/geo.js) + spec/airlines.json. Every function
  // here only *re-maps* a value genFlight already drew from its RNG onto a route-appropriate
  // list, so the RNG stream - and with it seats/departure times/flight numbers for a given
  // route+date - is untouched. See geo.py's header for the full rationale.
  const GEO = GEO_DATA;
  const GEO_COORDS = GEO.airports;   // code -> [lat, lon, stdUtcOffsetHours, dstFamily]
  const US_GROUP = new Set(['United States','Puerto Rico','Virgin Islands','Guam','American Samoa','Northern Mariana Islands']);
  function carrierCountry(c){ return US_GROUP.has(c) ? 'United States' : c; }

  function distanceMiles(a, b){
    const pa = GEO_COORDS[a], pb = GEO_COORDS[b];
    if(!pa || !pb) return null;
    const rad = x => x*Math.PI/180;
    const la1 = rad(pa[0]), lo1 = rad(pa[1]), la2 = rad(pb[0]), lo2 = rad(pb[1]);
    const h = Math.sin((la2-la1)/2)**2 + Math.cos(la1)*Math.cos(la2)*Math.sin((lo2-lo1)/2)**2;
    return 3958.8 * 2 * Math.asin(Math.sqrt(h));
  }

  // n-th Sunday of a month (1-12) as a day-of-month; n === -1 means the last one.
  function nthSunday(year, month, n){
    if(n > 0){
      const firstDow = new Date(year, month-1, 1).getDay();
      return 1 + (7 - firstDow) % 7 + 7*(n-1);
    }
    const lastDay = new Date(year, month, 0).getDate();
    return lastDay - new Date(year, month-1, lastDay).getDay();
  }
  function dstActive(family, d){
    const y = d.getFullYear();
    const k = y*10000 + (d.getMonth()+1)*100 + d.getDate();
    const key = (m, day) => y*10000 + m*100 + day;
    if(family === 'U') return k >= key(3, nthSunday(y,3,2)) && k < key(11, nthSunday(y,11,1));
    if(family === 'E') return k >= key(3, nthSunday(y,3,-1)) && k < key(10, nthSunday(y,10,-1));
    if(family === 'A') return k >= key(10, nthSunday(y,10,1)) || k < key(4, nthSunday(y,4,1));
    if(family === 'Z') return k >= key(9, nthSunday(y,9,-1)) || k < key(4, nthSunday(y,4,1));
    return false;
  }
  function utcOffsetMinutes(code, d){
    const p = GEO_COORDS[code];
    if(!p) return null;
    return Math.round(p[2]*60) + (p[3] && dstActive(p[3], d) ? 60 : 0);
  }
  // Local-clock difference (dest minus orig) on date d; 0 when either zone is unknown.
  function tzShiftMinutes(orig, dest, d){
    if(!d) return 0;
    const a = utcOffsetMinutes(orig, d), b = utcOffsetMinutes(dest, d);
    return (a === null || b === null) ? 0 : b - a;
  }

  // Gate-to-gate minutes. Longer sectors cruise faster on average; `u` (the value genFlight
  // already drew for duration) adds a few percent of schedule variety.
  function elapsedMinutes(dist, u){
    const bt = GEO.blockTime;
    const speed = bt.baseSpeedMph + bt.speedGainPerMile * Math.min(dist, bt.speedGainCapMiles);
    const base = bt.baseMinutes + dist / speed * 60;
    return Math.max(bt.minMinutes, Math.round(base * (1 - bt.jitter/2 + bt.jitter*u)));
  }
  function equipmentFor(dist, u){
    const tiers = GEO.equipmentByDistance;
    const tier = tiers.find(t => dist <= t.maxMiles) || tiers[tiers.length-1];
    return tier.equipment[Math.floor(u * tier.equipment.length)];
  }

  const countryRep = {};
  for(const code of Object.keys(GEO_COORDS)){
    const c = carrierCountry(airportCountry(code));
    if(c && !(c in countryRep)) countryRep[c] = code;
  }
  const carrierCache = {};
  // Carriers that plausibly operate orig-dest: home country matches either end, long-haul
  // sectors need a long-haul-capable airline, niche carriers must touch their region, and a
  // thin pool is widened with airlines whose home country is within reach of either end.
  function carriersForRoute(orig, dest){
    const key = orig + '|' + dest;
    if(carrierCache[key]) return carrierCache[key];
    const ends = new Set([carrierCountry(airportCountry(orig)), carrierCountry(airportCountry(dest))]);
    const dist = distanceMiles(orig, dest);
    const isLong = dist !== null && dist >= GEO.longHaulMiles;
    const eligible = code => {
      const info = AIRLINES_DATA[code];
      if(isLong && !info.longHaul) return false;
      if(info.domesticOnly && !(carrierCountry(airportCountry(orig)) === carrierCountry(airportCountry(dest)) && carrierCountry(airportCountry(dest)) === info.country)) return false;
      const touch = info.mustTouch;
      return !touch || touch.includes(orig) || touch.includes(dest);
    };
    let pool = AIRLINES.filter(a => ends.has(AIRLINES_DATA[a].country) && eligible(a));
    if(pool.length < 3 && dist !== null){
      const reach = Math.max(1800, dist);
      for(const a of AIRLINES){
        if(pool.includes(a) || !eligible(a)) continue;
        const rep = countryRep[AIRLINES_DATA[a].country];
        if(rep && [orig, dest].some(e => (distanceMiles(rep, e) ?? 1e9) <= reach)) pool.push(a);
      }
    }
    if(!pool.length){ pool = AIRLINES.filter(eligible); if(!pool.length) pool = AIRLINES.slice(); }
    return (carrierCache[key] = pool);
  }
  function pickCarrier(orig, dest, u){
    const pool = carriersForRoute(orig, dest);
    return pool[Math.floor(u * pool.length)];
  }
  // Real codeshares happen between alliance partners, and the operating carrier has to
  // actually fly the route. Returns null when no such partner exists (no codeshare then).
  function codesharePartner(orig, dest, airline, u){
    const alliance = AIRLINES_DATA[airline].alliance;
    if(!alliance) return null;
    const partners = carriersForRoute(orig, dest).filter(a => a !== airline && AIRLINES_DATA[a].alliance === alliance);
    return partners.length ? partners[Math.floor(u * partners.length)] : null;
  }

  const viaCache = {};
  // Major hubs that make geographic sense between orig and dest: not a backtrack, not a tiny
  // hop, and a modest detour over the direct route.
  function viaCandidates(orig, dest){
    const key = orig + '|' + dest;
    if(viaCache[key]) return viaCache[key];
    const hubs = GEO.connectionHubs.filter(h => h !== orig && h !== dest);
    const direct = distanceMiles(orig, dest);
    let res;
    if(direct === null || !hubs.length){
      const local = [airportCountry(orig), airportCountry(dest)];
      res = hubs.filter(h => local.includes(airportCountry(h)));
      if(!res.length) res = hubs;
    } else {
      const scored = [];
      for(const h of hubs){
        const d1 = distanceMiles(orig, h), d2 = distanceMiles(h, dest);
        if(d1 === null || d2 === null || Math.min(d1, d2) < GEO.connectionMinLegMiles) continue;
        scored.push([(d1 + d2) / Math.max(direct, 1), h]);
      }
      // A pure ratio is too strict on short hops (nothing is within 1.35x of an 800-mile
      // route), so a fixed slack in miles is allowed on top of it.
      const limit = GEO.connectionMaxDetour + GEO.connectionDetourSlackMiles / Math.max(direct, 1);
      res = scored.filter(x => x[0] <= limit).map(x => x[1]);
      if(!res.length){
        scored.sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : 1));
        res = scored.slice(0, 6).map(x => x[1]);
        if(!res.length) res = hubs;
      }
    }
    return (viaCache[key] = res);
  }

  function touchesUS(orig, dest){
    return US_GROUP.has(airportCountry(orig)) || US_GROUP.has(airportCountry(dest));
  }
  // The "miles" figure the fare formula multiplies by: real distance, tapered so fares grow
  // sub-linearly with distance, when both airports have coordinates; otherwise the formula's
  // own seeded pseudo-distance, unchanged.
  function fareDistance(orig, dest, fallback){
    const real = distanceMiles(orig, dest);
    return real ? Math.pow(real, FARE_FORMULA.distanceExponent) : fallback;
  }
  const SSR_CODES = REFERENCE_DATA.ssrCodes;
  const CARD_TYPES = REFERENCE_DATA.cardTypes;
  const QUEUE_CATEGORIES = REFERENCE_DATA.queueCategories;
  const PHONE_LOC_CODES = REFERENCE_DATA.phoneLocationCodes;
  const DOCUMENT_TYPES = REFERENCE_DATA.documentTypes;
  const LOYALTY_TIERS = REFERENCE_DATA.loyaltyTiers;
  const FARE_RULES = REFERENCE_DATA.fareRules;
  const BAGGAGE_ALLOWANCE = REFERENCE_DATA.baggageAllowance;
  const CORPORATE_CODES = REFERENCE_DATA.corporateCodes;
  const EMAIL_DOCUMENTS = REFERENCE_DATA.emailDocuments;
  const SEGMENT_STATUS_LABELS = REFERENCE_DATA.segmentStatusLabels;

  // AIRPORTS (code -> [name, city, country]) is loaded globally from airports.js
  function cityName(code){
    const a = typeof AIRPORTS !== 'undefined' ? AIRPORTS[code] : null;
    return a ? a[1].toUpperCase()+' '+code : 'CITY '+code;
  }
  function airportCountry(code){
    const a = typeof AIRPORTS !== 'undefined' ? AIRPORTS[code] : null;
    return a ? a[2] : null;
  }
  // Real GDS minimum connect time: an agency's actual MCT table is keyed per specific
  // airport (and sometimes per terminal), which this app has no data for - the honest
  // simplification, and what a real GDS itself falls back to when no airport-specific
  // override exists, is the domestic/international default. A connection only counts as
  // domestic if BOTH legs stay within the connecting airport's country - crossing a border
  // on either leg (inbound or outbound) requires the longer international MCT, same as a
  // real itinerary spending extra time in immigration/security/re-check-in.
  function requiredMct(orig, via, dest){
    const domestic = airportCountry(orig) === airportCountry(via) && airportCountry(via) === airportCountry(dest);
    return domestic ? MIN_CONNECT_TIME.domestic : MIN_CONNECT_TIME.international;
  }

  // ---------- date helpers ----------
  function parseDate(dayStr, monStr){
    monStr = monStr.toUpperCase();
    const mi = MONTHS.indexOf(monStr);
    if(mi < 0) return null;
    const day = parseInt(dayStr, 10);
    if(!day || day < 1 || day > 31) return null;
    const now = new Date();
    let year = now.getFullYear();
    let d = new Date(year, mi, day, 12, 0, 0);
    const daysInMonth = new Date(year, mi+1, 0).getDate();
    if(day > daysInMonth) return null;
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if(d < today){
      year += 1;
      d = new Date(year, mi, day, 12, 0, 0);
    }
    return { date:d, day, mon:monStr, year, weekday: WEEKDAYS[d.getDay()] };
  }
  function dateInfoFor(d){
    return { date:d, day:d.getDate(), mon:MONTHS[d.getMonth()], year:d.getFullYear(), weekday: WEEKDAYS[d.getDay()] };
  }
  // Resolve a bare {DD}{MMM} to its first occurrence on or after `base` (not after today,
  // like parseDate) - a return-availability date is relative to the outbound date it
  // follows, so "1R10JUL" after a 15NOV outbound means 10JUL of next year.
  function parseDateAfter(dayStr, monStr, base){
    const mi = MONTHS.indexOf(monStr.toUpperCase());
    const day = parseInt(dayStr, 10);
    if(mi < 0 || !day || day < 1 || day > 31) return null;
    for(const year of [base.getFullYear(), base.getFullYear()+1]){
      if(day > new Date(year, mi+1, 0).getDate()) continue;
      const d = new Date(year, mi, day, 12, 0, 0);
      if(d >= base) return dateInfoFor(d);
    }
    return null;
  }
  // Bare day-of-month ("1R12"): first such day on or after `base`, staying in base's month
  // if it still fits and otherwise moving to a later month.
  function parseDayAfter(dayStr, base){
    const day = parseInt(dayStr, 10);
    if(!day || day < 1 || day > 31) return null;
    let year = base.getFullYear(), month = base.getMonth();
    for(let i=0; i<13; i++){
      if(day <= new Date(year, month+1, 0).getDate()){
        const d = new Date(year, month, day, 12, 0, 0);
        if(d >= base) return dateInfoFor(d);
      }
      month++;
      if(month > 11){ month = 0; year++; }
    }
    return null;
  }
  // base +/- days, refusing a date already in the past (nothing to search there).
  function shiftDate(base, days){
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + days, 12, 0, 0);
    const now = new Date();
    if(d < new Date(now.getFullYear(), now.getMonth(), now.getDate())) return null;
    return dateInfoFor(d);
  }
  // "6P"/"630P"/"1215A" (12-hour) or "1800" (exactly 4 digits, 24-hour, no suffix) ->
  // minutes since midnight, or null if not a real clock time.
  function parseClock(numStr, ampm){
    if(!/^\d+$/.test(numStr)) return null;
    if(!ampm){
      if(numStr.length !== 4) return null;
      const h24 = parseInt(numStr.slice(0,2),10), m24 = parseInt(numStr.slice(2),10);
      if(h24 > 23 || m24 > 59) return null;
      return h24 * 60 + m24;
    }
    const hh = numStr.length <= 2 ? parseInt(numStr,10) : parseInt(numStr.slice(0,-2),10);
    const mm = numStr.length <= 2 ? 0 : parseInt(numStr.slice(-2),10);
    if(hh < 1 || hh > 12 || mm > 59) return null;
    return ((hh % 12) + (ampm.toUpperCase() === 'P' ? 12 : 0)) * 60 + mm;
  }
  function minutesToClock(mins){
    mins = ((mins % 1440) + 1440) % 1440;
    let hh = Math.floor(mins/60), mm = mins%60;
    const ampm = hh < 12 ? 'A' : 'P';
    let hh12 = hh % 12; if(hh12 === 0) hh12 = 12;
    return `${hh12}${String(mm).padStart(2,'0')}${ampm}`;
  }
  // Real Sabre marks an arrival that lands on a different calendar day than its departure
  // with a +N suffix (e.g. "245A+1") rather than silently showing a same-day clock time -
  // without it, a red-eye/long-haul flight looks like it arrives before it departs, or like
  // a suspiciously short trip. Computed as a diff of whole-day counts between the two raw
  // minute values (not just "does arr exceed 1440") so it stays correct even after a
  // schedule change shifts both dep and arr by an identical delta - genuinely relative, not
  // tied to either value being in [0,1440) to begin with.
  function formatArrival(dep, arr){
    const offset = Math.floor(arr/1440) - Math.floor(dep/1440);
    const suffix = offset === 0 ? '' : (offset > 0 ? `+${offset}` : `${offset}`);
    return minutesToClock(arr) + suffix;
  }
  function pad(s, n){ s = String(s); return s + ' '.repeat(Math.max(0, n - s.length)); }

  // ---------- state ----------
  const state = {
    signedIn: false,
    sine: null,
    pcc: null,
    lastAvail: null,   // {orig,dest,dateInfo,flights:[...]}
    pnr: freshPNR(),
    lastDisplay: [],   // numbered element map for X{n}
    history: {},        // locator -> saved pnr snapshot
    queues: {},          // queue number -> [locator, ...] FIFO
    cmdHistory: [],
    cmdHistoryIdx: -1,
    nextMarriedGroupId: 1   // monotonic - never reused, unlike a segment's array index
  };

  function freshPNR(){
    return { locator:null, names:[], segments:[], phones:[], emails:[], receivedFrom:null, ticketing:null, pricing:null,
              infants:[], ssrs:[], osis:[], seats:[], formOfPayment:null, activityLog:[], tickets:[],
              docs:[], remarks:[], priorTickets:[], priorPricing:null, children:[] };
  }

  function nowStamp(){
    const now = new Date();
    return `${pad(now.getDate(),2).trim()}${MONTHS[now.getMonth()]}/${String(now.getHours()).padStart(2,'0')}${String(now.getMinutes()).padStart(2,'0')}`;
  }
  function logActivity(text){
    state.pnr.activityLog.push({ stamp: nowStamp(), sine: state.sine || '----', text });
  }

  // ---------- availability ----------
  // Matches real Sabre: every line is one ordinary flight leg, shown with its own
  // origin/destination (a connection candidate leg's city pair differs from the
  // overall search) - there is no "grouped" multi-leg line. Connections are built
  // by the agent recognizing two lines whose cities/times line up and selling both
  // together (see sellConnection below), never a single system-bundled line.
  function genFlight(rng, dep, orig, dest, flightDate){
    // Every rng draw below happens in the same order, and the same number of times, as it
    // always has - geography only re-maps each drawn value onto a route-appropriate list.
    const dist = distanceMiles(orig, dest);
    const uAirline = rng();
    const flightNum = 100 + Math.floor(rng()*2899);
    const uDuration = rng();
    const uEquip = rng();
    let airline, duration, equip, arr;
    if(dist !== null){
      airline = pickCarrier(orig, dest, uAirline);
      duration = elapsedMinutes(dist, uDuration);
      equip = equipmentFor(dist, uEquip);
      // Arrival is shown in the destination's LOCAL time, like a real display.
      arr = dep + duration + tzShiftMinutes(orig, dest, flightDate);
    } else { // an airport without coordinates keeps the original generic generation
      airline = AIRLINES[Math.floor(uAirline*AIRLINES.length)];
      duration = 65 + Math.floor(uDuration*220);
      equip = EQUIP[Math.floor(uEquip*EQUIP.length)];
      arr = dep + duration;
    }
    const classAvail = CLASSES.map(c => ({ cls:c, seats: Math.floor(rng()*10) }));
    // Codeshare: real availability often shows a flight marketed by one carrier but
    // operated by another. Derived from a SEPARATE rng stream seeded off this flight's
    // own identity (not the shared `rng` passed in) so adding this can't shift any other
    // draw from that stream.
    const csRng = mulberry32(hashStr(`CS${airline}${flightNum}${orig}${dest}${dep}`));
    let operatingAirline = null, operatingFlightNum = null;
    if(csRng() < CODESHARE.chance){
      // Alliance partners only, and the partner must itself fly this route (see geo.py).
      operatingAirline = codesharePartner(orig, dest, airline, csRng());
      if(operatingAirline) operatingFlightNum = 100 + Math.floor(csRng()*2899);
    }
    return { airline, flightNum, dep, arr, duration, equip, classAvail, orig, dest, operatingAirline, operatingFlightNum };
  }

  function genAvailability(dayStr, monStr, orig, dest, timeNum, ampm, stops, airline){
    if(orig === dest){ printErr('FORMAT - ORIGIN AND DESTINATION CANNOT BE THE SAME'); return; }
    const dinfo = parseDate(dayStr, monStr);
    if(!dinfo){ printErr('INVALID DATE - CHECK ENTRY AND REENTER'); return; }
    showAvailability(dinfo, orig, dest, timeNum, ampm, stops, airline);
  }

  // Real Sabre's 1R: availability for the last search's city pair reversed. Bare `1R` keeps
  // the date; `1R{DD}`/`1R{DD}{MMM}` picks one; `1R‡{N}` (the Cross of Lorraine key; ¥ is the
  // same key and `+` an ASCII fallback) is N days after the outbound; the trailing time,
  // /N, /D and ‡airline qualifiers apply exactly as they do on a normal availability entry.
  // Every date resolves relative to the LAST displayed availability's date, not today.
  function returnAvailability(dayStr, monStr, dayOnly, sign, deltaStr, timeNum, ampm, stops, airline){
    const last = state.lastAvail;
    if(!last){ printErr('NO AVAILABILITY DISPLAY IN CONTEXT - ENTER AVAIL FIRST'); return; }
    const base = last.dinfo.date;
    let dinfo;
    if(dayStr && monStr) dinfo = parseDateAfter(dayStr, monStr, base);
    else if(dayOnly) dinfo = parseDayAfter(dayOnly, base);
    else if(sign) dinfo = shiftDate(base, parseInt(deltaStr,10));
    else dinfo = shiftDate(base, 0);
    if(!dinfo){ printErr('INVALID DATE - CHECK ENTRY AND REENTER'); return; }
    showAvailability(dinfo, last.dest, last.orig, timeNum, ampm, stops, airline);
  }

  // Apply a departure-time and/or airline filter, then renumber lines from 1 (real Sabre
  // renumbers a filtered display, so sell line numbers always refer to what's on screen).
  // Nonstops stand alone; the connection legs after them are kept or dropped as consecutive
  // pairs, since half a connection is useless - a pair passes the time filter on its first
  // leg's departure and the airline filter only if both legs match.
  function filterFlights(flights, numNonstops, minDep, nonstopOnly, airline){
    const groups = flights.slice(0, numNonstops).map(f => [f]);
    const tail = flights.slice(numNonstops);
    for(let i=0; i<tail.length; i+=2) groups.push(tail.slice(i, i+2));
    const kept = [];
    for(const g of groups){
      if(minDep !== null && g[0].dep < minDep) continue;
      if(nonstopOnly && g.length > 1) continue;
      if(airline && g.some(f => f.airline !== airline)) continue;
      kept.push(...g);
    }
    return kept.map((f, i) => ({ ...f, line: i+1 }));
  }

  function showAvailability(dinfo, orig, dest, timeNum, ampm, stops, airline){
    const nonstopOnly = !!stops;   // /N (non-stop) and /D (direct): every generated flight is a single nonstop leg
    let minDep = null;
    if(timeNum){
      minDep = parseClock(timeNum, ampm || '');
      if(minDep === null){ printErr('INVALID TIME - CHECK ENTRY AND REENTER'); return; }
    }

    const seed = hashStr(`${orig}${dest}${dinfo.day}${dinfo.mon}${dinfo.year}`);
    const rng = mulberry32(seed);
    const numFlights = 5 + Math.floor(rng()*4);
    let flights = [];
    let dep = 300 + Math.floor(rng()*90);
    for(let i=0;i<numFlights;i++){
      flights.push({ line:i+1, ...genFlight(rng, dep, orig, dest, dinfo.date) });
      dep += 55 + Math.floor(rng()*95);
      if(dep > 1380) dep = 300 + Math.floor(rng()*60);
    }

    // Always append exactly 2 workable connections (4 more lines: 2 legs each) after the
    // nonstops, continuing to draw from the same RNG stream (search stays one deterministic
    // sequence per orig/dest/date). Keeping them last means line 1 is always a nonstop for
    // every route/date. Each pair of lines is a real, separately-numbered flight - nothing
    // marks them as "connectable"; the agent reads the city pairs/times like on real Sabre.
    const airportCodes = typeof AIRPORTS !== 'undefined' ? Object.keys(AIRPORTS) : [];
    let nextLine = numFlights+1;
    for(let i=0;i<2;i++){
      let via = orig;
      if(airportCodes.length){
        let firstUVia = 0;
        for(let tries=0; tries<10 && (via===orig || via===dest); tries++){
          const uVia = rng();
          if(tries === 0) firstUVia = uVia;
          via = airportCodes[Math.floor(uVia*airportCodes.length)];
        }
        // Same draws as always (stream untouched), but the connection point is a real hub
        // that makes geographic sense for this city pair, never a random airstrip.
        const hubs = viaCandidates(orig, dest);
        if(hubs.length) via = hubs[Math.floor(firstUVia*hubs.length)];
      }
      const dep1 = 300 + Math.floor(rng()*600);
      const leg1 = genFlight(rng, dep1, orig, via, dinfo.date);
      // Layover always clears whatever MCT this specific via-airport requires (domestic or
      // international) so these 2 generated connections stay guaranteed-sellable regardless
      // of which via-airport got picked above - the +15 floor plus the existing 135-wide
      // spread keeps the same "generous, obviously workable" feel the flat 45-180 range had.
      const mct = requiredMct(orig, via, dest);
      const layover = mct + 15 + Math.floor(rng()*135);
      const leg2 = genFlight(rng, leg1.arr + layover, via, dest, dinfo.date);
      flights.push({ line: nextLine++, ...leg1 });
      flights.push({ line: nextLine++, ...leg2 });
    }
    // Filters apply AFTER generation, never during it - the rng stream (and so every
    // unfiltered search's flights) stays byte-for-byte identical, filtered or not.
    if(minDep !== null || airline || nonstopOnly){
      flights = filterFlights(flights, numFlights, minDep, nonstopOnly, airline);
      if(!flights.length){ printErr('NO AVAILABILITY FOR REQUESTED CRITERIA'); return; }
    }
    state.lastAvail = { orig, dest, dinfo, flights };

    print(`** AIR AVAILABILITY **  ${orig}-${dest}  ${dinfo.day}${dinfo.mon}${dinfo.year}  ${dinfo.weekday}`, 'hd');
    print(`  ${cityName(orig)}  TO  ${cityName(dest)}`, 'dim');
    if(minDep !== null || airline || nonstopOnly){
      const applied = [];
      if(minDep !== null) applied.push(`DEPARTING AFTER ${minutesToClock(minDep)}`);
      if(nonstopOnly) applied.push(stops === 'N' ? 'NON-STOP ONLY' : 'DIRECT ONLY');
      if(airline) applied.push(`AIRLINE ${airline}`);
      print(`  FILTERED: ${applied.join(', ')}`, 'dim');
    }
    printBlank();
    // Built from the same field widths as the data rows below (not hand-counted spaces)
    // so the header can't drift out of alignment with them - see the seat map header's
    // identical rationale.
    print(` ${pad('LN',2)} ${pad('FLT',7)}  ${pad('RTE',6)}  ${CLASSES.map(c=>pad(c,3)).join('')} ${pad('DEP',6)} ${pad('ARR',8)} EQP`, 'dim');
    for(const f of flights){
      const classStr = f.classAvail.map(c => pad(c.cls + c.seats, 3)).join('');
      print(` ${pad(f.line,2)} ${f.airline} ${pad(f.flightNum,4)}  ${f.orig}${f.dest}  ${classStr} ${pad(minutesToClock(f.dep),6)} ${pad(formatArrival(f.dep,f.arr),8)} ${f.equip}`);
      if(f.operatingAirline){
        print(`      OPERATED BY ${AIRLINE_NAMES[f.operatingAirline] || f.operatingAirline} (${f.operatingAirline}${f.operatingFlightNum})`, 'dim');
      }
    }
    printBlank();
    print('SELL WITH: 0{LINE}{CLASS}{SEATS}   e.g. 0' + flights[0].line + 'Y1', 'dim');
    print('SELL CONNECTION: 0{SEATS}{CLASS}{LINE}{CLASS}{LINE}   e.g. 02Y' + flights[0].line + 'Y' + flights[flights.length-1].line, 'dim');
  }

  // Real Sabre's schedule display: identical entry shape to availability ("S" instead of
  // "A"/"1"), but shows what flies across a several-day window - no booking classes/seat
  // counts, since it's not tied to sellable inventory. Reuses genAvailability's exact
  // per-date seeding/generation (same hashStr/mulberry32/genFlight calls) once per date in
  // the window rather than a second, disconnected formula - so a date also covered by an
  // availability search on the same route shows the literal same flights here, just without
  // the booking columns. Nonstop only - connections are an availability/booking-time
  // concept, not a schedule-lookup one.
  function genSchedule(dayStr, monStr, orig, dest){
    if(orig === dest){ printErr('FORMAT - ORIGIN AND DESTINATION CANNOT BE THE SAME'); return; }
    const startInfo = parseDate(dayStr, monStr);
    if(!startInfo){ printErr('INVALID DATE - CHECK ENTRY AND REENTER'); return; }

    const days = [];
    for(let i=0;i<7;i++){
      const d = new Date(startInfo.date.getTime());
      d.setDate(d.getDate()+i);
      days.push({ day: d.getDate(), mon: MONTHS[d.getMonth()], year: d.getFullYear(), weekday: WEEKDAYS[d.getDay()], date: d });
    }

    print(`** SCHEDULE **  ${orig}-${dest}  ${days[0].day}${days[0].mon}${days[0].year} - ${days[6].day}${days[6].mon}${days[6].year}`, 'hd');
    print(`  ${cityName(orig)}  TO  ${cityName(dest)}`, 'dim');
    for(const day of days){
      const seed = hashStr(`${orig}${dest}${day.day}${day.mon}${day.year}`);
      const rng = mulberry32(seed);
      const numFlights = 5 + Math.floor(rng()*4);
      let dep = 300 + Math.floor(rng()*90);
      printBlank();
      print(`${pad(day.day,2)}${day.mon} ${day.weekday}`, 'hd');
      print(`  FLT       DEP    ARR      ELAPSED EQP`, 'dim');
      for(let i=0;i<numFlights;i++){
        const f = genFlight(rng, dep, orig, dest, day.date);
        const elapsed = `${Math.floor(f.duration/60)}:${String(f.duration%60).padStart(2,'0')}`;
        print(`  ${f.airline} ${pad(f.flightNum,4)}  ${pad(minutesToClock(f.dep),6)} ${pad(formatArrival(f.dep,f.arr),8)} ${pad(elapsed,7)} ${f.equip}`);
        if(f.operatingAirline){
          print(`      OPERATED BY ${AIRLINE_NAMES[f.operatingAirline] || f.operatingAirline} (${f.operatingAirline}${f.operatingFlightNum})`, 'dim');
        }
        dep += 55 + Math.floor(rng()*95);
        if(dep > 1380) dep = 300 + Math.floor(rng()*60);
      }
    }
  }

  // Real-world "flexible date" shopping: a fare-calendar glance across a window around
  // the target date, so an agent/traveler can see which nearby day is cheapest before
  // committing to a specific 1{DD}{MMM}{ORIG}{DEST} search. Modeled on genSchedule's
  // "same shape, different letter" precedent (AF instead of A/S) and deliberately reuses
  // genAvailability's exact per-date seed for each date in the window, so a date here
  // that's also directly searched via A or S shows the literal same flights - same
  // established "one underlying schedule, different view" philosophy. Nonstop only, like
  // schedule (connections are a booking-time concept) - this is read-only, non-bookable
  // shopping, so no PNR interaction and no completeness rule, matching FQ and W/* W/-CC lookups's
  // existing precedent as pure lookups. Each date's fare estimate continues drawing from
  // that date's own local rng (discarded right after that iteration) rather than a
  // separate stream, so it can't affect anything else's generation either.
  function genFlexibleAvailability(dayStr, monStr, orig, dest){
    if(orig === dest){ printErr('FORMAT - ORIGIN AND DESTINATION CANNOT BE THE SAME'); return; }
    const anchor = parseDate(dayStr, monStr);
    if(!anchor){ printErr('INVALID DATE - CHECK ENTRY AND REENTER'); return; }

    const days = [];
    for(let offset=-3; offset<=3; offset++){
      const d = new Date(anchor.date.getTime());
      d.setDate(d.getDate()+offset);
      days.push({ day: d.getDate(), mon: MONTHS[d.getMonth()], year: d.getFullYear(), weekday: WEEKDAYS[d.getDay()], date: d });
    }

    print(`** FLEXIBLE DATE AVAILABILITY **  ${orig}-${dest}  (${days[0].day}${days[0].mon}${days[0].year} - ${days[6].day}${days[6].mon}${days[6].year})`, 'hd');
    print(`  ${cityName(orig)}  TO  ${cityName(dest)}`, 'dim');
    printBlank();
    print(` ${pad('DATE',11)} ${pad('DAY',5)} ${pad('LOWEST FARE',13)} ${pad('CLASS',6)} NONSTOPS`, 'dim');
    for(const day of days){
      const seed = hashStr(`${orig}${dest}${day.day}${day.mon}${day.year}`);
      const rng = mulberry32(seed);
      const numFlights = 5 + Math.floor(rng()*4);
      let dep = 300 + Math.floor(rng()*90);
      const flights = [];
      for(let i=0;i<numFlights;i++){
        flights.push(genFlight(rng, dep, orig, dest, day.date));
        dep += 55 + Math.floor(rng()*95);
        if(dep > 1380) dep = 300 + Math.floor(rng()*60);
      }
      // Same distance-roll-then-per-class-multiplier approach fareQuoteShop uses.
      const dist = fareDistance(orig, dest, FARE_FORMULA.distanceMin + Math.floor(rng()*FARE_FORMULA.distanceRange));
      let best = null;
      for(const f of flights){
        for(const c of f.classAvail){
          if(c.seats <= 0) continue;
          const mult = CLASS_FARE_MULT[c.cls] || 1.4;
          const fare = Math.round((FARE_FORMULA.baseFareCoefficient + dist*FARE_FORMULA.baseFarePerMile) * mult);
          if(!best || fare < best.fare) best = { fare, cls: c.cls };
        }
      }
      const dateStr = `${pad(day.day,2)}${day.mon}${day.year}`;
      const fareStr = best ? `USD ${best.fare.toFixed(2)}` : 'SOLD OUT';
      const clsStr = best ? best.cls : '-';
      print(` ${pad(dateStr,11)} ${pad(day.weekday,5)} ${pad(fareStr,13)} ${pad(clsStr,6)} ${numFlights}`);
    }
    printBlank();
    print(`INDICATIVE BASE FARE ONLY - SEARCH THAT DATE (1{DD}{MMM}${orig}${dest}) TO VIEW/BOOK`, 'dim');
  }

  function sellFromAvail(lineNum, cls, seats){
    if(!state.lastAvail){ printErr('NO AVAILABILITY DISPLAY IN CONTEXT - ENTER AVAIL FIRST'); return; }
    const f = state.lastAvail.flights.find(fl => fl.line === lineNum);
    if(!f){ printErr('INVALID LINE NUMBER - CHECK ENTRY AND REENTER'); return; }
    const cinfo = f.classAvail.find(c => c.cls === cls.toUpperCase());
    if(!cinfo){ printErr(`CLASS ${cls.toUpperCase()} NOT OFFERED ON THIS FLIGHT`); return; }

    // A class at exactly 0 remaining sells as a waitlist request (HL) instead of being
    // blocked outright - matches how a real GDS lets you request a closed class. Partial
    // shortfalls (some seats left, just not enough for this request) still hard-block below,
    // to keep the "how many can I actually get right now" signal meaningful.
    if(cinfo.seats === 0){
      const seg = {
        airline: f.airline, flightNum: f.flightNum, cls: cls.toUpperCase(), seats,
        dinfo: state.lastAvail.dinfo, orig: f.orig, dest: f.dest,
        dep: f.dep, arr: f.arr, status: 'HL', equip: f.equip,
        operatingAirline: f.operatingAirline, operatingFlightNum: f.operatingFlightNum
      };
      state.pnr.segments.push(seg);
      print(`SEGMENT WAITLISTED - ${formatSegmentShort(seg)}`);
      logActivity(`SEGMENT WAITLISTED - ${formatSegmentShort(seg)}`);
      invalidatePricing();
      refreshAndPrintPNR();
      return;
    }
    if(seats > cinfo.seats){ printErr(`UNABLE - ONLY ${cinfo.seats} SEAT(S) AVAILABLE IN CLASS ${cls.toUpperCase()}`); return; }

    const seg = {
      airline: f.airline, flightNum: f.flightNum, cls: cls.toUpperCase(), seats,
      dinfo: state.lastAvail.dinfo, orig: f.orig, dest: f.dest,
      dep: f.dep, arr: f.arr, status: 'HK', equip: f.equip,
      operatingAirline: f.operatingAirline, operatingFlightNum: f.operatingFlightNum
    };
    state.pnr.segments.push(seg);
    cinfo.seats -= seats;
    print(`SEGMENT SOLD - ${formatSegmentShort(seg)}`);
    logActivity(`SEGMENT SOLD - ${formatSegmentShort(seg)}`);
    invalidatePricing();
    refreshAndPrintPNR();
  }

  // Real Sabre connection sell: "0{SEATS}{CLASS1}{LINE1}{CLASS2}{LINE2}" - the agent
  // picks two lines from the display whose cities/times work as a connection (nothing
  // in the display marks them as connectable) and sells both in one entry.
  function sellConnection(seats, cls1, line1Num, cls2, line2Num){
    if(!state.lastAvail){ printErr('NO AVAILABILITY DISPLAY IN CONTEXT - ENTER AVAIL FIRST'); return; }
    const f1 = state.lastAvail.flights.find(fl => fl.line === line1Num);
    const f2 = state.lastAvail.flights.find(fl => fl.line === line2Num);
    if(!f1 || !f2){ printErr('INVALID LINE NUMBER - CHECK ENTRY AND REENTER'); return; }
    if(f1.dest !== f2.orig){ printErr(`INVALID CONNECTION - ${f1.dest} DOES NOT MATCH ${f2.orig}`); return; }
    const mct = requiredMct(f1.orig, f1.dest, f2.dest);
    const actualGap = f2.dep - f1.arr;
    if(actualGap < mct){ printErr(`UNABLE - MINIMUM CONNECTING TIME NOT MET AT ${f1.dest} (MCT ${mct} MIN, ONLY ${actualGap} MIN AVAILABLE)`); return; }

    const legs = [ {flight:f1, cls:cls1.toUpperCase()}, {flight:f2, cls:cls2.toUpperCase()} ];
    // Validate both legs before mutating anything, so a shortfall on the second leg
    // never leaves the PNR half-sold.
    const cinfos = [];
    for(const {flight, cls} of legs){
      const cinfo = flight.classAvail.find(c => c.cls === cls);
      if(!cinfo){ printErr(`CLASS ${cls} NOT OFFERED ON THIS FLIGHT`); return; }
      if(cinfo.seats > 0 && seats > cinfo.seats){ printErr(`UNABLE - ONLY ${cinfo.seats} SEAT(S) AVAILABLE IN CLASS ${cls}`); return; }
      cinfos.push(cinfo);
    }

    // Married segments: the two legs are tagged with a shared group id so cancelElements
    // can later require both be cancelled together, matching real Sabre. Marriage is only
    // ever created here - the one place two segments are known to belong to one itinerary.
    const marriedGroup = state.nextMarriedGroupId++;
    legs.forEach(({flight, cls}, i) => {
      const cinfo = cinfos[i];
      const waitlisted = cinfo.seats === 0;
      const seg = {
        airline: flight.airline, flightNum: flight.flightNum, cls, seats,
        dinfo: state.lastAvail.dinfo, orig: flight.orig, dest: flight.dest,
        dep: flight.dep, arr: flight.arr, status: waitlisted ? 'HL' : 'HK', equip: flight.equip,
        operatingAirline: flight.operatingAirline, operatingFlightNum: flight.operatingFlightNum,
        marriedGroup
      };
      state.pnr.segments.push(seg);
      if(!waitlisted) cinfo.seats -= seats;
      const label = waitlisted ? 'SEGMENT WAITLISTED' : 'SEGMENT SOLD';
      print(`${label} - ${formatSegmentShort(seg)}`);
      logActivity(`${label} - ${formatSegmentShort(seg)}`);
    });
    invalidatePricing();
    refreshAndPrintPNR();
  }

  function directSell(airline, flightNum, cls, dayStr, monStr, orig, dest, statusCode, seats){
    if(orig === dest){ printErr('FORMAT - ORIGIN AND DESTINATION CANNOT BE THE SAME'); return; }
    const dinfo = parseDate(dayStr, monStr);
    if(!dinfo){ printErr('INVALID DATE - CHECK ENTRY AND REENTER'); return; }
    const seed = hashStr(`${airline}${flightNum}${orig}${dest}${dinfo.day}${dinfo.mon}`);
    const rng = mulberry32(seed);
    const dep = 300 + Math.floor(rng()*900);
    const arr = dep + 65 + Math.floor(rng()*220);
    const equip = EQUIP[Math.floor(rng()*EQUIP.length)];
    const seg = {
      airline: airline.toUpperCase(), flightNum: parseInt(flightNum,10), cls: cls.toUpperCase(), seats,
      dinfo, orig, dest, dep, arr, status: (statusCode||'HK').toUpperCase(), equip
    };
    state.pnr.segments.push(seg);
    print(`SEGMENT SOLD - ${formatSegmentShort(seg)}`);
    logActivity(`SEGMENT SOLD - ${formatSegmentShort(seg)}`);
    invalidatePricing();
    refreshAndPrintPNR();
  }

  // Shared by every path that stales out a fare quote/ticket (sell, cancel, schedule
  // change): snapshots the outgoing pricing/tickets into priorPricing/priorTickets - but
  // only when the PNR was actually ticketed (both set), since there's nothing meaningful to
  // exchange from a merely-priced-but-not-ticketed PNR - before clearing them, so a later
  // WFR{TICKET#} exchange can still reference what the passenger already paid.
  function clearPricingAndTickets(p){
    if(p.pricing && p.tickets.length){
      p.priorTickets = p.tickets;
      p.priorPricing = p.pricing;
    }
    p.pricing = null;
    p.tickets = [];
  }

  function invalidatePricing(){
    const hadPricing = !!state.pnr.pricing;
    const hadTickets = state.pnr.tickets.length > 0;
    clearPricingAndTickets(state.pnr);
    if(hadPricing){
      print('FARE QUOTE INVALIDATED - ITINERARY CHANGED, RE-PRICE WITH WP', 'dim');
      logActivity('FARE QUOTE INVALIDATED - ITINERARY CHANGED');
    }
    if(hadTickets){
      print('TICKETS VOIDED - ITINERARY CHANGED, REISSUE WITH W‡PQ1‡F... OR EXCHANGE WITH WFR AFTER RE-PRICING', 'dim');
      logActivity('TICKETS VOIDED - ITINERARY CHANGED');
    }
  }

  function formatSegmentShort(seg){
    const oprSuffix = seg.operatingAirline ? `  OPR BY ${seg.operatingAirline}${seg.operatingFlightNum}` : '';
    return `${seg.airline}${seg.flightNum} ${seg.cls} ${seg.dinfo.day}${seg.dinfo.mon} ${seg.orig}${seg.dest} ${seg.status}${seg.seats}  ${minutesToClock(seg.dep)} ${formatArrival(seg.dep, seg.arr)}${oprSuffix}`;
  }

  // ---------- pricing (WP / WPNCS) ----------
  // Real Sabre's "FQ" entry: a bare fare quote by city pair, independent of any PNR/
  // itinerary - unlike priceItinerary below, there's no segment to derive a fare from, so
  // this seeds off the route only and reuses the same shared spec constants (FARE_FORMULA/
  // CLASS_FARE_MULT/TAX_POOL) via its own parallel calculation, one indicative total per
  // booking class. Purely informational - no PNR mutation, no activity log entry, matching
  // W/* and W/-CC lookups' existing precedent as pure lookups with no PNR side effects.
  // Shared by fareQuoteShop's /{CLASS} rule view and priceItinerary's post-total FARE
  // RULES block, so the two can't drift apart on which fields they show. Cancellation
  // fee only means anything for a refundable fare (a nonrefundable fare is already
  // blocked from TKTR entirely, regardless of what this field holds) - shown as N/A
  // rather than a misleading dollar figure when refundable is false. Minimum/maximum
  // stay are informational only, same "no booking-time enforcement" precedent as
  // baggage allowance - this app doesn't model return-trip stay-duration checking.
  function fareRulesLines(rules){
    const cancelText = rules.refundable ? `USD ${rules.cancellationFee.toFixed(2)}` : 'N/A - NONREFUNDABLE';
    const minStayText = rules.minStayDays === 0 ? 'NONE' : `${rules.minStayDays} NIGHTS`;
    return [
      `  CHANGE FEE                  USD ${rules.changeFee.toFixed(2)}`,
      `  CANCELLATION FEE            ${cancelText}`,
      `  REFUNDABLE                  ${rules.refundable ? 'YES' : 'NO'}`,
      `  MINIMUM STAY                 ${minStayText}`,
      `  MAXIMUM STAY                 ${rules.maxStayDays} DAYS`,
      `  ADVANCE PURCHASE REQUIRED   ${rules.advancePurchaseDays} DAYS`,
    ];
  }

  function fareQuoteShop(orig, dest, cls){
    if(orig === dest){ printErr('FORMAT - ORIGIN AND DESTINATION CANNOT BE THE SAME'); return; }
    if(cls && !CLASSES.includes(cls)){ printErr(`UNKNOWN BOOKING CLASS ${cls} - VALID: ${CLASSES.join(' ')}`); return; }

    if(cls){
      const rules = FARE_RULES[cls];
      print(`** FARE RULES **  ${orig}-${dest}  CLASS ${cls}`, 'hd');
      print(`  ${cityName(orig)}  TO  ${cityName(dest)}`, 'dim');
      printBlank();
      if(rules){
        for(const line of fareRulesLines(rules)) print(line);
        print(`  BAGGAGE ALLOWANCE           ${baggageAllowanceText(cls)}`);
      } else {
        print('  NO FARE RULE DATA ON FILE FOR THIS CLASS', 'dim');
      }
      printBlank();
      print('INDICATIVE ONLY - ACTUAL RULES APPLY AFTER WP', 'dim');
      return;
    }

    const rng = mulberry32(hashStr(`FQ${orig}${dest}`));
    const dist = fareDistance(orig, dest, FARE_FORMULA.distanceMin + Math.floor(rng()*FARE_FORMULA.distanceRange));

    print(`** FARE QUOTE SHOP **  ${orig}-${dest}`, 'hd');
    print(`  ${cityName(orig)}  TO  ${cityName(dest)}`, 'dim');
    printBlank();
    print('CLS  BASE FARE    TAXES/FEES    TOTAL', 'dim');
    for(const cls of CLASSES){
      const mult = CLASS_FARE_MULT[cls] || 1.4;
      const baseFare = Math.round((FARE_FORMULA.baseFareCoefficient + dist*FARE_FORMULA.baseFarePerMile) * mult);

      const numTaxes = FARE_FORMULA.minTaxes + Math.floor(rng()*FARE_FORMULA.additionalTaxesRange);
      const pool = (touchesUS(orig, dest) ? TAX_POOL : TAX_POOL_NON_US).slice().sort(() => rng()-0.5).slice(0, numTaxes);
      let taxTotal = 0;
      for(const t of pool){
        taxTotal += Math.round((FARE_FORMULA.taxAmountMin + rng()*FARE_FORMULA.taxAmountRange) * 100)/100;
      }
      taxTotal = Math.round(taxTotal*100)/100;
      const total = Math.round((baseFare + taxTotal)*100)/100;
      print(` ${cls}    USD ${pad(baseFare.toFixed(2),9)}  USD ${pad(taxTotal.toFixed(2),9)}  USD ${total.toFixed(2)}`);
    }
    printBlank();
    print('INDICATIVE ONLY - PRICE THE ACTUAL ITINERARY WITH WP AFTER BOOKING', 'dim');
  }

  function tripType(segments){
    if(segments.length === 1) return 'OW';
    const first = segments[0], last = segments[segments.length-1];
    if(segments.length === 2 && first.orig === last.dest && first.dest === last.orig) return 'RT';
    if(first.orig === last.dest) return 'CT';
    return 'OJ';
  }
  const TRIP_TYPE_LABELS = { OW:'ONE WAY', RT:'ROUND TRIP', CT:'CIRCLE TRIP', OJ:'OPEN JAW' };

  function formatBaggagePieces(pieces){
    if(pieces === undefined || pieces === null) return null;
    if(pieces === 0) return '0PC - NO FREE CHECKED BAGS';
    const kg = Math.round(BAGGAGE_ALLOWANCE.weightLimitLbs / 2.20462);
    return `${pieces}PC (MAX ${BAGGAGE_ALLOWANCE.weightLimitLbs}LB/${kg}KG PER BAG)`;
  }
  function baggageAllowanceText(cls){
    return formatBaggagePieces(BAGGAGE_ALLOWANCE.pieces[cls]);
  }

  function priceItinerary(mode, corpCode, save){
    const p = state.pnr;
    if(p.segments.length === 0){ printErr('UNABLE TO PRICE - NO ITINERARY SEGMENTS'); return; }
    if(p.names.length === 0){ printErr('UNABLE TO PRICE - NAME FIELD REQUIRED PRIOR TO PRICING'); return; }
    const cancelledSeg = p.segments.find(s => s.cancelledByCarrier);
    if(cancelledSeg){ printErr(`UNABLE TO PRICE - ${formatSegmentShort(cancelledSeg)} CANCELLED BY CARRIER - CANCEL THE SEGMENT (X{n}) AND SELL A REPLACEMENT FIRST`); return; }
    let corporate = null;
    if(corpCode){
      corporate = CORPORATE_CODES[corpCode];
      if(!corporate){ printErr(`UNKNOWN CORPORATE CODE ${corpCode} - VALID: ${Object.keys(CORPORATE_CODES).join(' ')}`); return; }
    }

    const seed = hashStr(p.segments.map(s => `${s.airline}${s.flightNum}${s.cls}${s.dinfo.day}${s.dinfo.mon}${s.orig}${s.dest}${s.seats}`).join('|') + mode);
    const rng = mulberry32(seed);

    // Child fare: each seat attributed to a child-tagged passenger (state.pnr.children,
    // set by handleName's (CHD) suffix) prices at fareFormula.childFareMultiplier instead
    // of full fare, same "everyone travels the whole itinerary" simplification every other
    // per-passenger simplification in this app already makes (baggage, fare rules, etc.) -
    // so the same child count applies on every segment. Capped at the segment's own seat
    // count (not just names.length) since an extra, unnamed seat (EXST/CBBG/STCR) can never
    // be a child seat - it has no name, let alone a child-tagged one.
    const childCount = state.pnr.children.length;
    let baseFare = 0;
    for(const s of p.segments){
      const mult = CLASS_FARE_MULT[s.cls] || 1.4;
      const dist = fareDistance(s.orig, s.dest, FARE_FORMULA.distanceMin + Math.floor(rng()*FARE_FORMULA.distanceRange));
      const perSeat = (FARE_FORMULA.baseFareCoefficient + dist*FARE_FORMULA.baseFarePerMile) * mult;
      const childSeats = Math.min(childCount, s.seats);
      const adultSeats = s.seats - childSeats;
      baseFare += Math.round(perSeat * adultSeats) + Math.round(perSeat * FARE_FORMULA.childFareMultiplier * childSeats);
    }
    if(corporate){ baseFare = Math.round(baseFare * (1 - corporate.discount)); }

    const numTaxes = FARE_FORMULA.minTaxes + Math.floor(rng()*FARE_FORMULA.additionalTaxesRange);
    const usTrip = p.segments.some(sg => touchesUS(sg.orig, sg.dest));
    const pool = (usTrip ? TAX_POOL : TAX_POOL_NON_US).slice().sort(() => rng()-0.5).slice(0, numTaxes);
    const taxes = [];
    let taxTotal = 0;
    for(const t of pool){
      const amt = Math.round((FARE_FORMULA.taxAmountMin + rng()*FARE_FORMULA.taxAmountRange) * 100)/100;
      taxes.push({ code:t.code, label:t.label, amount:amt });
      taxTotal += amt;
    }
    taxTotal = Math.round(taxTotal*100)/100;
    const total = Math.round((baseFare + taxTotal)*100)/100;
    const fareBasis = `${p.segments[0].cls}${tripType(p.segments)}`;
    const rules = FARE_RULES[p.segments[0].cls] || null;
    const baggageAllowance = BAGGAGE_ALLOWANCE.pieces[p.segments[0].cls];

    p.pricing = {
      mode, baseFare, taxes, taxTotal, total, fareBasis, currency:'USD', rules, baggageAllowance,
      corporateCode: corporate ? { code: corpCode, label: corporate.label, discount: corporate.discount } : null,
      childCount, saved: !!save,
    };

    print(mode === 'WPNCS' ? '** LOWEST FARE - WPNCS (SUBJECT TO AVAILABILITY) **' : '** ITINERARY PRICING - WP **', 'hd');
    p.segments.forEach((s,i) => print(`  ${i+1}  ${formatSegmentShort(s)}`, 'dim'));
    printBlank();
    print(`FARE BASIS: ${fareBasis}`);
    print(`TRIP TYPE: ${TRIP_TYPE_LABELS[tripType(p.segments)]}`, 'dim');
    if(corporate){ print(`CORPORATE CODE APPLIED - ${corporate.label} (${Math.round(corporate.discount*100)}% DISCOUNT)`, 'dim'); }
    if(childCount){ print(`CHILD FARE APPLIED - ${childCount} PAX (${Math.round((1-FARE_FORMULA.childFareMultiplier)*100)}% OFF BASE)`, 'dim'); }
    print(`BASE FARE      USD ${baseFare.toFixed(2)}`);
    for(const t of taxes){ print(`  ${t.code}   USD ${t.amount.toFixed(2)}   ${t.label}`, 'dim'); }
    print(`TAXES/FEES     USD ${taxTotal.toFixed(2)}`);
    print(`TOTAL          USD ${total.toFixed(2)}`, 'hd');
    if(rules){
      printBlank();
      print('FARE RULES', 'dim');
      for(const line of fareRulesLines(rules)) print(line, 'dim');
    }
    if(baggageAllowance !== undefined){
      printBlank();
      print(`BAGGAGE ALLOWANCE            ${formatBaggagePieces(baggageAllowance)}`, 'dim');
    }
    printBlank();
    print('FARE QUOTE STORED - REQUIRED PRIOR TO TICKETING', 'dim');
    logActivity(`PRICED - ${formatPricingShort(p.pricing)}`);
    refreshAndPrintPNR();
  }

  function formatPricingShort(pr){
    return `${pr.mode}  ${pr.fareBasis}  BASE USD${pr.baseFare.toFixed(2)}  TAX USD${pr.taxTotal.toFixed(2)}  TTL USD${pr.total.toFixed(2)}`;
  }

  // ---------- itinerary/invoice document (EM/EMI/EMT, browser-only render) ----------
  // Real Sabre's EM/EMI/EMT end-transaction variants mail the passenger an
  // itinerary/invoice/e-ticket document. This offline simulator has no real
  // email, so the honest equivalent is opening a formatted, print-ready
  // document in a new tab the user can print or "Save as PDF" - presenting
  // data end_transaction already produced, not a new source of truth.
  function buildItineraryDocument(mode){
    const p = state.pnr;
    const cfg = EMAIL_DOCUMENTS[mode];
    const has = (s) => cfg.sections.includes(s);
    return {
      mode, label: cfg.label,
      pcc: state.pcc, sine: state.sine, issued: new Date(), locator: p.locator,
      passengers: p.names.map((n, i) => ({
        name: n,
        isChild: p.children.some(c => c.pax === i+1),
        infants: p.infants.filter(inf => inf.adult === n),
      })),
      tripType: p.segments.length ? TRIP_TYPE_LABELS[tripType(p.segments)] : null,
      segments: has('segments') ? p.segments : [],
      seats: has('seats') ? p.seats : [],
      ssrs: has('ssrs') ? p.ssrs : [],
      osis: has('osis') ? p.osis : [],
      pricing: has('pricing') ? p.pricing : null,
      formOfPayment: has('formOfPayment') ? p.formOfPayment : null,
      tickets: has('tickets') ? p.tickets : null,
    };
  }

  function escapeHtml(s){
    return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }

  // Deterministic per-carrier accent color/badge - the default stand-in for a
  // real airline logo. If a real logo was dropped into spec/airline-logos/ and
  // baked in via spec/build.py (gitignored, see that folder's README - real
  // airline logos are trademarked/copyrighted assets this repo doesn't ship),
  // it's used instead; airlineLogoHTML() is what call sites actually use.
  function airlineBadgeColor(code){
    return `hsl(${hashStr(code) % 360} 62% 40%)`;
  }
  function airlineBadgeSVG(code){
    const label = escapeHtml(code);
    return `<svg class="carrier-badge" viewBox="0 0 44 44" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${label}">
      <rect width="44" height="44" rx="10" fill="${airlineBadgeColor(code)}"/>
      <path d="M22 7 L25.4 18.5 L36 22 L25.4 24 L23 35 L21 24 L9 22 L20.6 18.5 Z" fill="#ffffff" opacity=".22"/>
      <text x="22" y="27" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="15" font-weight="700" fill="#fff">${label}</text>
    </svg>`;
  }
  function airlineLogoHTML(code){
    const dataUri = typeof AIRLINE_LOGOS !== 'undefined' ? AIRLINE_LOGOS[code] : null;
    return dataUri
      ? `<img class="carrier-badge" src="${escapeHtml(dataUri)}" alt="${escapeHtml(code)}">`
      : airlineBadgeSVG(code);
  }
  function formatDuration(mins){
    return `${Math.floor(mins/60)}H ${String(mins%60).padStart(2,'0')}M`;
  }

  function renderItineraryDocumentHTML(doc){
    const e = escapeHtml;
    const issuedStr = `${doc.issued.getDate()} ${MONTHS[doc.issued.getMonth()]} ${doc.issued.getFullYear()}`;

    const passengersHtml = doc.passengers.map(p => {
      const infantsHtml = p.infants.map(inf => `<div class="pax-sub">+ INFANT ${e(inf.surname)}/${e(inf.given)} &nbsp; DOB ${e(inf.dob)}</div>`).join('');
      const childBadge = p.isChild ? ' <span class="dim">(CHILD FARE)</span>' : '';
      return `<div class="pax-row"><div class="pax-name">${e(p.name)}${childBadge}</div>${infantsHtml}</div>`;
    }).join('') || '<div class="dim">NO PASSENGERS ON FILE</div>';

    const seatsBySeg = {};
    for(const s of doc.seats){
      (seatsBySeg[s.segIdx] = seatsBySeg[s.segIdx] || []).push(s.seat);
    }
    const airportBlock = (code) => {
      const a = typeof AIRPORTS !== 'undefined' ? AIRPORTS[code] : null;
      return a
        ? `<div class="leg-airport">${e(a[0])} (${e(code)})</div><div class="leg-sub">${e(a[1])}, ${e(a[2])}</div>`
        : `<div class="leg-airport">${e(cityName(code))}</div>`;
    };
    const segmentsHtml = doc.segments.map((s, i) => {
      const statusLabel = SEGMENT_STATUS_LABELS[s.status] || s.status;
      const statusClass = s.status === 'HK' ? 'ok' : s.status === 'UN' ? 'cancelled' : 'wait';
      const seatList = (seatsBySeg[i] || []).join(', ');
      const airlineFull = AIRLINE_NAMES[s.airline] || s.airline;
      return `
        <div class="flight-card">
          <div class="flight-card-head">
            <span>FLIGHT ${i+1} &mdash; ${e(s.dinfo.weekday)}, ${e(s.dinfo.day)} ${e(s.dinfo.mon)} ${e(s.dinfo.year)}</span>
            <span class="status-pill ${statusClass}">${e(statusLabel)}</span>
          </div>
          <div class="flight-card-route">${e(cityName(s.orig))} to ${e(cityName(s.dest))}</div>
          <div class="flight-card-body">
            <div class="carrier-col">
              ${airlineLogoHTML(s.airline)}
              <div class="carrier-name">${e(airlineFull)}</div>
              <div class="flight-num">${e(s.airline)}${e(s.flightNum)} &nbsp; CLASS ${e(s.cls)}</div>
              ${s.operatingAirline ? `<div class="flight-num">OPERATED BY ${e(AIRLINE_NAMES[s.operatingAirline] || s.operatingAirline)} ${e(s.operatingAirline)}${e(s.operatingFlightNum)}</div>` : ''}
            </div>
            <div class="leg-col">
              <div class="leg-label">DEPART</div>
              ${airportBlock(s.orig)}
              <div class="leg-time">${minutesToClock(s.dep)}</div>
            </div>
            <div class="leg-col">
              <div class="leg-label">ARRIVE</div>
              ${airportBlock(s.dest)}
              <div class="leg-time">${e(formatArrival(s.dep, s.arr))}</div>
            </div>
            <div class="info-col">
              <div>DURATION <strong>${formatDuration(s.arr - s.dep)}</strong></div>
              <div>AIRCRAFT <strong>${s.equip ? e(s.equip) : '&mdash;'}</strong></div>
              <div>SEAT(S) <strong>${e(seatList) || '&mdash;'}</strong></div>
            </div>
          </div>
        </div>`;
    }).join('');

    let ssrBlock = '';
    if(doc.ssrs && doc.ssrs.length){
      ssrBlock = `
        <div class="doc-card">
          <div class="doc-card-head">SPECIAL SERVICE REQUESTS</div>
          <div class="doc-card-body req-list">${doc.ssrs.map(r => `<div class="req-row">${e(r.text)}</div>`).join('')}</div>
        </div>`;
    }

    let osiBlock = '';
    if(doc.osis && doc.osis.length){
      osiBlock = `
        <div class="doc-card">
          <div class="doc-card-head">OTHER SERVICE INFORMATION</div>
          <div class="doc-card-body req-list">${doc.osis.map(o => `<div class="req-row">${e(o.text)}</div>`).join('')}</div>
        </div>`;
    }

    let pricingBlock = '';
    if(doc.pricing){
      const pr = doc.pricing;
      const taxRows = pr.taxes.map(t => `<tr><td>${e(t.code)} ${e(t.label)}</td><td class="amt">USD ${t.amount.toFixed(2)}</td></tr>`).join('');
      const rulesHtml = pr.rules ? `
        <div class="rules-line">CHANGE FEE USD ${pr.rules.changeFee.toFixed(2)} &nbsp; CANCELLATION FEE ${pr.rules.refundable ? 'USD ' + pr.rules.cancellationFee.toFixed(2) : 'N/A'} &nbsp; REFUNDABLE ${pr.rules.refundable ? 'YES' : 'NO'}</div>
        <div class="rules-line">MIN STAY ${pr.rules.minStayDays === 0 ? 'NONE' : pr.rules.minStayDays + ' NIGHTS'} &nbsp; MAX STAY ${pr.rules.maxStayDays} DAYS &nbsp; ADVANCE PURCHASE ${pr.rules.advancePurchaseDays} DAYS</div>` : '';
      const baggageHtml = formatBaggagePieces(pr.baggageAllowance) ? `
        <div class="rules-line">BAGGAGE ALLOWANCE ${e(formatBaggagePieces(pr.baggageAllowance))}</div>` : '';
      pricingBlock = `
        <div class="doc-card">
          <div class="doc-card-head">FARE SUMMARY</div>
          <table class="doc-table">
            <tbody>
              <tr><td>BASE FARE</td><td class="amt">USD ${pr.baseFare.toFixed(2)}</td></tr>
              ${taxRows}
              <tr><td>TAXES / FEES</td><td class="amt">USD ${pr.taxTotal.toFixed(2)}</td></tr>
              <tr class="total"><td>TOTAL</td><td class="amt">USD ${pr.total.toFixed(2)}</td></tr>
            </tbody>
          </table>
          ${rulesHtml}
          ${baggageHtml}
        </div>`;
    }

    let paymentBlock = '';
    if(doc.formOfPayment){
      paymentBlock = `
        <div class="doc-card">
          <div class="doc-card-head">FORM OF PAYMENT</div>
          <div class="doc-card-body">${e(doc.formOfPayment.display)}</div>
        </div>`;
    }

    let ticketsBlock = '';
    if(doc.tickets !== null){
      ticketsBlock = `
        <div class="doc-card">
          <div class="doc-card-head">TICKETING INFORMATION</div>
          ${doc.tickets.length ? `
          <table class="doc-table">
            <thead><tr><th>ISSUE DATE</th><th>PASSENGER NAME</th><th>TRANSACTION TYPE</th><th>DOCUMENT NUMBER</th></tr></thead>
            <tbody>${doc.tickets.map(t => `<tr><td>${issuedStr}</td><td>${e(t.passenger)}${t.isInfant ? ' (INFANT)' : ''}</td><td>Electronic Ticket</td><td class="mono">${e(t.ticketNum)}</td></tr>`).join('')}</tbody>
          </table>` : `<div class="doc-card-body dim">NOT YET TICKETED${doc.mode === 'EMT' ? ' &mdash; TICKET WITH W‡PQ1‡F... BEFORE THIS DOCUMENT REFLECTS ISSUED TICKETS' : ''}</div>`}
        </div>`;
    }

    return `<!doctype html>
<html><head><meta charset="utf-8"><title>${e(doc.label)} - ${e(doc.locator || 'GDS TRAINER')}</title>
<style>
  *{ box-sizing:border-box; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
  body{ font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif; color:#1c2430; background:#f4f6f8; margin:0; padding:28px 16px 60px; }
  .doc{ max-width:760px; margin:0 auto; background:#fff; border:1px solid #d7dee6; border-radius:10px; overflow:hidden; box-shadow:0 1px 3px rgba(0,0,0,.08); }
  .doc-head{ display:flex; align-items:center; justify-content:space-between; background:#0b5fae; color:#fff; padding:16px 22px; }
  .brand{ display:flex; align-items:center; gap:8px; font-weight:700; letter-spacing:.5px; font-size:15px; }
  .brand-mark{ width:20px; height:20px; }
  .doc-type{ font-size:11px; font-weight:700; letter-spacing:1.5px; background:rgba(255,255,255,.18); padding:5px 10px; border-radius:4px; }
  .doc-meta{ display:flex; flex-wrap:wrap; gap:22px; padding:14px 22px; background:#eaf3fc; border-bottom:1px solid #d7dee6; font-size:12px; }
  .meta-label{ display:block; color:#5b6472; font-size:10px; letter-spacing:.5px; margin-bottom:2px; }
  .meta-value{ font-weight:600; color:#1c2430; }
  .meta-value.mono{ font-family:'Courier New',monospace; letter-spacing:1px; }
  #printBtn{ margin:16px 22px 0; padding:8px 16px; font:inherit; font-weight:600; color:#0b5fae; background:#fff; border:1px solid #0b5fae; border-radius:5px; cursor:pointer; }
  #printBtn:hover{ background:#eaf3fc; }
  section{ padding:18px 22px 4px; }
  h2{ font-size:11px; letter-spacing:1px; color:#5b6472; margin:0 0 10px; text-transform:uppercase; }
  .pax-list{ display:flex; flex-direction:column; gap:6px; }
  .pax-row{ font-size:13px; }
  .pax-name{ font-weight:700; }
  .pax-sub{ color:#5b6472; font-size:11px; margin-left:12px; }
  .dim{ color:#8a93a1; font-size:12px; }
  .flight-card{ border:1px solid #d7dee6; border-radius:8px; margin-bottom:14px; overflow:hidden; }
  .flight-card-head{ display:flex; justify-content:space-between; align-items:center; background:#0b5fae; color:#fff; padding:9px 14px; font-size:12px; font-weight:600; letter-spacing:.4px; }
  .status-pill{ font-size:10px; font-weight:700; letter-spacing:.5px; padding:3px 9px; border-radius:20px; }
  .status-pill.ok{ background:#e6f4ea; color:#1e7e34; }
  .status-pill.wait{ background:#fff4e0; color:#946200; }
  .status-pill.cancelled{ background:#fbe1e1; color:#a3241f; }
  .flight-card-route{ background:#eaf3fc; color:#33414f; font-size:11px; padding:7px 14px; border-bottom:1px solid #d7dee6; }
  .flight-card-body{ display:grid; grid-template-columns:110px 1fr 1fr 130px; gap:14px; padding:14px; }
  .carrier-col{ display:flex; flex-direction:column; align-items:flex-start; gap:6px; }
  .carrier-badge{ width:40px; height:40px; object-fit:contain; border-radius:6px; }
  .carrier-name{ font-size:10px; font-weight:600; color:#33414f; line-height:1.3; }
  .flight-num{ font-size:10px; color:#5b6472; }
  .leg-label{ font-size:9px; letter-spacing:1px; color:#8a93a1; margin-bottom:2px; }
  .leg-airport{ font-size:12px; font-weight:600; }
  .leg-sub{ font-size:10px; color:#5b6472; }
  .leg-time{ font-size:15px; font-weight:700; color:#0b5fae; margin-top:4px; }
  .info-col{ font-size:10px; color:#5b6472; display:flex; flex-direction:column; gap:5px; }
  .info-col strong{ color:#1c2430; }
  .doc-card{ margin:0 22px 18px; border:1px solid #d7dee6; border-radius:8px; overflow:hidden; }
  .doc-card-head{ background:#0b5fae; color:#fff; font-size:11px; font-weight:700; letter-spacing:1px; padding:8px 14px; }
  .doc-card-body{ padding:12px 14px; font-size:12px; }
  .req-list .req-row{ padding:6px 0; }
  .req-list .req-row + .req-row{ border-top:1px solid #e5e9ef; }
  table.doc-table{ width:100%; border-collapse:collapse; font-size:12px; }
  table.doc-table td, table.doc-table th{ padding:8px 14px; text-align:left; border-bottom:1px solid #e5e9ef; }
  table.doc-table th{ font-size:10px; letter-spacing:.5px; color:#5b6472; background:#f7f9fb; }
  table.doc-table .amt{ text-align:right; }
  table.doc-table .mono{ font-family:'Courier New',monospace; }
  table.doc-table tr.total td{ font-weight:700; border-top:2px solid #0b5fae; border-bottom:none; }
  .rules-line{ padding:0 14px 12px; font-size:10px; color:#5b6472; }
  .disclaimer{ margin:22px; padding-top:12px; border-top:1px solid #e5e9ef; color:#8a93a1; font-size:10px; }
  @media print{ body{ background:#fff; padding:0; } .doc{ border:none; box-shadow:none; max-width:100%; border-radius:0; } #printBtn{ display:none; } }
  @media (max-width:640px){ .flight-card-body{ grid-template-columns:1fr 1fr; } .info-col{ grid-column:1 / -1; flex-direction:row; flex-wrap:wrap; gap:14px; } }
</style></head>
<body>
  <div class="doc">
    <div class="doc-head">
      <div class="brand">
        <svg class="brand-mark" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M2 21l21-9L2 3v7l15 2-15 2z" fill="#fff"/></svg>
        <span>GDS TRAINER</span>
      </div>
      <div class="doc-type">${e(doc.label)}</div>
    </div>
    <div class="doc-meta">
      <div><span class="meta-label">RECORD LOCATOR</span><span class="meta-value mono">${e(doc.locator || 'NOT SAVED')}</span></div>
      <div><span class="meta-label">ISSUED</span><span class="meta-value">${issuedStr}</span></div>
      <div><span class="meta-label">AGENT / PCC</span><span class="meta-value">${e(doc.sine || '----')} / ${e(doc.pcc || '----')}</span></div>
    </div>
    <button id="printBtn" onclick="window.print()">PRINT / SAVE AS PDF</button>
    <section>
      <h2>Passenger(s)</h2>
      <div class="pax-list">${passengersHtml}</div>
    </section>
    <section>
      <h2>Itinerary${doc.tripType ? ` <span class="dim" style="font-size:12px;font-weight:400;">— ${e(doc.tripType)}</span>` : ''}</h2>
      ${segmentsHtml || '<div class="dim">NO ITINERARY SEGMENTS</div>'}
    </section>
    ${ssrBlock}
    ${osiBlock}
    ${pricingBlock}
    ${paymentBlock}
    ${ticketsBlock}
    <div class="disclaimer">This is an educational simulation, not connected to any real airline or GDS network - not a real travel document. Any carrier logos shown are for identification only and are not sponsored or endorsed by that airline.</div>
  </div>
</body></html>`;
  }

  function openItineraryDocument(doc){
    const html = renderItineraryDocumentHTML(doc);
    const w = window.open('', '_blank');
    if(!w){ printErr('POP-UP BLOCKED - ALLOW POP-UPS TO VIEW/PRINT THE ITINERARY DOCUMENT'); return; }
    w.document.open();
    w.document.write(html);
    w.document.close();
  }

  // ---------- special service requests / other service info ----------

  // ---------- seat maps ----------
  function getSeatLayout(equip){
    return SEAT_LAYOUTS[equip] || SEAT_LAYOUTS._default;
  }

  // Normalizes a layout into its deck list. Most aircraft are single-deck,
  // so they're wrapped as one unlabeled deck - everything downstream (map
  // generation, printing, the GUI grid, seat validation) only ever has to
  // handle the multi-deck shape. Double-deckers (747/A380) supply their own
  // `decks` array in spec/reference-data.json with non-overlapping row
  // ranges, so a seat's row number alone is enough to find its deck.
  function layoutDecks(layout){
    return layout.decks || [{ label:null, rowStart:1, rows:layout.rows, cols:layout.cols }];
  }

  // Shared 3-char cell template - used for both the header letters and the
  // row symbols so they can't drift out of alignment with each other.
  function seatCell(s){ return ` ${s} `; }

  function getSeatMap(seg){
    const layout = getSeatLayout(seg.equip);
    const decks = layoutDecks(layout);
    const seed = hashStr(`${seg.airline}${seg.flightNum}${seg.dinfo.day}${seg.dinfo.mon}${seg.orig}${seg.dest}SEATMAP`);
    const rng = mulberry32(seed);
    const rows = [];
    const occupied = new Set();
    for(const deck of decks){
      const cols = deck.cols.join('').split('');
      for(let i=0; i<deck.rows; i++){
        const r = deck.rowStart + i;
        const seats = cols.map(col => {
          const occ = rng() < 0.4;
          if(occ) occupied.add(`${r}${col}`);
          return occ;
        });
        rows.push({ num:r, seats, deck });
      }
    }
    return { rows, occupied, layout, decks };
  }

  function seatMapHeaderLine(deck){
    const groups = deck.cols.map(group => group.split('').map(seatCell).join(''));
    return '      ' + groups.join('   ');
  }

  function seatMapRowLine(row, mine){
    let pos = 0;
    const groups = row.deck.cols.map(group => {
      const line = group.split('').map((col, i) => {
        const seatId = `${row.num}${col}`;
        const occ = row.seats[pos + i];
        return seatCell(mine.has(seatId) ? '*' : (occ ? 'X' : '.'));
      }).join('');
      pos += group.length;
      return line;
    });
    return ` ${pad(row.num,3)}  ${groups.join('   ')}`;
  }

  function showSeatMap(n){
    const seg = state.pnr.segments[n-1];
    if(!seg){ printErr('INVALID SEGMENT NUMBER - CHECK ITINERARY'); return; }
    const map = getSeatMap(seg);
    const mine = new Set(state.pnr.seats.filter(s => s.segIdx === n-1).map(s => s.seat));
    print(`SEAT MAP - ${seg.airline}${seg.flightNum}  ${seg.equip || ''}  ${seg.dinfo.day}${seg.dinfo.mon}  ${seg.orig}-${seg.dest}`, 'hd');
    printBlank();
    for(const deck of map.decks){
      if(deck.label) print(deck.label, 'dim');
      print(seatMapHeaderLine(deck), 'dim');
      for(const row of map.rows){
        if(row.deck === deck) print(seatMapRowLine(row, mine));
      }
      printBlank();
    }
    print('. OPEN   X OCCUPIED   * YOUR ASSIGNMENT', 'dim');
    if(state.pnr.names.length > 1){
      print(`ASSIGN WITH: 4G${n}/{SEAT}-{N}.1   e.g. 4G${n}/14A-1.1 (multiple passengers on file - required)`, 'dim');
    } else {
      print(`ASSIGN WITH: 4G${n}/{SEAT}   e.g. 4G${n}/14A   (or 4G${n}/W window, 4G${n}/A aisle)`, 'dim');
    }
    renderSeatMapPanel(n, seg, map, mine);
    switchDockTab('seat');
  }

  function assignSeat(n, seatStr, paxStr){
    const seg = state.pnr.segments[n-1];
    if(!seg){ printErr('INVALID SEGMENT NUMBER - CHECK ITINERARY'); return; }
    const rowMatch = seatStr.match(/^(\d{1,2})([A-HJK])$/);
    const row = parseInt(rowMatch[1],10);
    const letter = rowMatch[2];
    const map = getSeatMap(seg);
    const deck = map.decks.find(d => row >= d.rowStart && row < d.rowStart + d.rows);
    if(!deck){
      const maxRow = Math.max(...map.decks.map(d => d.rowStart + d.rows - 1));
      printErr(`INVALID SEAT ROW - VALID RANGE 1-${maxRow}`);
      return;
    }
    if(!deck.cols.join('').includes(letter)){ printErr(`INVALID SEAT LETTER ${letter} - VALID: ${deck.cols.join(' ')}`); return; }
    if(map.occupied.has(seatStr)){ printErr(`SEAT ${seatStr} NOT AVAILABLE - SELECT ANOTHER (SEE SEAT MAP: 4G${n}*)`); return; }
    if(state.pnr.seats.some(s => s.segIdx === n-1 && s.seat === seatStr)){ printErr(`SEAT ${seatStr} ALREADY ASSIGNED ON THIS SEGMENT`); return; }

    const names = state.pnr.names;
    let paxNum;
    if(paxStr){
      paxNum = parseInt(paxStr, 10);
      if(paxNum < 1 || paxNum > names.length){ printErr('INVALID PASSENGER NUMBER - CHECK NAME FIELD'); return; }
    } else if(names.length > 1){
      // More than one passenger on file - which of them gets this seat is no longer
      // unambiguous (unlike the solo case below), so this must be explicit rather than
      // silently leaving the assignment unattributed (which would make it impossible to
      // know which side of a later divide it belongs to - see dividePnr).
      printErr(`MULTIPLE PASSENGERS ON FILE - SPECIFY PASSENGER NUMBER (ENTRY: 4G${n}/${seatStr}-{N}.1)`);
      return;
    } else {
      // Exactly one passenger (or none yet) - unambiguous, so default rather than force
      // every solo booking to type a passenger number it couldn't possibly need.
      paxNum = names.length === 1 ? 1 : null;
    }

    state.pnr.seats.push({ segIdx: n-1, seat: seatStr, pax: paxNum });
    const paxSuffix = paxNum ? `  PAX ${paxNum} (${names[paxNum-1]})` : '';
    print(`SEAT ASSIGNED - SEG${n} ${seatStr}${paxSuffix}`);
    logActivity(`SEAT ASSIGNED - SEG${n} ${seatStr}${paxSuffix}`);
    refreshAndPrintPNR();
  }

  // 4G{n}/W and 4G{n}/A: the first open window (outermost column of the deck) or aisle
  // seat, the way real Sabre's generic seat request picks one without a specific seat.
  function assignGenericSeat(n, kind, paxStr){
    const seg = state.pnr.segments[n-1];
    if(!seg){ printErr('INVALID SEGMENT NUMBER - CHECK ITINERARY'); return; }
    const map = getSeatMap(seg);
    for(const row of map.rows){
      const cols = row.deck.cols.join('');
      const letters = row.deck.cols.join('').split('');
      const edge = new Set([letters[0], letters[letters.length-1]]);
      const aisle = new Set();
      for(const grp of row.deck.cols){
        if(grp.length > 1){ aisle.add(grp[0]); aisle.add(grp[grp.length-1]); }
      }
      // An aisle seat borders a gap between column groups (so it is not the outer edge of the cabin).
      const aisleOnly = new Set([...aisle].filter(c => !edge.has(c)));
      const want = kind === 'W' ? edge : aisleOnly;
      for(let i=0;i<cols.length;i++){
        const letter = cols[i];
        const id = `${row.num}${letter}`;
        if(want.has(letter) && !row.seats[i] && !map.occupied.has(id)
           && !state.pnr.seats.some(st => st.segIdx === n-1 && st.seat === id)){
          assignSeat(n, id, paxStr);
          return;
        }
      }
    }
    printErr(`NO ${kind === 'W' ? 'WINDOW' : 'AISLE'} SEAT AVAILABLE ON SEGMENT ${n}`);
  }

  // 4GX{n}[/{SEAT}|-{N}.1] and 4GXALL: delete seat assignments.
  function cancelSeats(n, seat, pax){
    const all = n === undefined;
    const keep = [];
    let removed = 0;
    for(const st of state.pnr.seats){
      const hit = all
        || (st.segIdx === parseInt(n,10)-1 && (!seat || st.seat === seat) && (!pax || st.pax === parseInt(pax,10)));
      if(hit) removed++; else keep.push(st);
    }
    if(!all && !state.pnr.segments[parseInt(n,10)-1]){ printErr('INVALID SEGMENT NUMBER - CHECK ITINERARY'); return; }
    if(!removed){ printErr('NO MATCHING SEAT ASSIGNMENT ON FILE'); return; }
    state.pnr.seats = keep;
    print(`SEAT ASSIGNMENT CANCELLED - ${removed} SEAT${removed === 1 ? '' : 'S'}`);
    logActivity(`SEAT ASSIGNMENT CANCELLED - ${removed} SEAT${removed === 1 ? '' : 'S'}`);
    refreshAndPrintPNR();
  }

  // ---------- seat map panel (GUI, browser-only) ----------
  // Supplementary to the ASCII map printed above - clicking an open seat types
  // the real 4G{n}/{seat} command and submits it through submitCommand(), it
  // never mutates state directly. See notes/GUI Expansion Scope-Out.md.
  //
  // Re-renders the open seat-map panel (if any) against current PNR state -
  // called from refreshAndPrintPNR() so a seat cancelled via X{N} (or a segment
  // cancelled out from under it) stops showing as "mine"/occupied in the GUI,
  // the same way the ASCII map only ever reflected state at the moment 4G{N}* was run.
  function refreshSeatMapPanelIfOpen(){
    if(seatMapPanel.classList.contains('hidden')) return;
    const segIdx = parseInt(seatMapPanel.dataset.segIdx, 10);
    const seg = state.pnr.segments[segIdx];
    if(!seg){ switchDockTab('pnr'); return; }
    const map = getSeatMap(seg);
    const mine = new Set(state.pnr.seats.filter(s => s.segIdx === segIdx).map(s => s.seat));
    renderSeatMapPanel(segIdx + 1, seg, map, mine);
  }

  // Segment switcher: only meaningful with more than one segment on file -
  // a solo segment has nothing to switch to, so the row stays hidden rather
  // than showing a single, pointless tab. Tabs run the real 4G{N}* command
  // (read-only - a seat map display mutates nothing) via submitCommand(),
  // same as an open seat cell does, rather than re-rendering the panel
  // directly - so the terminal's own ASCII map output and the PNR's
  // activity implications (none here, but consistency matters) stay in
  // lockstep with whatever the GUI just did.
  function renderSeatMapSegSwitcher(n){
    seatMapSegSwitcher.innerHTML = '';
    if(state.pnr.segments.length <= 1){
      seatMapSegSwitcher.classList.add('hidden');
      return;
    }
    seatMapSegSwitcher.classList.remove('hidden');
    state.pnr.segments.forEach((s, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'seatmap-segtab' + (i === n-1 ? ' active' : '');
      btn.textContent = `SEG${i+1} ${s.orig}-${s.dest}`;
      btn.addEventListener('click', () => submitCommand(`4G${i+1}*`));
      seatMapSegSwitcher.appendChild(btn);
    });
  }

  function renderSeatMapPanel(n, seg, map, mine){
    seatMapPanel.dataset.segIdx = String(n-1);
    seatMapTitle.textContent = `SEAT MAP - ${seg.airline}${seg.flightNum} ${seg.equip || ''} SEG${n}`;
    renderSeatMapSegSwitcher(n);
    seatMapGrid.innerHTML = '';

    for(const deck of map.decks){
      if(deck.label){
        const label = document.createElement('div');
        label.className = 'seatmap-decklabel';
        label.textContent = deck.label;
        seatMapGrid.appendChild(label);
      }

      const header = document.createElement('div');
      header.className = 'seatmap-header';
      header.appendChild(Object.assign(document.createElement('div'), { className: 'seatmap-headnum' }));
      for(const group of deck.cols){
        const g = document.createElement('div');
        g.className = 'seatgroup';
        for(const letter of group){
          const l = document.createElement('div');
          l.className = 'seatmap-headletter';
          l.textContent = letter;
          g.appendChild(l);
        }
        header.appendChild(g);
      }
      seatMapGrid.appendChild(header);

      for(const row of map.rows){
        if(row.deck !== deck) continue;
        const rowEl = document.createElement('div');
        rowEl.className = 'seatrow';
        const numEl = document.createElement('div');
        numEl.className = 'seatmap-rownum';
        numEl.textContent = row.num;
        rowEl.appendChild(numEl);

        let idx = 0;
        for(const group of deck.cols){
          const g = document.createElement('div');
          g.className = 'seatgroup';
          for(const letter of group){
            const seatId = `${row.num}${letter}`;
            const occ = row.seats[idx];
            const isMine = mine.has(seatId);
            const btn = document.createElement('button');
            btn.className = 'seatcell ' + (isMine ? 'mine' : (occ ? 'occupied' : 'open'));
            btn.textContent = isMine ? '*' : letter;
            btn.title = seatId;
            if(occ){
              btn.disabled = true;
            } else if(isMine){
              btn.addEventListener('click', () => {
                const seatArrIdx = state.pnr.seats.findIndex(s => s.segIdx === n-1 && s.seat === seatId);
                const el = state.lastDisplay.find(e => e.kind === 'seat' && e.idx === seatArrIdx);
                if(el) submitCommand(`X${el.num}`);
              });
            } else {
              btn.addEventListener('click', () => submitCommand(`4G${n}/${seatId}`));
            }
            g.appendChild(btn);
            idx++;
          }
          rowEl.appendChild(g);
        }
        seatMapGrid.appendChild(rowEl);
      }
    }

    seatMapLegend.textContent = 'CLICK AN OPEN SEAT TO ASSIGN IT, CLICK YOUR SEAT TO CANCEL IT   -   GREEN = OPEN   DIM = OCCUPIED   FILLED = YOUR ASSIGNMENT';
    fitSeatMapGrid();
  }

  // Scales the seat grid down (never up) so its widest row fits the dock's current
  // width, instead of clipping behind a horizontal scrollbar when the dock is narrow.
  // `zoom` shrinks layout size too (unlike transform), so the card stays tight around
  // the seats. Natural width is always measured at zoom 1. A hidden panel measures 0,
  // so the ResizeObserver below re-fits the moment the SEAT MAP tab is shown.
  const SEAT_FIT_MIN = 0.5;
  function fitSeatMapGrid(){
    const avail = seatMapPanel.clientWidth - 28;
    if(avail <= 0) return;
    seatMapGrid.style.zoom = '1';
    let widest = 0;
    for(const child of seatMapGrid.children) widest = Math.max(widest, child.scrollWidth);
    const natural = widest + 18; // grid padding (8*2) + border (1*2)
    const scale = Math.max(SEAT_FIT_MIN, Math.min(1, avail / natural));
    seatMapGrid.style.zoom = scale < 1 ? String(scale) : '';
  }

  // ---------- form of payment ----------
  function maskCard(num){
    return 'X'.repeat(Math.max(0, num.length-4)) + num.slice(-4);
  }

  // ---------- PNR element display / cancel ----------
  // Resolves a DOCS entry's traveler to a Sabre-style "P1"/"P1.1" label + display
  // name - infants have no name-field entry of their own, so P{n}.{m} means the
  // m-th infant travelling with passenger n (see addDocs).
  function resolveDocTraveler(paxNum, infantNum){
    const adultName = state.pnr.names[paxNum-1];
    if(!infantNum) return { label: `${paxNum}`, name: adultName || '?' };
    const adultInfants = state.pnr.infants.filter(inf => inf.adult === adultName);
    const inf = adultInfants[infantNum-1];
    return { label: `${paxNum}.${infantNum}`, name: inf ? `${inf.surname}/${inf.given} (INFANT)` : '?' };
  }

  // Indices (into `segments`) of every OTHER segment sharing segments[idx]'s marriedGroup -
  // empty if that segment isn't married. Shared by buildElements' display text and
  // cancelElements' enforcement below.
  function marriedPartnerIndices(segments, idx){
    const group = segments[idx].marriedGroup;
    if(!group) return [];
    const partners = [];
    segments.forEach((s,i) => { if(i !== idx && s.marriedGroup === group) partners.push(i); });
    return partners;
  }

  // ---------- PNR dock panel row metadata (browser-only, pure presentation) ----------
  // Maps each buildElements() `kind` to a section (grouping header) and an
  // icon key, so the dock can render a structured, scannable summary instead
  // of raw padded monospace lines - the same information state.lastDisplay
  // already carries, just presented like the rest of this redesigned shell
  // instead of like a terminal dump. buildElements() already pushes kinds in
  // this exact section order (names/infants/docs, then segments/seats, then
  // ssr/osi/remarks, then fq, then phone/rf, then fp/tk/tkt), so grouping
  // just means noticing when the section changes, not sorting anything.
  const PNR_ROW_META = {
    name:    { section:'PASSENGERS',           icon:'person' },
    infant:  { section:'PASSENGERS',           icon:'person' },
    docs:    { section:'PASSENGERS',           icon:'person' },
    segment: { section:'ITINERARY',            icon:'plane' },
    seat:    { section:'ITINERARY',            icon:'seat' },
    ssr:     { section:'SPECIAL SERVICES',     icon:'info' },
    osi:     { section:'SPECIAL SERVICES',     icon:'info' },
    remark:  { section:'SPECIAL SERVICES',     icon:'info' },
    fq:      { section:'PRICING',              icon:'receipt' },
    phone:   { section:'CONTACT',              icon:'phone' },
    email:   { section:'CONTACT',              icon:'email' },
    rf:      { section:'CONTACT',              icon:'phone' },
    fp:      { section:'PAYMENT & TICKETING',  icon:'card' },
    tk:      { section:'PAYMENT & TICKETING',  icon:'ticket' },
    tkt:     { section:'PAYMENT & TICKETING',  icon:'ticket' },
  };
  const PNR_ICONS = {
    person:  '<circle cx="12" cy="8" r="4"></circle><path d="M4 20c0-4 3.5-7 8-7s8 3 8 7"></path>',
    plane:   '<line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>',
    seat:    '<path d="M5 18v-6a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v6"></path><path d="M4 18h16M6 18v3M18 18v3M9 9V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v3"></path>',
    info:    '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"></path>',
    receipt: '<line x1="12" y1="1" x2="12" y2="23"></line><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path>',
    phone:   '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"></path>',
    email:   '<rect x="2" y="4" width="20" height="16" rx="2"></rect><path d="m2 6 10 7 10-7"></path>',
    card:    '<rect x="1" y="4" width="22" height="16" rx="2"></rect><line x1="1" y1="10" x2="23" y2="10"></line>',
    ticket:  '<path d="M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4z"></path><line x1="13" y1="6" x2="13" y2="18" stroke-dasharray="2,2.5"></line>',
  };
  function pnrRowIcon(key){
    return `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${PNR_ICONS[key]}</svg>`;
  }

  function buildElements(){
    const els = [];
    state.pnr.names.forEach((n, i) => {
      const isChild = state.pnr.children.some(c => c.pax === i+1);
      els.push({ kind:'name', idx:i, label:`NM${i+1}`, text: n + (isChild ? '  (CHD)' : '') });
    });
    state.pnr.infants.forEach((inf, i) => els.push({ kind:'infant', idx:i, label:'IN', text:`${inf.surname}/${inf.given}  DOB ${inf.dob}  (INFANT - TRAVELS WITH ${inf.adult})` }));
    state.pnr.docs.forEach((d, i) => { const t = resolveDocTraveler(d.pax, d.infantNum); els.push({ kind:'docs', idx:i, label:'DOC', text:`${d.desc} ${d.country} ${d.number}  NATIONALITY ${d.nationality}  DOB ${d.dob}  ${d.sex}  EXP ${d.expiry}  PAX ${t.label} (${t.name})` }); });
    state.pnr.segments.forEach((s, i) => {
      const partners = marriedPartnerIndices(state.pnr.segments, i).map(j => `SEG${j+1}`);
      const marriedNote = partners.length ? `  MARRIED TO ${partners.join(',')}` : '';
      els.push({ kind:'segment', idx:i, label:`SEG${i+1}`, text: formatSegmentShort(s) + `  ${s.dinfo.weekday}` + marriedNote });
    });
    state.pnr.seats.forEach((st, i) => {
      const paxSuffix = st.pax ? `  PAX ${st.pax} (${state.pnr.names[st.pax-1] || '?'})` : '';
      els.push({ kind:'seat', idx:i, label:'SEAT', text:`SEG${st.segIdx+1} - SEAT ${st.seat}${paxSuffix}` });
    });
    state.pnr.ssrs.forEach((r, i) => els.push({ kind:'ssr', idx:i, label:'SSR', text: r.text }));
    state.pnr.osis.forEach((o, i) => els.push({ kind:'osi', idx:i, label:'OSI', text: o.text }));
    state.pnr.remarks.forEach((r, i) => els.push({ kind:'remark', idx:i, label:'RM', text: r }));
    if(state.pnr.pricing) els.push({ kind:'fq', idx:0, label:'FQ', text: formatPricingShort(state.pnr.pricing) });
    state.pnr.phones.forEach((p, i) => els.push({ kind:'phone', idx:i, label:'CTC', text:p }));
    state.pnr.emails.forEach((em, i) => els.push({ kind:'email', idx:i, label:'CTC', text:em }));
    if(state.pnr.receivedFrom) els.push({ kind:'rf', idx:0, label:'RF', text: state.pnr.receivedFrom });
    if(state.pnr.formOfPayment) els.push({ kind:'fp', idx:0, label:'FP', text: state.pnr.formOfPayment.display });
    if(state.pnr.ticketing) els.push({ kind:'tk', idx:0, label:'TK', text: state.pnr.ticketing });
    state.pnr.tickets.forEach((t, i) => els.push({ kind:'tkt', idx:i, label:'TKT', text: `${t.passenger}${t.isInfant ? ' (INF)' : ''}  ${t.ticketNum}` }));
    els.forEach((e, i) => e.num = i+1);
    return els;
  }

  // ---------- PNR dock panel (GUI, browser-only) ----------
  // Mirrors buildElements()/state.lastDisplay into the persistent side dock -
  // pure rendering, no state mutation. See notes/GUI Expansion Scope-Out.md.
  // The Seat Map entry point (helper rail button + Tools menu item) only
  // makes sense once there's a segment to show a map for - before that, a
  // click could only ever bounce to the PNR tab with no visible feedback,
  // which reads as broken rather than as "not available yet". Hiding it
  // outright is the honest version of that, and it re-shows/hides live as
  // segments are sold or cancelled since this is called from renderPnrPanel()
  // (see that function's own comment for why it's the right single place).
  function syncSeatMapAvailability(){
    const hasSegments = state.pnr.segments.length > 0;
    document.querySelectorAll('[data-target="seat"]').forEach(el => {
      el.classList.toggle('hidden', !hasSegments);
    });
  }

  // File > Generate Itinerary/Invoice/E-Ticket (EM/EMI/EMT) only make sense
  // once the PNR would actually pass the same gate endTransaction() itself
  // enforces for these modes - reusing firstIncompleteMessage('end_transaction')
  // directly (rather than re-deriving "is this PNR complete" here) so this
  // can never drift out of sync with what typing the command actually does.
  // All three modes share one gate in endTransaction() - there's no
  // per-mode variant of it to reproduce. The bespoke 10+-passenger group
  // deposit check isn't a spec/pnr-completeness.json rule (see
  // endTransaction()'s own comment on why), so it's repeated here too rather
  // than silently showing these as available when a real EM/EMI/EMT would
  // still reject them.
  function syncDocumentMenuAvailability(){
    const ready = state.signedIn
      && !firstIncompleteMessage('end_transaction')
      && !(state.pnr.names.length >= 10 && !state.pnr.ssrs.some(r => r.code === 'DEPS'));
    document.querySelectorAll('[data-insert="EM"], [data-insert="EMI"], [data-insert="EMT"], #fileDocsSep').forEach(el => {
      el.classList.toggle('hidden', !ready);
    });
  }

  function renderPnrPanel(){
    dockStatus.textContent = state.signedIn
      ? `SIGNED IN - SINE ${state.sine}  PCC ${state.pcc}`
      : 'NOT SIGNED IN';
    updateTopbarStatus();
    syncSeatMapAvailability();
    syncDocumentMenuAvailability();
    dockRloc.textContent = `RLOC: ${state.pnr.locator || '(NOT SAVED)'}`;
    btnCopyRloc.classList.toggle('hidden', !state.pnr.locator);
    btnDownloadPnr.classList.toggle('hidden', state.lastDisplay.length === 0);
    dockPnrBody.innerHTML = '';
    if(state.lastDisplay.length === 0){
      dockPnrBody.textContent = 'PNR IS EMPTY';
      return;
    }
    let lastSection = null;
    for(const e of state.lastDisplay){
      const meta = PNR_ROW_META[e.kind] || { section:'OTHER', icon:'info' };
      if(meta.section !== lastSection){
        dockPnrBody.appendChild(dockSectionHead(meta.section));
        lastSection = meta.section;
      }
      const row = document.createElement('div');
      row.className = 'pnr-row';
      row.innerHTML =
        `<span class="pnr-row-num">${e.num}</span>` +
        `<span class="pnr-row-icon">${pnrRowIcon(meta.icon)}</span>` +
        `<span class="pnr-row-main">` +
          `<span class="pnr-row-label">${escapeHtml(e.label)}</span>` +
          `<span class="pnr-row-text">${escapeHtml(e.text)}</span>` +
        `</span>`;
      dockPnrBody.appendChild(row);
    }
  }

  // Legacy execCommand fallback: file:// pages don't reliably get the async
  // Clipboard API (it's gated behind a secure-context/permission check that
  // treats file: origins inconsistently across browsers), so try it first
  // and fall back to the older selection-based copy rather than silently
  // failing.
  function copyToClipboard(text, onDone){
    if(navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(text).then(onDone).catch(() => legacyCopy(text, onDone));
    } else {
      legacyCopy(text, onDone);
    }
  }
  function legacyCopy(text, onDone){
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus(); ta.select();
    try{ document.execCommand('copy'); }catch(e){}
    document.body.removeChild(ta);
    if(onDone) onDone();
  }

  function buildPnrTextDump(){
    const p = state.pnr;
    const lines = [];
    lines.push('GDS TRAINER - PNR EXPORT');
    lines.push(`RLOC: ${p.locator || '(NOT SAVED)'}`);
    lines.push(`GENERATED: ${nowStamp()}`);
    lines.push('');
    if(state.lastDisplay.length === 0){
      lines.push('** PNR IS EMPTY **');
    } else {
      for(const e of state.lastDisplay){
        lines.push(`${pad(e.num,2)}  ${pad(e.label,5)} ${e.text}`);
      }
    }
    const log = p.activityLog || [];
    if(log.length){
      lines.push('');
      lines.push('ACTIVITY HISTORY');
      for(const entry of log){
        lines.push(` ${entry.stamp}  ${pad(entry.sine,6)} ${entry.text}`);
      }
    }
    return lines.join('\n');
  }
  function downloadPnrTxt(){
    const blob = new Blob([buildPnrTextDump()], { type:'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `PNR-${state.pnr.locator || 'UNSAVED'}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function refreshAndPrintPNR(){
    state.lastDisplay = buildElements();
    renderPnrPanel();
    refreshSeatMapPanelIfOpen();
    printBlank();
    print(`RLOC: ${state.pnr.locator || '(NOT SAVED - END TRANSACT TO STORE)'}`, 'hd');
    if(state.lastDisplay.length === 0){
      print('  ** PNR IS EMPTY **', 'dim');
      return;
    }
    if(state.pnr.segments.length){
      print(`  TRIP TYPE: ${TRIP_TYPE_LABELS[tripType(state.pnr.segments)]}`, 'dim');
    }
    for(const e of state.lastDisplay){
      print(` ${pad(e.num,2)}  ${pad(e.label,5)} ${e.text}`);
    }
    // Persistent (not show-once): the only real fix is removing the dead segment, so this
    // keeps firing on every redisplay until X{n} actually splices it out of p.segments -
    // there's no separate acknowledgement flag to set, unlike the show-once waitlist notice
    // below, because re-pricing alone (which resolves the schedule-change alert) can't
    // resolve this one - priceItinerary refuses outright while the flag is still on file.
    const cancelledSegs = state.pnr.segments.filter(s => s.cancelledByCarrier);
    if(cancelledSegs.length){
      printBlank();
      print('** FLIGHT CANCELLED BY CARRIER - CANCEL THE SEGMENT(S) AND SELL A REPLACEMENT **', 'err');
      for(const s of cancelledSegs){ print(`  ${formatSegmentShort(s)}`, 'dim'); }
    }
    // Naturally stops once the agent re-prices (WP) - reuses the existing pricing-null-
    // means-stale convention rather than a separate acknowledgement flag.
    const changedSegs = state.pnr.segments.filter(s => s.scheduleChanged);
    if(!state.pnr.pricing && changedSegs.length){
      printBlank();
      print('** SCHEDULE CHANGE ON FILE - RE-PRICE (WPRQ), THEN EXCHANGE (WFR) OR REISSUE (W‡PQ1‡F...) **', 'err');
      for(const s of changedSegs){ print(`  ${formatSegmentShort(s)}`, 'dim'); }
    }
    // A fresh re-price already exists and there's still a prior ticket to apply toward it -
    // ready for WFR{TICKET#}.
    if(state.pnr.pricing && state.pnr.priorTickets.length){
      printBlank();
      print('** PRIOR TICKET ON FILE - EXCHANGE WITH WFR{TICKET#} OR REISSUE FRESH WITH W‡PQ1‡F... **', 'dim');
      for(const t of state.pnr.priorTickets){ print(`  ${t.passenger}${t.isInfant ? ' (INF)' : ''}  ${t.ticketNum}`, 'dim'); }
    }
    // Show-once (not show-until-resolved like the schedule-change alert above): clearing a
    // waitlist needs no follow-up action, so this fires on the next redisplay after clearing
    // (most likely QN18 or *{LOCATOR}) and never again - waitlistClearAcked is set as part of
    // this same print pass.
    const clearedSegs = state.pnr.segments.filter(s => s.waitlistCleared && !s.waitlistClearAcked);
    if(clearedSegs.length){
      printBlank();
      print('** WAITLIST CLEARED - SEGMENT(S) NOW CONFIRMED **', 'hd');
      for(const s of clearedSegs){ print(`  ${formatSegmentShort(s)}`, 'dim'); s.waitlistClearAcked = true; }
    }
  }

  // Shared by every *-prefixed partial display below. Still reassigns state.lastDisplay to
  // a fresh buildElements() call, same as refreshAndPrintPNR always does, and prints each
  // matching element's real, absolute e.num - so X{n} cancellation against a filtered view
  // keeps working off the same numbering a full *R would have shown, never a filter-local
  // renumbering starting back at 1.
  function printPnrFiltered(predicate, label, emptyMsg){
    state.lastDisplay = buildElements();
    renderPnrPanel();
    refreshSeatMapPanelIfOpen();
    printBlank();
    print(`RLOC: ${state.pnr.locator || '(NOT SAVED - END TRANSACT TO STORE)'}  -  ${label}`, 'hd');
    const matches = state.lastDisplay.filter(predicate);
    if(matches.length === 0){ print(`  ${emptyMsg}`, 'dim'); return; }
    for(const e of matches){ print(` ${pad(e.num,2)}  ${pad(e.label,5)} ${e.text}`); }
  }

  function printItineraryOnly(){
    printPnrFiltered(e => e.kind === 'segment', 'ITINERARY ONLY', 'NO ITINERARY SEGMENTS ON FILE');
  }
  function printNamesOnly(){
    printPnrFiltered(e => e.kind === 'name', 'NAMES ONLY', 'NO NAMES ON FILE');
  }
  function printContactOnly(){
    printPnrFiltered(e => e.kind === 'phone' || e.kind === 'email', 'CONTACT ONLY', 'NO CONTACT FIELDS ON FILE');
  }
  function printTicketingOnly(){
    printPnrFiltered(e => e.kind === 'tk' || e.kind === 'tkt', 'TICKETING ONLY', 'NO TICKETING ARRANGEMENT OR TICKETS ON FILE');
  }
  function printEmailOnly(){
    printPnrFiltered(e => e.kind === 'email', 'EMAIL ONLY', 'NO EMAIL ADDRESS ON FILE');
  }
  // FQTV entries are stored as just another SSR (state.pnr.ssrs, code:'FQTV') - there's no
  // separate kind for them in buildElements, so this filters by the underlying ssrs entry's
  // own code rather than by e.kind.
  function printFqtvOnly(){
    printPnrFiltered(e => e.kind === 'ssr' && state.pnr.ssrs[e.idx] && state.pnr.ssrs[e.idx].code === 'FQTV', 'FREQUENT FLYER ONLY', 'NO FREQUENT FLYER NUMBERS ON FILE');
  }
  function printSeatsOnly(){
    printPnrFiltered(e => e.kind === 'seat', 'SEATING ONLY', 'NO SEAT ASSIGNMENTS ON FILE');
  }
  function printPriceQuoteOnly(){
    printPnrFiltered(e => e.kind === 'fq', 'PRICE QUOTE ONLY', 'NO PRICE QUOTE ON FILE - PRICE WITH WP');
  }

  // Baggage allowance is a computed value off the stored price quote, not a PNR element -
  // not a printPnrFiltered() filter, same "pure lookup" precedent as FQ and W/*.
  function showBaggageAllowance(){
    if(!state.pnr.pricing){ printErr('UNABLE TO DISPLAY BAGGAGE - PRICE THE ITINERARY FIRST (WP)'); return; }
    print('** BAGGAGE ALLOWANCE **', 'hd');
    print(`  FARE BASIS ${state.pnr.pricing.fareBasis}: ${formatBaggagePieces(state.pnr.pricing.baggageAllowance)}`);
  }

  function removeElement(e){
    if(e.kind === 'name') state.pnr.names.splice(e.idx, 1);
    else if(e.kind === 'infant') state.pnr.infants.splice(e.idx, 1);
    else if(e.kind === 'docs') state.pnr.docs.splice(e.idx, 1);
    else if(e.kind === 'remark') state.pnr.remarks.splice(e.idx, 1);
    else if(e.kind === 'segment'){
      state.pnr.segments.splice(e.idx, 1);
      clearPricingAndTickets(state.pnr);
      state.pnr.seats = state.pnr.seats
        .filter(st => st.segIdx !== e.idx)
        .map(st => st.segIdx > e.idx ? { ...st, segIdx: st.segIdx - 1 } : st);
    }
    else if(e.kind === 'seat') state.pnr.seats.splice(e.idx, 1);
    else if(e.kind === 'ssr') state.pnr.ssrs.splice(e.idx, 1);
    else if(e.kind === 'osi') state.pnr.osis.splice(e.idx, 1);
    else if(e.kind === 'fq') clearPricingAndTickets(state.pnr);
    else if(e.kind === 'phone') state.pnr.phones.splice(e.idx, 1);
    else if(e.kind === 'email') state.pnr.emails.splice(e.idx, 1);
    else if(e.kind === 'rf') state.pnr.receivedFrom = null;
    else if(e.kind === 'fp') state.pnr.formOfPayment = null;
    else if(e.kind === 'tk') state.pnr.ticketing = null;
    else if(e.kind === 'tkt') state.pnr.tickets.splice(e.idx, 1);
  }

  function cancelElements(nums){
    const uniqDesc = Array.from(new Set(nums)).sort((a,b) => b-a);

    // Married segments must be cancelled together - block the whole command (no partial
    // cancellation) if a request names only some of a married group's currently-displayed
    // element numbers.
    for(const n of uniqDesc){
      const e = state.lastDisplay.find(x => x.num === n);
      if(!e || e.kind !== 'segment') continue;
      for(const partnerIdx of marriedPartnerIndices(state.pnr.segments, e.idx)){
        const partnerEl = state.lastDisplay.find(x => x.kind === 'segment' && x.idx === partnerIdx);
        if(partnerEl && !uniqDesc.includes(partnerEl.num)){
          printErr(`UNABLE TO CANCEL - ELEMENT ${n} IS MARRIED TO ELEMENT ${partnerEl.num} - CANCEL BOTH TOGETHER (X${n},${partnerEl.num})`);
          return;
        }
      }
    }

    const cancelled = [];
    for(const n of uniqDesc){
      const e = state.lastDisplay.find(x => x.num === n);
      if(!e) continue;
      removeElement(e);
      cancelled.push(n);
    }
    if(cancelled.length === 0){ printErr('INVALID ELEMENT NUMBER - REDISPLAY WITH *R'); return; }
    cancelled.sort((a,b) => a-b);
    print(`ELEMENT${cancelled.length > 1 ? 'S' : ''} ${cancelled.join(',')} CANCELLED`);
    logActivity(`ELEMENT${cancelled.length > 1 ? 'S' : ''} ${cancelled.join(',')} CANCELLED`);
    refreshAndPrintPNR();
  }

  // Change key (¤, ASCII fallback ~): edits one occurrence of a field type in place,
  // addressed the way real Sabre actually does it - by that field's own prefix character
  // plus a line number *scoped to that field type* (e.g. "phone line 2" = the 2nd phone on
  // file), never a global PNR element number. Each field gets its own grammar entry/handler,
  // matching how every other field in this app already dispatches off its own prefix
  // character - there's no single generic "change an element" concept in real Sabre, so
  // there isn't one here either. Scoped to the five fields real Sabre itself documents this
  // way (name, phone, email, general remark, received-from) - a segment/seat/SSR/etc. still
  // goes through cancel (X{n}) then re-add, since those carry cascading effects (pricing,
  // pax-index attribution) an in-place text swap can't safely redo. Deliberately does not
  // implement real Sabre's companion "empty new value deletes this line" convention - this
  // app already has one universal deletion mechanism (X{n}) and a second, differently-
  // addressed one for just these five fields would confuse more than it'd teach.
  function changeName(n, newText){
    const idx = n - 1;
    if(idx < 0 || idx >= state.pnr.names.length){
      printErr(`INVALID NAME LINE NUMBER - ONLY ${state.pnr.names.length} NAME(S) ON FILE`);
      return;
    }
    const text = newText.trim();
    if(!text.includes('/')){ printErr('FORMAT - NAME MUST BE SURNAME/GIVEN NAME'); return; }
    const parts = text.split('/').map(s => s.trim()).filter(s => s.length);
    if(parts.length !== 2 || !/^[A-Z][A-Z\-' ]*$/.test(parts[0])){
      printErr('FORMAT - NAME MUST BE SURNAME/GIVEN NAME'); return;
    }
    const oldName = state.pnr.names[idx];
    const newName = `${parts[0]}/${parts[1]}`;
    state.pnr.names[idx] = newName;
    // An infant links to its adult by exact name-string match (see handleName) - renaming
    // the adult has to carry that link forward, or the infant would silently orphan.
    for(const inf of state.pnr.infants){ if(inf.adult === oldName) inf.adult = newName; }
    print(`NAME CHANGED - LINE ${n} - ${newName}`);
    logActivity(`NAME CHANGED - LINE ${n} - ${newName}`);
    refreshAndPrintPNR();
  }

  function changePhone(n, newText){
    const idx = n - 1;
    if(idx < 0 || idx >= state.pnr.phones.length){
      printErr(`INVALID PHONE LINE NUMBER - ONLY ${state.pnr.phones.length} PHONE(S) ON FILE`);
      return;
    }
    const text = newText.trim();
    const pm = text.match(/^(?:\/([A-Z]{3}))?(\d[\d\-]{4,14})-([A-Z]{1,3})$/);
    if(!pm || !PHONE_LOC_CODES.includes(pm[3].toUpperCase())){
      printErr('FORMAT - PHONE MUST BE NUMBER-LOC or /CTYNUMBER-LOC  e.g. 214555-1234-A or /DFW555-1234-A');
      return;
    }
    const formatted = `${pm[1] ? '/'+pm[1].toUpperCase() : ''}${pm[2]}-${pm[3].toUpperCase()}`;
    state.pnr.phones[idx] = formatted;
    print(`PHONE CHANGED - LINE ${n} - 9${formatted}`);
    logActivity(`PHONE CHANGED - LINE ${n} - 9${formatted}`);
    refreshAndPrintPNR();
  }

  function changeEmail(n, newText){
    const idx = n - 1;
    if(idx < 0 || idx >= state.pnr.emails.length){
      printErr(`INVALID EMAIL LINE NUMBER - ONLY ${state.pnr.emails.length} EMAIL(S) ON FILE`);
      return;
    }
    const text = newText.trim();
    const em = text.match(/^([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})$/);
    if(!em){ printErr('FORMAT - EMAIL MUST BE A VALID ADDRESS  e.g. JSMITH@EXAMPLE.COM'); return; }
    state.pnr.emails[idx] = em[1];
    print(`EMAIL CHANGED - LINE ${n} - ${em[1]}`);
    logActivity(`EMAIL CHANGED - LINE ${n} - ${em[1]}`);
    refreshAndPrintPNR();
  }

  function changeRemark(n, newText){
    const idx = n - 1;
    if(idx < 0 || idx >= state.pnr.remarks.length){
      printErr(`INVALID REMARK LINE NUMBER - ONLY ${state.pnr.remarks.length} REMARK(S) ON FILE`);
      return;
    }
    const text = newText.trim();
    if(!text){ printErr('FORMAT - REMARK TEXT REQUIRED'); return; }
    state.pnr.remarks[idx] = text;
    print(`GENERAL REMARK CHANGED - LINE ${n} - ${text}`);
    logActivity(`GENERAL REMARK CHANGED - LINE ${n} - ${text}`);
    refreshAndPrintPNR();
  }

  function changeReceivedFrom(newText){
    const text = newText.trim();
    if(!text){ printErr('FORMAT - RECEIVED FROM TEXT REQUIRED'); return; }
    if(!state.pnr.receivedFrom){ printErr('NO RECEIVED FROM ON FILE - ADD ONE WITH 6{TEXT}'); return; }
    state.pnr.receivedFrom = text;
    print(`RECEIVED FROM CHANGED - ${text}`);
    logActivity(`RECEIVED FROM CHANGED - ${text}`);
    refreshAndPrintPNR();
  }

  function cancelItinerary(){
    if(state.pnr.segments.length === 0){ printErr('NO ITINERARY SEGMENTS TO CANCEL'); return; }
    state.pnr.segments = [];
    clearPricingAndTickets(state.pnr);
    state.pnr.seats = [];
    print('ITINERARY CANCELLED');
    logActivity('ITINERARY CANCELLED');
    refreshAndPrintPNR();
  }

  // ---------- PNR completeness (shared spec: PNR_COMPLETENESS) ----------
  const PNR_FIELD_ACCESSORS = {
    segments: () => state.pnr.segments,
    names: () => state.pnr.names,
    pricing: () => state.pnr.pricing,
    phones: () => state.pnr.phones,
    received_from: () => state.pnr.receivedFrom,
    form_of_payment: () => state.pnr.formOfPayment,
    ticketing: () => state.pnr.ticketing,
    tickets: () => state.pnr.tickets,
    locator: () => state.pnr.locator,
    prior_tickets: () => state.pnr.priorTickets,
  };

  function completenessCheckPasses(kind, value){
    if(kind === 'non_empty') return Array.isArray(value) && value.length > 0;
    if(kind === 'present') return value !== null && value !== undefined;
    if(kind === 'empty') return Array.isArray(value) && value.length === 0;
    return true;
  }

  function firstIncompleteMessage(ruleKey){
    const rules = PNR_COMPLETENESS[ruleKey] || [];
    for(const rule of rules){
      const value = PNR_FIELD_ACCESSORS[rule.field]();
      if(!completenessCheckPasses(rule.check, value)) return rule.message;
    }
    return null;
  }

  // ---------- end transaction ----------
  function genLocator(){
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let s = '';
    do {
      s = '';
      for(let i=0;i<6;i++) s += chars[Math.floor(Math.random()*chars.length)];
    } while(state.history[s]);
    return s;
  }

  // Real airline schedule changes are airline-initiated, not something an agent types - the
  // honest equivalent in a single-user trainer is a one-time, deterministic seeded check per
  // segment. Seeded off flight+route+date identity only (NOT the PNR's locator, which is
  // genuinely random per genLocator()) so the same flight+route+date always gives the same
  // outcome regardless of which PNR it ends up on - matching real life (a schedule change
  // happens to a flight, affecting every booking on it, not to one lucky/unlucky PNR) and
  // keeping this reproducible for training/testing instead of varying every run. The
  // scheduleChanged flag (not the seed) is what stops it from re-firing on a later save of
  // the same segment. The mutation itself has no dedicated print (no "an airline changed
  // your flight" banner) - it's auto-queued to queue "1" (SCHEDULE CHANGE, spec/reference-
  // data.json's queueCategories) and only surfaces via the ordinary channels a real agent
  // already checks: QC/QN1, or the alert refreshAndPrintPNR prints below whenever a redisplay
  // (ER's own, *R, or after QN1) shows an unpriced, changed segment. ET's redisplay is skipped
  // (work area cleared instead), so ET alone doesn't reveal it - a later *{LOCATOR}/QN1 does.
  // Same seeded-check-at-save-time pattern, for the third real IROP outcome besides a time
  // shift or a waitlist clearing: the carrier drops the flight entirely. Distinct hash prefix
  // (FLTCXL) so it can never collide with schedule change's (SKEDCHG) or waitlist clearing's
  // (WLCLEAR) seed for the same flight. Only ever rolled against currently-HK segments - an
  // HL segment was never confirmed, so "cancelled" doesn't apply to it (waitlist clearing owns
  // that lane), and this function's own cancelledByCarrier flag both gates re-rolling on a
  // later save (like scheduleChanged) and, via the guard added to applyScheduleChanges below,
  // keeps the two outcomes mutually exclusive - a flight can't be both time-shifted and
  // cancelled in the same pass. Deliberately doesn't remove the segment or auto-rebook: real
  // life leaves the dead segment on the PNR for the agent to see and act on, same as this does
  // (status flips to UN, a real Sabre action code) - priceItinerary refuses to price while one
  // is on file, forcing the correct workflow (cancel it with X{n}, sell a replacement, WP
  // again) rather than silently pricing around a flight that no longer exists.
  function applyFlightCancellation(p){
    let anyCancelled = false;
    for(const seg of p.segments){
      if(seg.status !== 'HK' || seg.cancelledByCarrier) continue;
      const seed = hashStr(`FLTCXL${seg.airline}${seg.flightNum}${seg.orig}${seg.dest}${seg.dinfo.day}${seg.dinfo.mon}${seg.dinfo.year}`);
      const rng = mulberry32(seed);
      if(rng() >= FLIGHT_CANCELLATION.chance) continue;
      seg.status = 'UN';
      seg.cancelledByCarrier = true;
      logActivity(`FLIGHT CANCELLED BY CARRIER - ${seg.airline}${seg.flightNum} ${seg.orig}${seg.dest} ${seg.dinfo.day}${seg.dinfo.mon} - REBOOKING REQUIRED`);
      anyCancelled = true;
    }
    if(anyCancelled){
      clearPricingAndTickets(p);
      if(!state.queues['2']) state.queues['2'] = [];
      if(!state.queues['2'].includes(p.locator)) state.queues['2'].push(p.locator);
    }
  }

  function applyScheduleChanges(p){
    let anyChanged = false;
    for(const seg of p.segments){
      if(seg.scheduleChanged || seg.cancelledByCarrier) continue;
      const seed = hashStr(`SKEDCHG${seg.airline}${seg.flightNum}${seg.orig}${seg.dest}${seg.dinfo.day}${seg.dinfo.mon}${seg.dinfo.year}`);
      const rng = mulberry32(seed);
      if(rng() >= SCHEDULE_CHANGE.chance) continue;
      const magnitude = SCHEDULE_CHANGE.minShiftMinutes + Math.floor(rng()*(SCHEDULE_CHANGE.maxShiftMinutes - SCHEDULE_CHANGE.minShiftMinutes));
      const shift = (rng() < 0.5 ? -1 : 1) * magnitude;
      seg.dep += shift;
      seg.arr += shift;
      seg.scheduleChanged = true;
      logActivity(`SCHEDULE CHANGE - ${seg.airline}${seg.flightNum} ${seg.orig}${seg.dest} NOW ${minutesToClock(seg.dep)}-${formatArrival(seg.dep, seg.arr)}`);
      anyChanged = true;
    }
    if(anyChanged){
      clearPricingAndTickets(p);
      if(!state.queues['1']) state.queues['1'] = [];
      if(!state.queues['1'].includes(p.locator)) state.queues['1'].push(p.locator);
    }
  }

  // Same deterministic-seeded-check-at-save-time pattern as applyScheduleChanges, for
  // queueCategories["18"] (WAITLIST CLEARED) - previously unused, same as "1" was. Deltas
  // from schedule change: (1) flips seg.status HL->HK instead of shifting dep/arr - same
  // flight/class/fare, not an itinerary change, so pricing/tickets are never touched here;
  // (2) the seed includes seg.cls (waitlist status is class-specific) and uses a distinct
  // hash prefix so it can never collide with schedule change's seed for the same flight;
  // (3) no idempotency flag is needed to gate the roll itself - only currently-HL segments
  // are considered, and a cleared segment becomes HK immediately, so it naturally drops out.
  // waitlistCleared/waitlistClearAcked exist only to drive the show-once notice in
  // refreshAndPrintPNR below, not to gate this function.
  function applyWaitlistClearing(p){
    for(const seg of p.segments){
      if(seg.status !== 'HL') continue;
      const seed = hashStr(`WLCLEAR${seg.airline}${seg.flightNum}${seg.orig}${seg.dest}${seg.cls}${seg.dinfo.day}${seg.dinfo.mon}${seg.dinfo.year}`);
      const rng = mulberry32(seed);
      if(rng() >= WAITLIST_CLEAR.chance) continue;
      seg.status = 'HK';
      seg.waitlistCleared = true;
      seg.waitlistClearAcked = false;
      logActivity(`WAITLIST CLEARED - ${seg.airline}${seg.flightNum} ${seg.orig}${seg.dest} ${seg.cls} NOW CONFIRMED (WAS WAITLISTED)`);
      if(!state.queues['18']) state.queues['18'] = [];
      if(!state.queues['18'].includes(p.locator)) state.queues['18'].push(p.locator);
    }
  }

  function endTransaction(mode){
    const p = state.pnr;

    // Cancelling a previously-saved PNR down to zero segments (XI, or X{n} against every
    // segment) and then ER/ET is a real, supported GDS workflow distinct from creating a
    // new PNR - none of the standard completeness fields (name, fare quote, phone, RF,
    // FOP, ticketing) are meaningful for an itinerary that no longer exists. Without this,
    // the "segments" completeness rule would permanently trap the cancellation in the work
    // area - it could never be committed, since a brand-new PNR still correctly requires a
    // segment. Restricted to ER/ET; EM/EMI/EMT generate a customer document, which makes
    // no sense for a cancelled itinerary, so those still go through the normal gate below.
    const cancelling = Boolean(p.locator) && p.segments.length === 0 && (mode === 'ER' || mode === 'ET');

    if(!cancelling){
      const incomplete = firstIncompleteMessage('end_transaction');
      if(incomplete){ printErr(incomplete); return; }

      // Real groups (10+ passengers) need a deposit on file before the PNR can be saved -
      // conditional on party size, so it's bespoke rather than a spec/pnr-completeness.json
      // rule (same precedent as dividePnr's "at least one passenger must remain" check).
      if(p.names.length >= 10 && !p.ssrs.some(r => r.code === 'DEPS')){
        printErr('PNR INCOMPLETE - GROUP DEPOSIT REQUIRED FOR 10+ PASSENGERS (ENTRY: 3DEPS)');
        return;
      }
    }

    if(!p.locator) p.locator = genLocator();

    // Airline-initiated events (carrier cancellation, schedule change, waitlist clearing) can
    // only reach a booking that already sits in storage: a real airline never changes a flight
    // in the same instant an agent creates the booking. So they're rolled only when this save
    // follows a retrieval (*{LOCATOR} / queue) of an already-saved PNR - the flag is consumed
    // here, so a brand-new booking's ER/ticketing/ET flow is never ambushed by one.
    const airlineEventsDue = !!p.retrievedFromHistory;
    delete p.retrievedFromHistory;

    if(cancelling){
      logActivity(`PNR CANCELLED (${mode}) - ALL SEGMENTS REMOVED - RLOC ${p.locator}`);
      state.history[p.locator] = JSON.parse(JSON.stringify(p));
      print('PNR CANCELLED - ALL ITINERARY SEGMENTS REMOVED', 'hd');
      print(`  RLOC: ${p.locator}`);
    } else {
      if(airlineEventsDue){
        applyFlightCancellation(p);
        applyScheduleChanges(p);
        applyWaitlistClearing(p);
      }
      logActivity(`PNR SAVED (${mode}) - RLOC ${p.locator}`);
      state.history[p.locator] = JSON.parse(JSON.stringify(p));

      const now = new Date();
      const ts = `${pad(now.getDate(),2).trim()}${MONTHS[now.getMonth()]}  ${minutesToClock(now.getHours()*60+now.getMinutes())}`;
      print('END OF TRANSACTION COMPLETE', 'hd');
      print(`  ${ts}   RLOC: ${p.locator}`);

      if(EMAIL_DOCUMENTS[mode]){
        const doc = buildItineraryDocument(mode);
        print(`${EMAIL_DOCUMENTS[mode].label} DOCUMENT GENERATED - OPENING PRINT VIEW`, 'dim');
        logActivity(`${EMAIL_DOCUMENTS[mode].label} DOCUMENT SENT (${mode})`);
        openItineraryDocument(doc);
      }
    }

    if(mode === 'ET' || EMAIL_DOCUMENTS[mode]){
      state.pnr = freshPNR();
      state.lastDisplay = [];
      renderPnrPanel();
      refreshSeatMapPanelIfOpen();
      print('WORK AREA CLEARED - READY FOR NEXT ENTRY', 'dim');
    } else {
      refreshAndPrintPNR();
    }
  }

  function retrieveByLocator(loc){
    const rec = state.history[loc];
    if(!rec){ printErr('RECORD LOCATOR NOT FOUND'); return; }
    state.pnr = JSON.parse(JSON.stringify(rec));
    state.pnr.retrievedFromHistory = true;
    print(`PNR ${loc} RETRIEVED`);
    logActivity(`PNR RETRIEVED - RLOC ${loc}`);
    refreshAndPrintPNR();
  }

  // ---------- divide (SP) ----------
  // Only `names` (by array index) and `docs` (an explicit pax index) are unambiguously
  // per-passenger in this PNR model - infants link only by matching adult name string,
  // seats link only to a segment (not a passenger) and aren't reliably attributable, and
  // SSRs bake any pax number into free text only. So: names/infants(by adult name)/docs
  // (reindexed, same pattern as seat.segIdx after a segment cancel) move to the new PNR;
  // segments/phones/receivedFrom/remarks/osis/ssrs/formOfPayment/ticketing are copied
  // (real Sabre divide keeps the itinerary in both resulting PNRs); seats are dropped from
  // the new PNR (no passenger attribution to decide which seat goes where).
  function dividePnr(numsStr){
    const p = state.pnr;
    const incomplete = firstIncompleteMessage('divide_pnr');
    if(incomplete){ printErr(incomplete); return; }

    const uniq = Array.from(new Set(numsStr.split(',').map(s => parseInt(s,10))));
    for(const n of uniq){
      if(!n || n < 1 || n > p.names.length){ printErr('INVALID PASSENGER NUMBER - CHECK ENTRY AND REENTER'); return; }
    }
    if(uniq.length >= p.names.length){ printErr('UNABLE TO DIVIDE - AT LEAST ONE PASSENGER MUST REMAIN'); return; }

    const uniqDesc = uniq.slice().sort((a,b) => b-a);
    const removed = [];
    for(const n of uniqDesc){
      const idx = n-1;
      removed.push({ idx, name: p.names[idx] });
      p.names.splice(idx, 1);
    }
    removed.reverse();
    const movedNames = removed.map(r => r.name);
    const removedIdxSet = new Set(removed.map(r => r.idx));
    const removedIdxAsc = Array.from(removedIdxSet).sort((a,b) => a-b);
    const idxToNewPax = {};
    removed.forEach((r,i) => { idxToNewPax[r.idx] = i+1; });

    const movedInfants = [];
    p.infants = p.infants.filter(inf => {
      if(movedNames.includes(inf.adult)){ movedInfants.push(inf); return false; }
      return true;
    });

    const movedDocs = [];
    const remainingDocs = [];
    for(const d of p.docs){
      const originalIdx = d.pax - 1;
      if(removedIdxSet.has(originalIdx)){
        movedDocs.push({ ...d, pax: idxToNewPax[originalIdx] });
      } else {
        const shift = removedIdxAsc.filter(ri => ri < originalIdx).length;
        remainingDocs.push({ ...d, pax: originalIdx - shift + 1 });
      }
    }
    p.docs = remainingDocs;

    // Same pax-attribution/reindex pattern as docs above. A seat with no pax on file
    // (assigned before this feature existed, or left unattributed on a multi-pax PNR) has
    // no way to know which side of the divide it belongs to, so it's dropped from both -
    // same fate as before pax attribution existed at all.
    const movedSeats = [];
    const remainingSeats = [];
    for(const st of p.seats){
      if(!st.pax) continue;
      const originalIdx = st.pax - 1;
      if(removedIdxSet.has(originalIdx)){
        movedSeats.push({ ...st, pax: idxToNewPax[originalIdx] });
      } else {
        const shift = removedIdxAsc.filter(ri => ri < originalIdx).length;
        remainingSeats.push({ ...st, pax: originalIdx - shift + 1 });
      }
    }
    p.seats = remainingSeats;

    // Same pax-attribution/reindex pattern as docs/seats above - a child tag always has
    // a pax (set unconditionally in handleName, unlike seats' optional attribution), so
    // there's no "unattributed, drop from both" case to handle here.
    const movedChildren = [];
    const remainingChildren = [];
    for(const c of p.children){
      const originalIdx = c.pax - 1;
      if(removedIdxSet.has(originalIdx)){
        movedChildren.push({ ...c, pax: idxToNewPax[originalIdx] });
      } else {
        const shift = removedIdxAsc.filter(ri => ri < originalIdx).length;
        remainingChildren.push({ ...c, pax: originalIdx - shift + 1 });
      }
    }
    p.children = remainingChildren;

    const newPnr = freshPNR();
    newPnr.names = movedNames;
    newPnr.infants = movedInfants;
    newPnr.docs = movedDocs;
    newPnr.seats = movedSeats;
    newPnr.children = movedChildren;
    newPnr.segments = JSON.parse(JSON.stringify(p.segments));
    // Each segment's `seats` count is what priceItinerary multiplies the per-seat fare by
    // (see there) - left at the pre-divide party size on both sides, a WP after dividing
    // would silently price every resulting PNR for the *original* combined party instead of
    // its own, now-smaller one. Scale both copies to their own side's headcount (infants
    // don't count against seats here, matching how they never did at sell time either).
    newPnr.segments.forEach(seg => { seg.seats = movedNames.length; });
    p.segments.forEach(seg => { seg.seats = p.names.length; });
    newPnr.phones = JSON.parse(JSON.stringify(p.phones));
    newPnr.emails = JSON.parse(JSON.stringify(p.emails));
    newPnr.receivedFrom = p.receivedFrom;
    newPnr.remarks = JSON.parse(JSON.stringify(p.remarks));
    newPnr.osis = JSON.parse(JSON.stringify(p.osis));
    newPnr.ssrs = JSON.parse(JSON.stringify(p.ssrs));
    newPnr.formOfPayment = p.formOfPayment ? JSON.parse(JSON.stringify(p.formOfPayment)) : null;
    newPnr.ticketing = p.ticketing;
    newPnr.locator = genLocator();
    newPnr.activityLog = [{ stamp: nowStamp(), sine: state.sine || '----', text: `PNR CREATED - DIVIDED FROM RLOC ${p.locator}` }];
    state.history[newPnr.locator] = JSON.parse(JSON.stringify(newPnr));

    invalidatePricing();

    print('** PNR DIVIDED **', 'hd');
    print(`  NEW RLOC: ${newPnr.locator} - ${movedNames.join(', ')}`);
    print('  ORIGINAL RLOC RETAINED - RE-SAVE WITH ER TO UPDATE', 'dim');
    logActivity(`PNR DIVIDED - ${movedNames.join(', ')} TO NEW RLOC ${newPnr.locator}`);
    refreshAndPrintPNR();
  }

  // ---------- queues (QE/QN/QC) ----------
  function queueEnqueue(numStr){
    const p = state.pnr;
    const incomplete = firstIncompleteMessage('queue_place');
    if(incomplete){ printErr(incomplete); return; }

    const num = String(parseInt(numStr, 10));
    if(!state.queues[num]) state.queues[num] = [];
    if(!state.queues[num].includes(p.locator)) state.queues[num].push(p.locator);

    print(`PNR ${p.locator} QUEUED TO QUEUE ${num}`);
    logActivity(`QUEUED TO QUEUE ${num}`);

    state.pnr = freshPNR();
    state.lastDisplay = [];
    renderPnrPanel();
    refreshSeatMapPanelIfOpen();
    print('WORK AREA CLEARED - READY FOR NEXT ENTRY', 'dim');
  }

  function queueNext(numStr){
    const num = String(parseInt(numStr, 10));
    const q = state.queues[num] || [];
    if(q.length === 0){ print(`END OF QUEUE ${num} - NO PNRS REMAINING`, 'dim'); return; }

    const loc = q.shift();
    const rec = state.history[loc];
    if(!rec){ printErr(`QUEUE ${num} REFERENCED UNKNOWN RECORD ${loc}`); return; }

    state.pnr = JSON.parse(JSON.stringify(rec));
    state.pnr.retrievedFromHistory = true;
    print(`PNR ${loc} RETRIEVED FROM QUEUE ${num} - ${q.length} REMAINING`);
    logActivity(`RETRIEVED FROM QUEUE ${num}`);
    refreshAndPrintPNR();
  }

  function queueCount(numStr){
    const nums = numStr
      ? [String(parseInt(numStr, 10))]
      : Object.keys(state.queues).filter(n => state.queues[n].length > 0).sort((a, b) => Number(a) - Number(b));

    if(nums.length === 0){ print('NO QUEUES WITH PNRS ON FILE', 'dim'); return; }

    print(`QUEUE COUNT - PCC ${state.pcc || '----'}`, 'hd');
    for(const n of nums){
      const count = (state.queues[n] || []).length;
      const label = QUEUE_CATEGORIES[n] ? `  ${QUEUE_CATEGORIES[n]}` : '';
      print(`  Q${pad(n, 4)}${pad(String(count), 4)}${label}`);
    }
  }

  // ---------- ticketing (W‡PQ1‡F...) ----------
  function genTicketNumber(locator, identifier){
    const seed = hashStr(`${locator}${identifier}TKT`);
    const rng = mulberry32(seed);
    const serial = String(Math.floor(rng()*10000000000)).padStart(10,'0');
    return serial;
  }

  // W‡PQ1‡F{CASH|CHECK|*VI...}: real Sabre ticketing takes the saved price quote and the
  // form of payment in ONE entry, not as separate PNR fields beforehand.
  function issueTickets(pqStr, fop, cardType, cardNum, mm, yy){
    const p = state.pnr;
    const incomplete = firstIncompleteMessage('issue_tickets');
    if(incomplete){ printErr(incomplete); return; }
    if(!p.pricing.saved){ printErr('UNABLE TO TICKET - PRICE QUOTE NOT SAVED (ENTRY: WPRQ)'); return; }
    if(parseInt(pqStr,10) !== 1){ printErr('UNABLE TO TICKET - PQ' + pqStr + ' NOT ON FILE (ONLY PQ1 EXISTS - SEE *PQS)'); return; }
    if(fop === 'CASH') p.formOfPayment = { type:'CASH', display:'CASH' };
    else if(fop === 'CHECK') p.formOfPayment = { type:'CHECK', display:'CHECK' };
    else {
      const month = parseInt(mm,10);
      if(!CARD_TYPES[cardType]){ printErr(`UNKNOWN CARD TYPE ${cardType} - VALID: ${Object.keys(CARD_TYPES).join(' ')}`); return; }
      if(month < 1 || month > 12){ printErr('INVALID EXPIRY MONTH - USE /MMYY'); return; }
      p.formOfPayment = { type:'CC', display:`CC ${cardType} ${maskCard(cardNum)}  EXP ${mm}/${yy}  (${CARD_TYPES[cardType]})` };
    }

    const validatingCarrier = p.segments[0].airline;
    const numericCode = AIRLINE_NUMERIC_CODES[validatingCarrier] || '000';

    for(const name of p.names){
      const serial = genTicketNumber(p.locator, name);
      p.tickets.push({ passenger: name, ticketNum: `${numericCode}-${serial}`, isInfant:false });
    }
    for(const inf of p.infants){
      const identifier = `${inf.surname}/${inf.given}`;
      const serial = genTicketNumber(p.locator, identifier);
      p.tickets.push({ passenger: identifier, ticketNum: `${numericCode}-${serial}`, isInfant:true });
    }

    print('** ELECTRONIC TICKET ISSUED **', 'hd');
    for(const t of p.tickets){
      print(`  ${pad(t.passenger + (t.isInfant ? ' (INF)' : ''), 28)} ${t.ticketNum}`);
    }
    print(`VALIDATING CARRIER: ${validatingCarrier}   FORM OF PAYMENT: ${p.formOfPayment.display}`, 'dim');
    logActivity(`TICKETED - ${p.tickets.length} TICKET(S) ISSUED, VALIDATING CARRIER ${validatingCarrier}`);
    // Reissuing fresh (rather than exchanging via WFR) means any pending exchange
    // opportunity is moot - don't leave it lingering.
    p.priorTickets = [];
    p.priorPricing = null;
    refreshAndPrintPNR();
  }

  function voidTickets(nStr){
    const p = state.pnr;
    const incomplete = firstIncompleteMessage('void_tickets');
    if(incomplete){ printErr(incomplete); return; }
    // WV{N}: N is the ticket's line in the ticket field (the TKT rows of *R); bare WV
    // voids every ticket on file (this trainer's simplification).
    let voided = p.tickets;
    if(nStr){
      const n = parseInt(nStr,10);
      if(n < 1 || n > p.tickets.length){ printErr('INVALID TICKET LINE NUMBER - CHECK *R'); return; }
      voided = [p.tickets[n-1]];
    }
    print('** TICKET(S) VOIDED **', 'hd');
    for(const t of voided){
      print(`  ${pad(t.passenger + (t.isInfant ? ' (INF)' : ''), 28)} ${t.ticketNum}`);
    }
    const count = voided.length;
    p.tickets = p.tickets.filter(t => !voided.includes(t));
    logActivity(`TICKET(S) VOIDED - ${count} TICKET(S)`);
    refreshAndPrintPNR();
  }

  function refundTickets(nStr, doRefund){
    const p = state.pnr;
    const incomplete = firstIncompleteMessage('refund_tickets');
    if(incomplete){ printErr(incomplete); return; }
    const line = parseInt(nStr,10);
    if(line < 1 || line > p.tickets.length){ printErr('INVALID TICKET LINE NUMBER - CHECK *R'); return; }

    const rules = FARE_RULES[p.segments[0].cls] || null;
    if(rules && !rules.refundable){ printErr('UNABLE TO REFUND - NONREFUNDABLE FARE BASIS'); return; }

    const total = p.pricing ? p.pricing.total : 0;
    const fee = rules ? rules.cancellationFee : 0;
    const amount = Math.max(0, total - fee);
    if(!doRefund){
      // WFRATR{N} alone only displays the refund information, like real Sabre; /REF commits.
      print('** REFUND INFORMATION **', 'hd');
      print(`  TICKET ${p.tickets[line-1].ticketNum}   FARE BASIS ${p.pricing ? p.pricing.fareBasis : '-'}`, 'dim');
      print(`  REFUND AMOUNT: USD ${amount.toFixed(2)}${fee ? `  (CANCELLATION FEE USD ${fee.toFixed(2)} DEDUCTED)` : ''}`);
      print(`  TO REFUND (ALL TICKETS ON FILE) ENTER: WFRATR${line}/REF`, 'dim');
      return;
    }
    print('** TICKET(S) REFUNDED **', 'hd');
    for(const t of p.tickets){
      print(`  ${pad(t.passenger + (t.isInfant ? ' (INF)' : ''), 28)} ${t.ticketNum}`);
    }
    print(`REFUND AMOUNT: USD ${amount.toFixed(2)}${fee ? `  (CANCELLATION FEE USD ${fee.toFixed(2)} DEDUCTED)` : ''}`, 'dim');
    const count = p.tickets.length;
    p.tickets = [];
    p.pricing = null;
    logActivity(`TICKET(S) REFUNDED - ${count} TICKET(S), USD ${amount.toFixed(2)}`);
    refreshAndPrintPNR();
  }

  // Real Sabre's "WFR{TICKET#}" starts an exchange against an already-issued ticket, applies
  // its value toward the newly re-priced itinerary, and either collects a difference
  // (ADCOLL) or leaves a residual, before reissuing. Real Sabre's full process is a heavier
  // multi-step workflow (WFR -> an auto-priced price-quote record -> a separate reissue
  // commit entry); this is a deliberately simplified single-entry version that keeps the
  // real training value (apply old value, show ADCOLL/residual, reissue) without simulating
  // that machinery.
  function exchangeTicket(ticketNum){
    const p = state.pnr;
    const incomplete = firstIncompleteMessage('exchange_ticket');
    if(incomplete){ printErr(incomplete); return; }

    const oldTicket = p.priorTickets.find(t => t.ticketNum === ticketNum);
    if(!oldTicket){ printErr('INVALID TICKET NUMBER - CHECK ENTRY AND REENTER'); return; }

    const diff = Math.round((p.pricing.total - p.priorPricing.total) * 100) / 100;

    const validatingCarrier = p.segments[0].airline;
    const numericCode = AIRLINE_NUMERIC_CODES[validatingCarrier] || '000';
    const newTickets = [];
    for(const name of p.names){
      // Distinct seed input (the old ticket number) so the reissue gets a fresh number -
      // genTicketNumber(locator, name) alone would regenerate the same one as before.
      const serial = genTicketNumber(p.locator, `${name}EXCH${oldTicket.ticketNum}`);
      newTickets.push({ passenger: name, ticketNum: `${numericCode}-${serial}`, isInfant:false });
    }
    for(const inf of p.infants){
      const identifier = `${inf.surname}/${inf.given}`;
      const serial = genTicketNumber(p.locator, `${identifier}EXCH${oldTicket.ticketNum}`);
      newTickets.push({ passenger: identifier, ticketNum: `${numericCode}-${serial}`, isInfant:true });
    }
    p.tickets = newTickets;
    p.priorTickets = [];
    p.priorPricing = null;

    print('** EXCHANGE PROCESSED **', 'hd');
    print(`  ORIGINAL TICKET: ${oldTicket.ticketNum}   NEW FARE BASIS: ${p.pricing.fareBasis}`, 'dim');
    if(diff > 0) print(`  ADDITIONAL COLLECTION (ADCOLL): USD ${diff.toFixed(2)}`);
    else if(diff < 0) print(`  RESIDUAL VALUE: USD ${(-diff).toFixed(2)} (NON-REFUNDABLE PER FARE RULES)`, 'dim');
    else print('  EVEN EXCHANGE - NO ADDITIONAL COLLECTION');
    for(const t of p.tickets){
      print(`  ${pad(t.passenger + (t.isInfant ? ' (INF)' : ''), 28)} ${t.ticketNum}`);
    }
    logActivity(`TICKET EXCHANGED - ${oldTicket.ticketNum} -> ${p.tickets.map(t=>t.ticketNum).join(', ')}, ${diff>=0?'ADCOLL':'RESIDUAL'} USD ${Math.abs(diff).toFixed(2)}`);
    refreshAndPrintPNR();
  }

  function showHistory(){
    const log = state.pnr.activityLog || [];
    if(log.length === 0){ print('NO HISTORY AVAILABLE FOR THIS PNR', 'dim'); return; }
    print(`PNR ACTIVITY HISTORY${state.pnr.locator ? '  RLOC: '+state.pnr.locator : ''}`, 'hd');
    printBlank();
    for(const entry of log){
      print(` ${entry.stamp}  ${pad(entry.sine,6)} ${entry.text}`);
    }
  }

  // ---------- help ----------
  function showHelp(){
    print('GDS TRAINER ENTRY REFERENCE', 'hd');
    printBlank();
    print('SPECIAL KEYS', 'hd');
    print('  *   Display key - retrieves/displays PNR data   e.g. *A, *H, *I');
    print('  ‡   Cross of Lorraine - separates qualifiers inside one entry (availability airline');
    print('      filter, 1R‡7, ticketing W‡PQ1‡FCASH, email PE‡ADDRESS‡). Some fonts show it as ¥ -');
    print('      both are accepted. Any other line containing it runs as several commands, in');
    print('      order, each as if entered separately   e.g. SI‡115AUGDFWORD');
    print('  ¤   Change key - edits one line of a field in place, by that field\'s own prefix');
    print('      plus a line number scoped to that field   e.g. 92¤214555-9999-A   ~ also works');
    print('  Type the real character with Ctrl+\\ (‡), Ctrl+[ (¥) or Ctrl+] (¤) - inserts it at');
    print('  the cursor, like a real GDS terminal\'s own keymap. "/" works for ‡ in the airline filter.');
    print('  Full worked examples in docs/SPECIAL-KEYS-GUIDE.md.');
    printBlank();
    print('SIGN ON/OFF', 'hd');
    print('  SI[sine/pcc]        Sign in           e.g. SI  or  SI1234AA/DFW1');
    print('  SO                  Sign out');
    printBlank();
    print('AVAILABILITY', 'hd');
    print('  1{DD}{MMM}{ORG}{DST}   Air availability   e.g. 115AUGDFWORD   (A15AUG... is not an entry)');
    print('    optional qualifiers, appended in this order:');
    print('      {TIME}[A|P]   departing at/after a time - 12-hour or 24-hour   e.g. 115AUGDFWORD11A or ...1100');
    print('      /N  /D        non-stop only / direct only                        e.g. 115AUGDFWORD/N');
    print('      ‡{AL}         only that airline                                  e.g. 115AUGDFWORD‡AA');
    print('  1R                     Return availability: last search reversed, same date');
    print('  1R{DD}[{MMM}]          ... on that date   e.g. 1R20AUG  or  1R20');
    print('  1R‡{N}                 ... N days after the last search date   e.g. 1R‡7');
    print('                         (the same time/airline qualifiers can follow any 1R)');
    print('  AF{DD}{MMM}{ORG}{DST}  Flexible-date availability (simulator extension, not a real Sabre');
    print('                         entry) - lowest indicative fare per day, +/-3 days, nonstop only');
    printBlank();
    print('SCHEDULE', 'hd');
    print('  S{DD}{MMM}{ORG}{DST}   Flight schedule, 7-day window from the given date -');
    print('                         times/equipment only, no booking classes or seats   e.g. S15AUGDFWORD');
    printBlank();
    print('FARES', 'hd');
    print('  FQ{ORG}{DST}[{DD}{MMM}]  Fare quote by city pair - indicative only   e.g. FQDFWORD15AUG');
    print('  FQ{ORG}{DST}‡B{CLASS}    Fare rules for one booking class            e.g. FQDFWORD‡BY');
    print('  WP                       Price the itinerary (shown, not saved)');
    print('  WPRQ                     Price and save the quote as PQ1 (required before ticketing)');
    print('  WPNC / WPNCS             Price without a corporate/negotiated fare / lowest fare');
    print('  WPAC*{CODE}              Price with an account code   e.g. WPAC*ACME01');
    print('  WP*BAG                   Display the priced itinerary\'s baggage allowance');
    print('  *PQS  *PQ1               Display the stored price quote');
    printBlank();
    print('SELL', 'hd');
    print('  0{LN}{CLASS}{SEATS}                        Sell from avail line   e.g. 04Y1');
    print('  0{SEATS}{CLASS}{LN}{CLASS}{LN}             Sell a connection (two avail lines)   e.g. 02Y1M2');
    print('  0{AL}{FLT}{CLASS}{DD}{MMM}{ORG}{DST}{STATUS}{SEATS}');
    print('                                              Direct/long sell   e.g. 0AA100Y15AUGDFWORDNN1');
    print('A class at 0 remaining sells as a waitlist request (status HL) instead of', 'dim');
    print('being blocked - a real seat count still short-blocks as before.', 'dim');
    printBlank();
    print('PNR BUILD', 'hd');
    print('  Minimum to save (P.R.I.N.T.): Phone, Received-from, Itinerary, Name, Ticket arrangement.');
    print('  -{SURNAME}/{GIVEN} {TITLE}          Name field   e.g. -SMITH/JOHN MR');
    print('  -{N}{SURNAME}/{G1} {T1}/{G2} {T2}   Multiple passengers, same surname');
    print('                                       e.g. -2SMITH/JOHN MR/JANE MRS');
    print('  -{SURNAME}/{GIVEN} {TITLE}(INF{ISURNAME}/{IGIVEN}/{DOB})');
    print('                                       Name with an associated lap infant');
    print('                                       e.g. -SMITH/JOHN MR(INFSMITH/BABY/12JAN26)');
    print('  -{SURNAME}/{GIVEN} {TITLE}(CHD)     Child fare - discounted fare, still occupies a seat');
    print('                                       e.g. -SMITH/JOHNNY MSTR(CHD)');
    print('  9{NUMBER}-{LOC}                     Phone field   e.g. 9214555-1234-A');
    print('  9/{CTY}{NUMBER}-{LOC}               Phone field, out-of-area   e.g. 9/BOS617-555-1234-A');
    print('  PE‡{ADDRESS}‡                       Email field   e.g. PE‡JSMITH@EXAMPLE.COM‡  (== types _)');
    print('  6{TEXT}                             Received from   e.g. 6JSMITH');
    print('  5{TEXT}                             General remark (agency-internal)   e.g. 5VIP - HANDLE WITH CARE');
    print('  7TAW/                               Ticketing: at will (ticket on/before departure)');
    print('  7TAW{DD}{MMM}/{HHMM}                Ticketing at will, queued to date/time');
    print('  7TAX{DD}{MMM}/{HHMM}                Ticketing time limit (simulator extension)');
    printBlank();
    print('TICKETING', 'hd');
    print('  W‡PQ1‡FCASH               Ticket the saved quote with a form of payment (ticketing');
    print('  W‡PQ1‡FCHECK              needs a saved PNR with a fare quote saved by WPRQ). The form');
    print('  W‡PQ1‡F*VI4111111111111111/0927   of payment travels IN the entry - there is no separate FP');
    print('                            entry. Card types: VI CA AX DC DS JC.');
    print('  WV{N}                     Void ticket line N (bare WV voids all) - same-day reversal.');
    print('                            The saved quote stays on file, so W‡PQ1‡... can reissue.');
    print('  WFRATR{N}                 Display refund information for ticket line N');
    print('  WFRATR{N}/REF             Refund the tickets - clears the fare quote (re-price with WPRQ).');
    print('                            Blocked for a nonrefundable fare basis.');
    print('  WFR{TICKET#}              Exchange an issued ticket after a fare/itinerary change -');
    print('                            13 digits, dash optional. Re-price first (WPRQ); shows');
    print('                            ADCOLL/residual and reissues.');
    print('  Changing the itinerary after ticketing voids the ticket(s) - reprice then reissue.');
    printBlank();
    print('SPECIAL SERVICE / OTHER SERVICE INFO', 'hd');
    print('  3{SSRCODE}[/{TEXT}][-{N}.1]    Special service request   e.g. 3VGML  or  3VGML/NO SOY-1.1');
    print('  3OSI{AL}{TEXT}                 Other service info   e.g. 3OSIAA VIP PASSENGER');
    print('  FF{AL}{NUMBER}[/{AL2}][-{N}.1] Frequent flyer number   e.g. FFAA1234567 or FFAA1234567-1.1');
    print('SSR codes: WCHR WCHS WCHC VGML BBML CHML KSML MOML DBML BLND DEAF UMNR PETC BSCT SPML XBAG', 'dim');
    print('           DEPS (group deposit, 10+ pax) EXST/CBBG/STCR (extra seat purchase)', 'dim');
    printBlank();
    print('PASSENGER DOCUMENTS (APIS)', 'hd');
    print('  3DOCS/{TYPE}/{COUNTRY}/{NUMBER}/{NATIONALITY}/{DOB}/{SEX}/{EXPIRY}/{SURNAME}/{GIVEN}[-{N}.1]');
    print('  e.g. 3DOCS/P/US/123456789/US/12JAN90/M/25DEC30/SMITH/JOHN-1.1', 'dim');
    print('  TYPE: P (passport). DOB/EXPIRY: DDMONYY. SEX: M or F. Without -N.1 the passenger is', 'dim');
    print('  matched by SURNAME/GIVEN against the names on file.', 'dim');
    printBlank();
    print('SEATS', 'hd');
    print('  4G{N}*          Display seat map for itinerary segment N   e.g. 4G1*');
    print('  4G{N}/{SEAT}    Assign a seat on segment N   e.g. 4G1/14A   (add -N.1 to name the passenger)');
    print('  4G{N}/W  4G{N}/A  First open window / aisle seat   e.g. 4G1/W');
    print('  4GX{N}  4GX{N}/{SEAT}  4GXALL   Delete seats   e.g. 4GX1/14A');
    print('  *B              Display seat assignments');
    printBlank();
    print('ENCODE / DECODE', 'hd');
    print('  W/*{CODE}       Decode a 3-letter airport/city code   e.g. W/*ORD');
    print('  W/-CC{TEXT}     Encode: find a code from a city name      e.g. W/-CCCHICAGO');
    print('  W/-AP{TEXT}     Encode: find a code from an airport name  e.g. W/-APLAGUARDIA');
    printBlank();
    print('PNR MANAGEMENT', 'hd');
    print('  *A  or  *R  or  *      Display the whole PNR');
    print('  *H                     Display PNR activity history (chronological log)');
    print('  *{LOCATOR}             Retrieve PNR by record locator');
    print('  *I / *N / *P / *T      Display only: itinerary / names / contact (phone+email) /');
    print('                         ticketing (arrangement+tickets)');
    print('  *PE / *FF / *PQS / *B  Display only: email / frequent flyer / price quote / seating');
    print('  D{N}  or  D{N}/{M}     Divide passenger(s) into a new PNR   e.g. D2 or D2/3  (a one-step');
    print('                         simplification of the real multi-step divide)');
    print('                         Itinerary/contact/ticketing fields are copied to the new');
    print('                         PNR; both PNRs then need a fresh fare quote (WPRQ).');
    print('  X{N}                   Cancel numbered element N');
    print('  X{N}-{M}, X{N}/{M}     Cancel a range or list of elements   e.g. X3-5 or X2/5/7');
    print('  XI                     Cancel entire itinerary (all segments)');
    print('  QP/{Q}  Q/{Q}  QC/     Place on queue / access next on queue / count queues');
    print('  Change key (¤, or ~ as an ASCII fallback) edits one line of a field in place -');
    print('  addressed by that field\'s own prefix plus a line number scoped to that field');
    print('  (e.g. "phone line 2"), not a PNR-wide element number:');
    print('    -{N}¤{SURNAME}/{GIVEN} {TITLE}   Change name line N      e.g. -1¤SMITH/JANE MRS');
    print('    9{N}¤{NUMBER}-{LOC}              Change phone line N     e.g. 92¤214555-9999-A');
    print('    PE{N}¤{ADDRESS}                  Change email line N     e.g. PE1¤JSMITH@EXAMPLE.COM');
    print('    5{N}¤{TEXT}                      Change remark line N    e.g. 51¤VIP - HANDLE WITH CARE');
    print('    6¤{TEXT}                          Change received from    e.g. 6¤JSMITH');
    print('  Other field types (segments, seats, SSR, etc.) still need X{N} then re-add.');
    print('  I                      Ignore PNR (discard unsaved work)');
    print('  IR                     Ignore changes and redisplay the PNR as last saved');
    print('  ER                     End transaction, redisplay');
    print('  ET                     End transaction, clear work area');
    printBlank();
    print('Everything above is entered on the command line and submitted with Enter.', 'dim');
    print('Chain several commands in one line with ‡   e.g. SI‡115AUGDFWORD', 'dim');
  }

  // ---------- sign in/out ----------
  function signIn(rest){
    rest = (rest||'').trim();
    let sine = '9TAA', pcc = 'DFW1';
    if(rest){
      const parts = rest.split('/');
      if(parts[0]) sine = parts[0].toUpperCase();
      if(parts[1]) pcc = parts[1].toUpperCase();
    }
    state.signedIn = true;
    state.sine = sine;
    state.pcc = pcc;
    const now = new Date();
    print('GDS TRAINER - SIGN IN COMPLETE', 'hd');
    print(`  AGENT SINE: ${sine}   PCC: ${pcc}   ${MONTHS[now.getMonth()]}${pad(now.getDate(),2).trim()} ${now.getFullYear()}`);
    printBlank();
    print('TYPE HELP FOR COMMAND REFERENCE', 'dim');
    renderPnrPanel();
  }

  function signOut(){
    print('SIGNED OFF', 'hd');
    state.signedIn = false;
    state.sine = null;
    state.pcc = null;
    renderPnrPanel();
    switchDockTab('pnr');
  }

  // ---------- boot ----------
  function boot(){
    print('GDS TRAINER', 'hd');
    print('GLOBAL DISTRIBUTION SYSTEM - TERMINAL EMULATION', 'dim');
    print('-----------------------------------------------', 'dim');
    printBlank();
    print('NOT SIGNED IN', 'dim');
    print('TYPE SI TO SIGN IN   ·   HELP FOR COMMAND REFERENCE', 'dim');
    renderPnrPanel();
    refreshSeatMapPanelIfOpen();
  }
  // called at the bottom of this file, once the dock DOM refs below are
  // declared - boot() touches them via renderPnrPanel()/refreshSeatMapPanelIfOpen().

  // ---------- command handlers (dispatched via COMMAND_GRAMMAR, see spec/README.md) ----------
  function handleName(u){
    let workingText = u.slice(1).trim();
    const infMatch = workingText.match(/\(INF([A-Z][A-Z\-' ]*)\/([A-Z][A-Z\-' ]*)\/(\d{1,2}[A-Z]{3}\d{2})\)\s*$/);
    let infantData = null;
    if(infMatch){
      infantData = { surname: infMatch[1].trim(), given: infMatch[2].trim(), dob: infMatch[3] };
      workingText = workingText.slice(0, infMatch.index).trim();
    } else if(/\(INF[^)]*\)\s*$/.test(workingText)){
      // Looks like an attempted infant clause (starts "(INF", ends the entry
      // in ")") that just didn't match the strict shape above - most often a
      // 4-digit year, since that's the natural way to type a date. Without
      // this, the malformed clause falls through to the plain name-splitting
      // logic below and gets misread as extra passenger names, surfacing a
      // baffling "PARTY SIZE EXCEEDS SEATS SOLD" error instead of the actual
      // problem.
      printErr('FORMAT - INFANT MUST BE (INF{SURNAME}/{GIVEN}/{DDMONYY})   e.g. (INFSMITH/BABY/12JAN26) - DOB USES A 2-DIGIT YEAR');
      return;
    }
    if(!workingText.includes('/')){ printErr('FORMAT - NAME MUST BE SURNAME/GIVEN NAME'); return; }
    const parts = workingText.split('/').map(s => s.trim()).filter(s => s.length);
    const headMatch = parts.length >= 2 ? parts[0].match(/^(\d{1,2})?([A-Z][A-Z\-' ]*)$/) : null;
    if(!headMatch){ printErr('FORMAT - NAME MUST BE SURNAME/GIVEN NAME'); return; }
    const surname = headMatch[2];
    const groupCount = headMatch[1] ? parseInt(headMatch[1],10) : null;
    const incoming = parts.slice(1);
    const maxParty = state.pnr.segments.length ? Math.min(...state.pnr.segments.map(s => s.seats)) : null;

    // Group placeholder shorthand: -{N}TBA/TBA creates N identical "TBA/TBA" placeholder
    // passengers in one entry (real Sabre group convention - unnamed pax held with
    // identical placeholder names, distinguished only by position in the name list, not
    // synthesized unique strings) rather than spelling out N individual TBA/TBA entries.
    // Real names replace a placeholder later via X{n} (cancel that NM element) then an
    // ordinary name entry - no separate "replace" command needed.
    if(groupCount && groupCount > 1 && incoming.length === 1 && surname === 'TBA' && incoming[0] === 'TBA'){
      if(maxParty !== null && state.pnr.names.length + groupCount > maxParty){
        printErr(`UNABLE TO ADD NAME - PARTY SIZE EXCEEDS SEATS SOLD (${maxParty}) - SELL ADDITIONAL SEATS OR CANCEL A NAME`);
        return;
      }
      for(let i=0;i<groupCount;i++) state.pnr.names.push('TBA/TBA');
      print(`NAMES ADDED - ${groupCount} TBA/TBA PLACEHOLDER(S) (GROUP - REPLACE WITH REAL NAMES BEFORE TICKETING)`);
      logActivity(`NAMES ADDED - ${groupCount} TBA/TBA PLACEHOLDER(S)`);
      refreshAndPrintPNR();
      return;
    }

    if(maxParty !== null && state.pnr.names.length + incoming.length > maxParty){
      printErr(`UNABLE TO ADD NAME - PARTY SIZE EXCEEDS SEATS SOLD (${maxParty}) - SELL ADDITIONAL SEATS OR CANCEL A NAME`);
      return;
    }
    // Child fare: a (CHD) suffix on any one /-separated given-name token (e.g.
    // -SMITH/JOHN MR/JOHNNY MSTR(CHD)) tags that specific passenger, unlike the lap
    // infant suffix above which is stripped from the end of the whole entry instead -
    // a child is a fully named, seat-occupying passenger already handled by the loop
    // below, not a second person to record separately, so this only needs a fare-type
    // flag (state.pnr.children, referencing the pax index the same way docs/seats do)
    // for priceItinerary to apply CLASS_FARE_MULT's sibling discount to. No DOB is
    // captured (unlike infants) since nothing here does age-based eligibility checks -
    // just a fare type.
    const added = [];
    const addedDisplay = [];
    for(const g of incoming){
      const chdMatch = g.match(/^([A-Z][A-Z\-' ]*?)\s*\(CHD\)$/);
      const given = chdMatch ? chdMatch[1].trim() : g;
      const full = `${surname}/${given}`;
      state.pnr.names.push(full);
      added.push(full);
      if(chdMatch){
        state.pnr.children.push({ pax: state.pnr.names.length });
        // Single space here (vs. the double-space join between names below) so "(CHD)"
        // visibly binds to the name right before it, not to whichever name comes next.
        addedDisplay.push(`${full} (CHD)`);
      } else {
        addedDisplay.push(full);
      }
    }
    print(`NAME${added.length > 1 ? 'S' : ''} ADDED - ${addedDisplay.join('  ')}`);
    logActivity(`NAME${added.length > 1 ? 'S' : ''} ADDED - ${addedDisplay.join('  ')}`);
    if(infantData){
      const dv = infantData.dob.match(/^(\d{1,2})([A-Z]{3})(\d{2})$/);
      const day = dv ? parseInt(dv[1],10) : 0;
      if(!dv || MONTHS.indexOf(dv[2]) < 0 || day < 1 || day > 31){
        printErr('FORMAT - INVALID INFANT DOB, USE DDMONYY e.g. 12JAN26');
      } else {
        const adultRef = added[added.length-1];
        state.pnr.infants.push({ adult: adultRef, surname: infantData.surname, given: infantData.given, dob: infantData.dob });
        print(`INFANT ADDED - ${infantData.surname}/${infantData.given}  DOB ${infantData.dob}  (TRAVELS WITH ${adultRef})`);
        logActivity(`INFANT ADDED - ${infantData.surname}/${infantData.given}  DOB ${infantData.dob}`);
      }
    }
    refreshAndPrintPNR();
  }

  function handlePhone(u){
    const text = u.slice(1).trim();
    const pm = text.match(/^(?:\/([A-Z]{3}))?(\d[\d\-]{4,14})-([A-Z]{1,3})$/);
    if(!pm || !PHONE_LOC_CODES.includes(pm[3].toUpperCase())){
      printErr('FORMAT - PHONE MUST BE 9NUMBER-LOC or 9/CTYNUMBER-LOC  e.g. 9214555-1234-A or 9/DFW555-1234-A'); return;
    }
    const formatted = `${pm[1] ? '/'+pm[1].toUpperCase() : ''}${pm[2]}-${pm[3].toUpperCase()}`;
    state.pnr.phones.push(formatted);
    print(`PHONE ADDED - 9${formatted}`);
    logActivity(`PHONE ADDED - 9${formatted}`);
    refreshAndPrintPNR();
  }

  function handleEmail(addr){
    // "==" stands for an underscore (the key a real host terminal can't send), and
    // "@" may arrive as "///" in real Sabre - only the underscore form is modeled.
    const text = addr.trim().replace(/==/g, '_');
    const em = text.match(/^([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})$/);
    if(!em){
      printErr('FORMAT - EMAIL MUST BE PE‡{ADDRESS}‡  e.g. PE‡JSMITH@EXAMPLE.COM‡'); return;
    }
    state.pnr.emails.push(em[1]);
    print(`EMAIL ADDED - ${em[1]}`);
    logActivity(`EMAIL ADDED - ${em[1]}`);
    refreshAndPrintPNR();
  }

  function handleReceivedFrom(u){
    const text = u.slice(1).trim();
    if(!text){ printErr('FORMAT - RECEIVED FROM TEXT REQUIRED'); return; }
    state.pnr.receivedFrom = text;
    print(`RECEIVED FROM ADDED - ${text}`);
    logActivity(`RECEIVED FROM ADDED - ${text}`);
    refreshAndPrintPNR();
  }

  function addTicketingAtWill(){
    state.pnr.ticketing = '7TAW/ (TICKETING AT WILL - TICKET ON OR BEFORE DEPARTURE)';
    print('TICKETING ARRANGEMENT ADDED - 7TAW/');
    logActivity('TICKETING ARRANGEMENT ADDED - 7TAW/');
    refreshAndPrintPNR();
  }

  function addTicketingAtWillDated(day, mon, time){
    const dinfo = parseDate(day, mon);
    if(!dinfo){ printErr('INVALID DATE - CHECK ENTRY AND REENTER'); return; }
    const timeSuffix = time ? '/'+time : '/';
    state.pnr.ticketing = `7TAW${dinfo.day}${dinfo.mon}${timeSuffix} (TICKETING AT WILL - QUEUED ${dinfo.day}${dinfo.mon}${time ? ' '+time : ''})`;
    print(`TICKETING ARRANGEMENT ADDED - 7TAW${dinfo.day}${dinfo.mon}${timeSuffix}`);
    logActivity(`TICKETING ARRANGEMENT ADDED - 7TAW${dinfo.day}${dinfo.mon}${timeSuffix}`);
    refreshAndPrintPNR();
  }

  function addTicketingTimeLimit(day, mon, time){
    const dinfo = parseDate(day, mon);
    if(!dinfo){ printErr('INVALID DATE - CHECK ENTRY AND REENTER'); return; }
    state.pnr.ticketing = `7TAX${dinfo.day}${dinfo.mon}/${time} (TIME LIMIT - TICKET BY ${dinfo.day}${dinfo.mon} ${time})`;
    print(`TICKETING ARRANGEMENT ADDED - 7TAX${dinfo.day}${dinfo.mon}/${time}`);
    logActivity(`TICKETING ARRANGEMENT ADDED - 7TAX${dinfo.day}${dinfo.mon}/${time}`);
    refreshAndPrintPNR();
  }

  function addFqtv(airline, num, paxStr, tierCode, partner){
    const paxNum = paxStr ? parseInt(paxStr,10) : null;
    if(paxStr && (paxNum < 1 || paxNum > state.pnr.names.length)){ printErr('INVALID PASSENGER NUMBER - CHECK NAME FIELD'); return; }
    let text = `FQTV ${airline} FREQUENT FLYER NUMBER  ${airline}${num}`;
    if(partner) text += `  PARTNER ${partner}`;
    if(paxNum) text += `  PAX ${paxNum} (${state.pnr.names[paxNum-1]})`;
    if(tierCode){
      const tierName = LOYALTY_TIERS[tierCode];
      if(!tierName){ printErr(`UNKNOWN LOYALTY TIER ${tierCode} - VALID: ${Object.keys(LOYALTY_TIERS).join(' ')}`); return; }
      text += `  TIER: ${tierName}`;
    }
    const entry = { code:'FQTV', text };
    state.pnr.ssrs.push(entry);
    print(`SSR ADDED - ${entry.text}`);
    logActivity(`SSR ADDED - ${entry.text}`);
    refreshAndPrintPNR();
  }

  function addDocs(type, country, number, nationality, dob, sex, expiry, surname, given, paxStr){
    const desc = DOCUMENT_TYPES[type];
    if(!desc){ printErr(`UNKNOWN DOCUMENT TYPE ${type} - VALID: ${Object.keys(DOCUMENT_TYPES).join(' ')}`); return; }
    // Passenger: the -N.1 suffix when given, otherwise whichever name on file matches the
    // SURNAME/GIVEN typed in the entry (real DOCS entries carry the name inline).
    const infantStr = null;
    let infantFound = null;
    if(!paxStr){
      const want = `${surname.trim()}/${given.trim()}`;
      const idx = state.pnr.names.findIndex(n => n === want || n.startsWith(want + ' '));
      if(idx >= 0) paxStr = String(idx + 1);
      else {
        // An infant's own DOCS entry: matched by the infant's name, filed against the adult.
        const inf = state.pnr.infants.find(i => i.surname === surname.trim() && i.given === given.trim());
        if(inf){
          const ai = state.pnr.names.indexOf(inf.adult);
          if(ai >= 0){
            paxStr = String(ai + 1);
            infantFound = state.pnr.infants.filter(i => i.adult === inf.adult).indexOf(inf) + 1;
          }
        }
      }
    }
    const paxNum = parseInt(paxStr,10);
    if(!paxNum || paxNum < 1 || paxNum > state.pnr.names.length){ printErr('INVALID PASSENGER NUMBER - CHECK NAME FIELD'); return; }
    let infantNum = infantFound;
    if(infantStr){
      infantNum = parseInt(infantStr,10);
      const adultInfants = state.pnr.infants.filter(inf => inf.adult === state.pnr.names[paxNum-1]);
      if(!infantNum || infantNum < 1 || infantNum > adultInfants.length){
        printErr(`INVALID INFANT NUMBER - PASSENGER ${paxNum} (${state.pnr.names[paxNum-1]}) HAS ${adultInfants.length} INFANT(S) ON FILE`); return;
      }
    }
    const dobMatch = dob.match(/^(\d{1,2})([A-Z]{3})(\d{2})$/);
    const dobDay = dobMatch ? parseInt(dobMatch[1],10) : 0;
    if(!dobMatch || MONTHS.indexOf(dobMatch[2]) < 0 || dobDay < 1 || dobDay > 31){
      printErr('FORMAT - INVALID DOB, USE DDMONYY e.g. 12JAN90'); return;
    }
    const expMatch = expiry.match(/^(\d{1,2})([A-Z]{3})(\d{2})$/);
    const expDay = expMatch ? parseInt(expMatch[1],10) : 0;
    if(!expMatch || MONTHS.indexOf(expMatch[2]) < 0 || expDay < 1 || expDay > 31){
      printErr('FORMAT - INVALID EXPIRY DATE, USE DDMONYY e.g. 25DEC30'); return;
    }
    const entry = { type, desc, country, number, nationality, dob, sex, expiry, pax: paxNum, infantNum };
    state.pnr.docs.push(entry);
    const t = resolveDocTraveler(paxNum, infantNum);
    const text = `${desc} ${country} ${number}  NATIONALITY ${nationality}  DOB ${dob}  ${sex}  EXP ${expiry}  PAX ${t.label} (${t.name})`;
    print(`DOCUMENT ADDED - ${text}`);
    logActivity(`DOCUMENT ADDED - ${text}`);
    refreshAndPrintPNR();
  }

  function handleGeneralRemark(u){
    const text = u.slice(1).trim();
    if(!text){ printErr('FORMAT - REMARK TEXT REQUIRED'); return; }
    state.pnr.remarks.push(text);
    print(`GENERAL REMARK ADDED - ${text}`);
    logActivity(`GENERAL REMARK ADDED - ${text}`);
    refreshAndPrintPNR();
  }

  function addOsi(airline, rawText){
    const text = rawText.trim();
    if(!text){ printErr('FORMAT - OSI REQUIRES FREE TEXT, e.g. 3OSIAA VIP PASSENGER'); return; }
    const entry = { airline, text: `${airline} ${text}` };
    state.pnr.osis.push(entry);
    print(`OSI ADDED - ${entry.text}`);
    logActivity(`OSI ADDED - ${entry.text}`);
    refreshAndPrintPNR();
  }

  function addSsr(code, paxStr, freeTextRaw){
    const desc = SSR_CODES[code];
    if(!desc){ printErr(`UNKNOWN SSR CODE ${code} - TYPE HELP FOR LIST`); return; }
    const paxNum = paxStr ? parseInt(paxStr,10) : null;
    if(paxStr && (paxNum < 1 || paxNum > state.pnr.names.length)){ printErr('INVALID PASSENGER NUMBER - CHECK NAME FIELD'); return; }
    const freeText = freeTextRaw ? freeTextRaw.trim() : '';
    let text = `${code} ${desc}`;
    if(paxNum) text += `  PAX ${paxNum} (${state.pnr.names[paxNum-1]})`;
    if(freeText) text += `  /${freeText}`;
    state.pnr.ssrs.push({ code, text });
    print(`SSR ADDED - ${text}`);
    logActivity(`SSR ADDED - ${text}`);
    refreshAndPrintPNR();
  }

  function decodeAirport(code){
    const a = typeof AIRPORTS !== 'undefined' ? AIRPORTS[code] : null;
    if(!a){ printErr(`UNABLE TO DECODE - ${code} NOT FOUND`); return; }
    print(`${code}  ${a[0].toUpperCase()}`, 'hd');
    print(`  ${a[1].toUpperCase()}, ${a[2].toUpperCase()}`, 'dim');
  }

  function searchAirports(rawTerm){
    const term = rawTerm.trim();
    if(term.length < 2){ printErr('FORMAT - ENTER AT LEAST 2 CHARACTERS TO SEARCH'); return; }
    const results = [];
    for(const code in AIRPORTS){
      const a = AIRPORTS[code];
      if(a[0].toUpperCase().includes(term) || a[1].toUpperCase().includes(term)){
        results.push({ code, name:a[0], city:a[1], country:a[2] });
        if(results.length >= 25) break;
      }
    }
    if(results.length === 0){ printErr(`NO MATCH FOUND FOR "${term}"`); return; }
    print(`CITY/AIRPORT NAME SEARCH - "${term}"  (${results.length}${results.length===25?'+':''} MATCH${results.length===1?'':'ES'})`, 'hd');
    printBlank();
    for(const r of results){
      print(` ${pad(r.code,4)} ${pad(r.name.toUpperCase(),34)} ${pad(r.city.toUpperCase(),20)} ${r.country.toUpperCase()}`);
    }
  }

  function handleCancel(rangeStr){
    const nums = [];
    let valid = true;
    for(const part of rangeStr.split(/[,/]/)){
      if(part.includes('-')){
        const bounds = part.split('-');
        const a = parseInt(bounds[0],10), b = parseInt(bounds[1],10);
        if(bounds.length !== 2 || !a || !b || a > b){ valid = false; break; }
        for(let i=a;i<=b;i++) nums.push(i);
      } else {
        const v = parseInt(part,10);
        if(!v){ valid = false; break; }
        nums.push(v);
      }
    }
    if(!valid || nums.length === 0){ printErr('INVALID ELEMENT RANGE - CHECK ENTRY AND REENTER'); return; }
    cancelElements(nums);
  }

  // IR: ignore the work-area edits and redisplay the PNR as last saved (a never-saved PNR has
  // no saved copy to go back to, so it is simply ignored like I).
  function ignoreAndRetrieve(){
    const loc = state.pnr.locator;
    if(loc && state.history[loc]){ retrieveByLocator(loc); print('CHANGES IGNORED - PNR REDISPLAYED AS LAST SAVED', 'dim'); }
    else ignorePnr();
  }

  function ignorePnr(){
    state.pnr = freshPNR();
    state.lastDisplay = [];
    renderPnrPanel();
    refreshSeatMapPanelIfOpen();
    print('IGNORED - PNR NOT SAVED');
  }

  // handler token (from COMMAND_GRAMMAR, shared with the CLI edition) -> local function.
  // Every handler is called as handler(rawMatchedString, ...captureGroups) so the dispatch
  // loop below stays fully generic - see spec/README.md.
  const HANDLERS = {
    SIGN_OUT: () => signOut(),
    HELP: () => showHelp(),
    AVAILABILITY: (raw, day, mon, orig, dest, timeNum, ampm, stops, airline) => genAvailability(day, mon, orig, dest, timeNum, ampm, stops, airline),
    AVAILABILITY_RETURN: (raw, day, mon, dayOnly, sign, delta, timeNum, ampm, stops, airline) => returnAvailability(day, mon, dayOnly, sign, delta, timeNum, ampm, stops, airline),
    AVAILABILITY_FLEXIBLE: (raw, day, mon, orig, dest) => genFlexibleAvailability(day, mon, orig, dest),
    SCHEDULE_DISPLAY: (raw, day, mon, orig, dest) => genSchedule(day, mon, orig, dest),
    SELL_FROM_AVAIL: (raw, line, cls, seats) => sellFromAvail(parseInt(line,10), cls, parseInt(seats,10)),
    SELL_CONNECTION: (raw, seats, cls1, line1, cls2, line2) => sellConnection(parseInt(seats,10), cls1, parseInt(line1,10), cls2, parseInt(line2,10)),
    LONG_SELL: (raw, al, flt, cls, day, mon, orig, dest, status, seats) => directSell(al, flt, cls, day, mon, orig, dest, status, parseInt(seats,10)),
    NAME_FIELD: (raw) => handleName(raw),
    EMAIL: (raw, addr) => handleEmail(addr),
    PHONE: (raw) => handlePhone(raw),
    RECEIVED_FROM: (raw) => handleReceivedFrom(raw),
    GENERAL_REMARK: (raw) => handleGeneralRemark(raw),
    PRICE_ITINERARY: (raw, suffix, corpCode) => priceItinerary(suffix === 'NC' || suffix === 'NCS' ? 'WPNCS' : 'WP', corpCode, suffix === 'RQ'),
    FARE_QUOTE_SHOP: (raw, orig, dest, date, cls) => fareQuoteShop(orig, dest, cls),
    TICKETING_AT_WILL: () => addTicketingAtWill(),
    TICKETING_AT_WILL_DATED: (raw, day, mon, time) => addTicketingAtWillDated(day, mon, time),
    TICKETING_TIME_LIMIT: (raw, day, mon, time) => addTicketingTimeLimit(day, mon, time),
    ISSUE_TICKETS: (raw, pq, fop, type, num, mm, yy) => issueTickets(pq, fop, type, num, mm, yy),
    VOID_TICKETS: (raw, n) => voidTickets(n),
    REFUND_TICKETS: (raw, n, ref) => refundTickets(n, !!ref),
    EXCHANGE_TICKET: (raw, ticketNum) => exchangeTicket(ticketNum.replace(/^(\d{3})-?(\d{10})$/, '$1-$2')),
    DOCS: (raw, type, country, number, nationality, dob, sex, expiry, surname, given, pax) => addDocs(type, country, number, nationality, dob, sex, expiry, surname, given, pax),
    SSR_FQTV: (raw, airline, num, partner, pax) => addFqtv(airline, num, pax, null, partner),
    OSI: (raw, airline, text) => addOsi(airline, text),
    SSR: (raw, code, freeText, pax) => addSsr(code, pax, freeText),
    SEAT_MAP: (raw, n) => showSeatMap(parseInt(n,10)),
    SEAT_ASSIGN: (raw, n, seat, pax) => assignSeat(parseInt(n,10), seat, pax),
    SEAT_ASSIGN_GENERIC: (raw, n, kind, pax) => assignGenericSeat(parseInt(n,10), kind, pax),
    SEAT_CANCEL: (raw, n, seat, pax) => cancelSeats(n, seat, pax),
    DECODE_AIRPORT: (raw, code) => decodeAirport(code),
    SEARCH_AIRPORTS: (raw, term) => searchAirports(term),
    PNR_REDISPLAY: () => refreshAndPrintPNR(),
    PNR_HISTORY: () => showHistory(),
    PNR_RETRIEVE: (raw, loc) => retrieveByLocator(loc),
    PNR_FILTER_ITINERARY: () => printItineraryOnly(),
    PNR_FILTER_NAMES: () => printNamesOnly(),
    PNR_FILTER_CONTACT: () => printContactOnly(),
    PNR_FILTER_TICKETING: () => printTicketingOnly(),
    PNR_FILTER_EMAIL: () => printEmailOnly(),
    PNR_FILTER_FQTV: () => printFqtvOnly(),
    PNR_FILTER_PRICE_QUOTE: () => printPriceQuoteOnly(),
    PNR_FILTER_SEATS: () => printSeatsOnly(),
    PNR_BAGGAGE_DISPLAY: () => showBaggageAllowance(),
    CHANGE_NAME: (raw, n, newText) => changeName(parseInt(n,10), newText),
    CHANGE_PHONE: (raw, n, newText) => changePhone(parseInt(n,10), newText),
    CHANGE_EMAIL: (raw, n, newText) => changeEmail(parseInt(n,10), newText),
    CHANGE_REMARK: (raw, n, newText) => changeRemark(parseInt(n,10), newText),
    CHANGE_RECEIVED_FROM: (raw, newText) => changeReceivedFrom(newText),
    DIVIDE_PNR: (raw, nums) => dividePnr(nums.replace(/\.\d+/g, '').replace(/\//g, ',')),
    QUEUE_ENQUEUE: (raw, n) => queueEnqueue(n),
    QUEUE_NEXT: (raw, n) => queueNext(n),
    QUEUE_COUNT: (raw, n) => queueCount(n),
    CANCEL_ITINERARY: () => cancelItinerary(),
    CANCEL_ELEMENTS: (raw, rangeStr) => handleCancel(rangeStr),
    IGNORE: () => ignorePnr(),
    IGNORE_RETRIEVE: () => ignoreAndRetrieve(),
    END_TRANSACT_ER: () => endTransaction('ER'),
    END_TRANSACT_ET: () => endTransaction('ET'),
    END_TRANSACT_EM: () => endTransaction('EM'),
    END_TRANSACT_EMI: () => endTransaction('EMI'),
    END_TRANSACT_EMT: () => endTransaction('EMT'),
  };

  // ---------- command dispatch ----------
  // The signed-in/signed-out gate is structural (different handling entirely, not a
  // repeating pattern) and stays hardcoded here. Everything after it is spec-driven from
  // COMMAND_GRAMMAR (spec/command-grammar.json) - one ordered list, first match wins.
  const COMPILED_GRAMMAR = COMMAND_GRAMMAR.map(entry => ({ ...entry, re: new RegExp(entry.pattern) }));
  // Entries flagged "qualifiers" in the grammar use the Cross of Lorraine key INSIDE one entry
  // (123DECTLVNYC‡LY). Anywhere else the same key chains separate entries (SI‡1...).
  const QUALIFIER_ENTRIES = COMPILED_GRAMMAR.filter(entry => entry.qualifiers);

  // The Cross of Lorraine key does two jobs in real Sabre, so one typed line is read in two
  // steps. If the whole line is a single entry that takes ‡ qualifiers (availability with an
  // airline filter, a ticketing entry, ...) it runs as that one entry. Otherwise the key
  // chains: each piece runs in order as if typed and entered on its own, re-checking the
  // signed-in gate (SI‡115AUGDFWORD). The key is ‡; ¥ is how some fonts and keyboards show
  // the same key, so both split and qualify alike. Splitting happens here, before any other
  // parsing, rather than in submitCommand(), so a chained line still echoes once.
  function processCommand(raw){
    const cmd = raw.trim();
    if(cmd.length === 0) return;
    if(/[‡¥]/.test(cmd) && !QUALIFIER_ENTRIES.some(entry => entry.re.test(cmd.toUpperCase()))){
      for(const part of cmd.split(/[‡¥]/)){
        const trimmed = part.trim();
        if(trimmed) processCommand(trimmed);
      }
      return;
    }
    const U = cmd.toUpperCase();

    if(!state.signedIn){
      if(/^SI/.test(U)){ signIn(U.slice(2)); return; }
      if(/^HELP/.test(U)){ showHelp(); return; }
      printErr('NOT SIGNED IN - ENTER: SI');
      return;
    }

    for(const entry of COMPILED_GRAMMAR){
      const m = U.match(entry.re);
      if(m){
        HANDLERS[entry.handler](U, ...m.slice(1));
        return;
      }
    }

    // Real Sabre has no "A" availability entry: availability starts with the digit 1.
    if(/^A\d/.test(U)){ printErr('¥ INVALID ACTION CODE ¥  (AVAILABILITY STARTS WITH 1, E.G. 115AUGDFWORD)'); return; }
    printErr('FORMAT - INVALID ENTRY, CHECK ENTRY AND REENTER (TYPE HELP)');
  }

  // ---------- input handling ----------
  // Shared by the Enter-key handler and any GUI affordance (e.g. clicking a seat
  // in the seat map panel) that wants to submit a command through the real
  // dispatcher, rather than mutating state directly - see notes/GUI Expansion
  // Scope-Out.md's guiding constraint.
  function submitCommand(raw){
    print('> ' + raw.toUpperCase(), 'echo');
    if(raw.trim().length){
      state.cmdHistory.push(raw);
      state.cmdHistoryIdx = state.cmdHistory.length;
    }
    inputEl.value = '';
    try{ processCommand(raw); } catch(err){ printErr('SYSTEM ERROR - ' + err.message); }
    screenEl.scrollTop = screenEl.scrollHeight;
  }

  // Inserts a character at the current cursor position (replacing any selection), the
  // same way a real keypress would, then leaves the cursor right after it - rather than
  // just appending to the end, which would fight anyone editing mid-line.
  function insertAtCursor(ch){
    const start = inputEl.selectionStart ?? inputEl.value.length;
    const end = inputEl.selectionEnd ?? inputEl.value.length;
    inputEl.value = inputEl.value.slice(0, start) + ch + inputEl.value.slice(end);
    const pos = start + ch.length;
    inputEl.setSelectionRange(pos, pos);
  }

  // Real GDS terminal emulators bind a key combo to insert each special character
  // directly, rather than requiring the OS's own Unicode input method (Alt-codes,
  // Character Viewer, etc. - those still work too, this is just a faster in-app path).
  // See SPECIAL-KEYS-GUIDE.md.
  const SPECIAL_KEY_SHORTCUTS = { '[': '¥', ']': '¤', '\\': '‡' };

  // Real GDS terminals are all-caps: uppercase as the user types, keeping the cursor put.
  inputEl.addEventListener('input', () => {
    const up = inputEl.value.toUpperCase();
    if(up !== inputEl.value){
      const s0 = inputEl.selectionStart, e0 = inputEl.selectionEnd;
      inputEl.value = up;
      inputEl.setSelectionRange(s0, e0);
    }
  });

  inputEl.addEventListener('keydown', (e) => {
    if(e.ctrlKey && !e.altKey && !e.metaKey && SPECIAL_KEY_SHORTCUTS[e.key]){
      insertAtCursor(SPECIAL_KEY_SHORTCUTS[e.key]);
      e.preventDefault();
      return;
    }
    if(e.key === 'Enter'){
      submitCommand(inputEl.value);
    } else if(e.key === 'ArrowUp'){
      if(state.cmdHistoryIdx > 0){
        state.cmdHistoryIdx--;
        inputEl.value = state.cmdHistory[state.cmdHistoryIdx] || '';
        setTimeout(()=>inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length));
      }
      e.preventDefault();
    } else if(e.key === 'ArrowDown'){
      if(state.cmdHistoryIdx < state.cmdHistory.length - 1){
        state.cmdHistoryIdx++;
        inputEl.value = state.cmdHistory[state.cmdHistoryIdx] || '';
      } else {
        state.cmdHistoryIdx = state.cmdHistory.length;
        inputEl.value = '';
      }
      e.preventDefault();
    } else if(e.key === 'Escape' || (e.key === 'Backspace' && e.ctrlKey)){
      inputEl.value = '';
      e.preventDefault();
    }
  });

  // ---------- toolbar ----------
  document.getElementById('btnClear').addEventListener('click', () => { outputEl.innerHTML = ''; });
  document.getElementById('btnReset').addEventListener('click', () => {
    outputEl.innerHTML = '';
    state.signedIn = false; state.sine = null; state.pcc = null;
    state.lastAvail = null; state.pnr = freshPNR(); state.lastDisplay = [];
    state.history = {}; state.queues = {}; state.cmdHistory = []; state.cmdHistoryIdx = -1;
    boot();
    inputEl.focus();
  });

  // ---------- settings panel ----------
  const shellEl = document.getElementById('shell');
  const settingsPanel = document.getElementById('settingsPanel');
  const dockToggleTab = document.getElementById('dockToggleTab');
  const SETTINGS_KEY = 'gdsTrainerSettings';
  const DEFAULT_SETTINGS = { theme:'green', fontSize:'md', dockVisible:true, mode:'dark', fkeysVisible:false, dockWidth:340, railWidth:172 };

  // The drag ranges wireResizer() enforces - a saved width outside them can only be
  // corrupt (e.g. 0, measured off a display:none panel by an earlier build's drag-while-
  // hidden bug), and would reopen the dock at an unusable size, so it's reset on load.
  const PANEL_WIDTH_RANGE = { dockWidth:[240, 640], railWidth:[120, 280] };
  function loadSettings(){
    let loaded = Object.assign({}, DEFAULT_SETTINGS);
    try{
      const raw = localStorage.getItem(SETTINGS_KEY);
      if(raw) loaded = Object.assign(loaded, JSON.parse(raw));
    }catch(e){}
    for(const [key, [lo, hi]] of Object.entries(PANEL_WIDTH_RANGE)){
      if(!(loaded[key] >= lo && loaded[key] <= hi)) loaded[key] = DEFAULT_SETTINGS[key];
    }
    return loaded;
  }
  function saveSettings(){
    try{ localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); }catch(e){}
  }

  const settings = loadSettings();

  function applySettings(){
    shellEl.dataset.theme = settings.theme;
    shellEl.dataset.fontsize = settings.fontSize;
    shellEl.dataset.mode = settings.mode;
    shellEl.classList.toggle('dock-hidden', !settings.dockVisible);
    dockToggleTab.innerHTML = settings.dockVisible ? '&#8250;' : '&#8249;';
    dockToggleTab.title = settings.dockVisible ? 'Hide panel' : 'Show panel';
    dockToggleTab.setAttribute('aria-label', dockToggleTab.title);
    fkeysEl.classList.toggle('hidden', !settings.fkeysVisible);
    btnFkeysToggle.classList.toggle('active', settings.fkeysVisible);
    document.getElementById('dock').style.flexBasis = settings.dockWidth + 'px';
    document.getElementById('helperRail').style.flexBasis = settings.railWidth + 'px';
    syncPanelUI();
    syncMenuChecks();
    updateResponsiveLayout();
  }

  // Show/Hide-style menu items (checkmarked, reflecting a boolean setting -
  // e.g. data-toggle="dockVisible") rather than a duplicate control for
  // something the settings panel or a toolbar button already owns.
  function syncMenuChecks(){
    document.querySelectorAll('[data-toggle]').forEach(el => {
      el.classList.toggle('checked', !!settings[el.dataset.toggle]);
    });
  }

  function syncPanelUI(){
    settingsPanel.querySelectorAll('.swatch').forEach(b => {
      b.classList.toggle('active', b.dataset.theme === settings.theme);
    });
    settingsPanel.querySelectorAll('.segmented').forEach(seg => {
      const key = seg.dataset.setting;
      seg.querySelectorAll('button').forEach(b => {
        b.classList.toggle('active', settings[key] === b.dataset.value);
      });
    });
  }

  settingsPanel.querySelectorAll('.swatch').forEach(b => {
    b.addEventListener('click', () => {
      settings.theme = b.dataset.theme;
      applySettings(); saveSettings();
    });
  });
  settingsPanel.querySelectorAll('.segmented').forEach(seg => {
    const key = seg.dataset.setting;
    seg.querySelectorAll('button').forEach(b => {
      b.addEventListener('click', () => {
        settings[key] = b.dataset.value;
        applySettings(); saveSettings();
      });
    });
  });

  // Anchored under the View menu trigger - the sole entry point to this
  // panel now (View > Display Settings...); there's no dedicated settings
  // button anymore to anchor to instead.
  function positionPanel(){
    const trigger = document.querySelector('[data-menu="view"] .menu-trigger');
    const r = trigger.getBoundingClientRect();
    const panelW = settingsPanel.offsetWidth || 280;
    let left = Math.max(12, Math.min(r.left, window.innerWidth - panelW - 12));
    settingsPanel.style.left = left + 'px';
    settingsPanel.style.top = (r.bottom + 8) + 'px';
  }

  function toggleSettingsPanel(){
    const isHidden = settingsPanel.classList.contains('hidden');
    if(isHidden){
      settingsPanel.classList.remove('hidden');
      positionPanel();
    } else {
      settingsPanel.classList.add('hidden');
    }
  }
  document.getElementById('btnCloseSettings').addEventListener('click', () => {
    settingsPanel.classList.add('hidden');
  });
  dockToggleTab.addEventListener('click', () => {
    settings.dockVisible = !settings.dockVisible;
    applySettings(); saveSettings();
  });
  document.addEventListener('click', (e) => {
    if(!settingsPanel.classList.contains('hidden') && !settingsPanel.contains(e.target)){
      settingsPanel.classList.add('hidden');
    }
  });
  document.addEventListener('keydown', (e) => {
    if(e.key === 'Escape') settingsPanel.classList.add('hidden');
  });
  window.addEventListener('resize', () => {
    if(!settingsPanel.classList.contains('hidden')) positionPanel();
  });

  // ---------- dock wiring (PNR / seat map / lookup / format finder tabs) ----------
  const dockPnrTab = document.getElementById('dockPnrTab');
  const dockStatus = document.getElementById('dockStatus');
  const dockRloc = document.getElementById('dockRloc');
  const btnCopyRloc = document.getElementById('btnCopyRloc');
  const btnDownloadPnr = document.getElementById('btnDownloadPnr');
  btnCopyRloc.addEventListener('click', () => {
    if(!state.pnr.locator) return;
    copyToClipboard(state.pnr.locator, () => {
      const original = btnCopyRloc.innerHTML;
      btnCopyRloc.textContent = 'COPIED';
      btnCopyRloc.classList.add('copied');
      setTimeout(() => {
        btnCopyRloc.innerHTML = original;
        btnCopyRloc.classList.remove('copied');
      }, 1200);
    });
  });
  btnDownloadPnr.addEventListener('click', downloadPnrTxt);
  const dockPnrBody = document.getElementById('dockPnrBody');
  const seatMapPanel = document.getElementById('seatMapPanel');
  if(typeof ResizeObserver !== 'undefined') new ResizeObserver(fitSeatMapGrid).observe(seatMapPanel);
  const seatMapTitle = document.getElementById('seatMapTitle');
  const seatMapGrid = document.getElementById('seatMapGrid');
  const seatMapLegend = document.getElementById('seatMapLegend');
  const seatMapSegSwitcher = document.getElementById('seatMapSegSwitcher');
  const lookupPanel = document.getElementById('lookupPanel');
  const lookupInput = document.getElementById('lookupInput');
  const lookupResults = document.getElementById('lookupResults');
  const formatsPanel = document.getElementById('formatsPanel');
  const formatsInput = document.getElementById('formatsInput');
  const formatsResults = document.getElementById('formatsResults');

  // Data-driven so adding another dock panel is a one-line addition here
  // rather than another parallel if/else + classList.toggle pair. Which
  // panel is showing is chosen entirely from #helperRail's buttons now (see
  // below) - #dockHeader just labels whichever one is currently visible.
  const dockHeader = document.getElementById('dockHeader');
  const DOCK_TABS = {
    pnr:     { panel: dockPnrTab,   label: 'PNR' },
    seat:    { panel: seatMapPanel, label: 'SEAT MAP' },
    lookup:  { panel: lookupPanel,  label: 'ENCODE / DECODE' },
    formats: { panel: formatsPanel, label: 'FORMAT FINDER' },
  };

  // Guards the 'seat' tab against showing stale content - switching to it
  // (unlike showSeatMap/refreshSeatMapPanelIfOpen) never re-checks whether a
  // PNR/segment is actually behind whatever was last rendered there, so
  // without this a signed-out or freshly-cleared session could still flip
  // the panel back open showing a previous PNR's seat map.
  let currentDockTab = 'pnr';
  function switchDockTab(tab){
    if(tab === 'seat'){
      const segIdx = parseInt(seatMapPanel.dataset.segIdx, 10);
      if(!state.signedIn || !state.pnr.segments[segIdx]) tab = 'pnr';
    }
    for(const key in DOCK_TABS){
      DOCK_TABS[key].panel.classList.toggle('hidden', key !== tab);
    }
    dockHeader.textContent = DOCK_TABS[tab].label;
    currentDockTab = tab;
    syncHelperRail();
  }
  switchDockTab('pnr');

  function dockSectionHead(text){
    const h = document.createElement('div');
    h.className = 'dock-section-head';
    h.textContent = text;
    return h;
  }

  // ---------- encode/decode lookup panel (GUI, browser-only) ----------
  // Live search over the same AIRPORTS/AIRLINES data W/* and W/-CC already use -
  // mirrors real Sabre's "Encode/Decode" sidebar tool. Airport rows run the
  // real DC{code} command via submitCommand() when clicked - safe to do
  // without violating the "GUI must not offer a point-and-click alternative
  // to typing the entry" rule in notes/GUI Expansion Scope-Out.md, since DC
  // is read-only and mutates no state, unlike PNR-building commands. Airline
  // rows have no backing decode command, so they're display-only.
  // Ranks a code/name/city match so an exact or prefix code match (what
  // someone decoding a known 3-letter code is almost always after) always
  // surfaces above an incidental substring hit elsewhere - e.g. searching
  // "ORD" should rank Chicago O'Hare first, not bury it past the result cap
  // behind unrelated cities that merely contain "ord" (Alamogordo, Oxford...).
  function lookupMatchRank(code, term, ...names){
    if(code === term) return 0;
    if(code.startsWith(term)) return 1;
    if(names.some(n => n.startsWith(term))) return 2;
    if(code.includes(term)) return 3;
    if(names.some(n => n.includes(term))) return 4;
    return null;
  }

  function renderLookupResults(rawTerm){
    const term = rawTerm.trim().toUpperCase();
    lookupResults.innerHTML = '';
    if(term.length < 2){
      lookupResults.innerHTML = '<div class="dim lookup-hint">TYPE AT LEAST 2 CHARACTERS - A 3-LETTER CODE OR A CITY/AIRPORT/AIRLINE NAME</div>';
      return;
    }
    let airportMatches = [];
    if(typeof AIRPORTS !== 'undefined'){
      for(const code in AIRPORTS){
        const a = AIRPORTS[code];
        const rank = lookupMatchRank(code, term, a[0].toUpperCase(), a[1].toUpperCase());
        if(rank !== null) airportMatches.push({ code, name:a[0], city:a[1], country:a[2], rank });
      }
      airportMatches.sort((x,y) => x.rank - y.rank);
      airportMatches = airportMatches.slice(0, 20);
    }
    let airlineMatches = [];
    if(typeof AIRLINES !== 'undefined'){
      for(const code of AIRLINES){
        const name = AIRLINE_NAMES[code] || '';
        const rank = lookupMatchRank(code, term, name.toUpperCase());
        if(rank !== null) airlineMatches.push({ code, name, numeric: AIRLINE_NUMERIC_CODES[code], rank });
      }
      airlineMatches.sort((x,y) => x.rank - y.rank);
      airlineMatches = airlineMatches.slice(0, 20);
    }
    if(airportMatches.length === 0 && airlineMatches.length === 0){
      lookupResults.innerHTML = `<div class="dim lookup-hint">NO MATCH FOUND FOR "${escapeHtml(term)}"</div>`;
      return;
    }
    if(airportMatches.length){
      lookupResults.appendChild(dockSectionHead(`AIRPORTS/CITIES (${airportMatches.length}${airportMatches.length===20?'+':''})`));
      for(const r of airportMatches){
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'lookup-row';
        row.title = `Run W/*${r.code}`;
        row.innerHTML = `<span class="lookup-code">${escapeHtml(r.code)}</span><span class="lookup-main"><span class="lookup-name">${escapeHtml(r.name.toUpperCase())}</span><span class="lookup-sub">${escapeHtml(r.city.toUpperCase())}, ${escapeHtml(r.country.toUpperCase())}</span></span>`;
        row.addEventListener('click', () => submitCommand(`W/*${r.code}`));
        lookupResults.appendChild(row);
      }
    }
    if(airlineMatches.length){
      lookupResults.appendChild(dockSectionHead(`AIRLINES (${airlineMatches.length}${airlineMatches.length===20?'+':''})`));
      for(const r of airlineMatches){
        const row = document.createElement('div');
        row.className = 'lookup-row lookup-row-static';
        row.innerHTML = `<span class="lookup-code">${escapeHtml(r.code)}</span><span class="lookup-main"><span class="lookup-name">${escapeHtml(r.name.toUpperCase())}</span><span class="lookup-sub">NUMERIC CODE ${escapeHtml(r.numeric)}</span></span>`;
        lookupResults.appendChild(row);
      }
    }
  }
  lookupInput.addEventListener('input', () => renderLookupResults(lookupInput.value));
  renderLookupResults('');

  // ---------- format finder panel (GUI, browser-only) ----------
  // Filterable reference over COMMAND_GRAMMAR (spec/command-grammar.json),
  // mirroring real Sabre's "Format Finder" tool. Clicking an entry only
  // inserts its example into #cmdline and focuses it - it never submits.
  // Per notes/GUI Expansion Scope-Out.md, GUI affordances must not become a
  // point-and-click alternative to typing the entry (most of these mutate
  // PNR state); this only saves the trip to HELP - the user still reviews
  // and presses Enter themselves, same as real Sabre's Format Finder dropping
  // the format into the entry line for the agent to fill in blanks.
  function renderFormatsResults(rawTerm){
    const term = rawTerm.trim().toUpperCase();
    formatsResults.innerHTML = '';
    const matches = COMMAND_GRAMMAR.filter(entry => {
      if(!term) return true;
      return (entry.category||'').toUpperCase().includes(term)
        || (entry.desc||'').toUpperCase().includes(term)
        || (entry.example||'').toUpperCase().includes(term)
        || entry.name.toUpperCase().includes(term);
    });
    if(matches.length === 0){
      formatsResults.innerHTML = `<div class="dim lookup-hint">NO COMMANDS MATCH "${escapeHtml(term)}"</div>`;
      return;
    }
    const byCategory = new Map();
    for(const entry of matches){
      const cat = entry.category || 'OTHER';
      if(!byCategory.has(cat)) byCategory.set(cat, []);
      byCategory.get(cat).push(entry);
    }
    for(const [cat, entries] of byCategory){
      formatsResults.appendChild(dockSectionHead(cat));
      for(const entry of entries){
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'format-row';
        row.title = `Insert "${entry.example||''}" into the command line`;
        row.innerHTML = `<span class="format-example">${escapeHtml(entry.example||'')}</span><span class="format-desc">${escapeHtml(entry.desc||'')}</span>`;
        row.addEventListener('click', () => {
          inputEl.value = entry.example || '';
          inputEl.focus();
          inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length);
        });
        formatsResults.appendChild(row);
      }
    }
  }
  formatsInput.addEventListener('input', () => renderFormatsResults(formatsInput.value));
  renderFormatsResults('');

  // ---------- top bar (brand/menu row + work-area tab strip) ----------
  // Only work area "A" is real - this trainer models a single session, not
  // Sabre's multi-work-area sign-in - so B-F are rendered as disabled tabs
  // (see index.html) rather than faked as clickable. This function is called
  // from renderPnrPanel(), so it stays in sync with sign-in/out and PNR resets
  // for free, the same way the dock already does.
  const topbarLed = document.getElementById('topbarLed');
  const topbarStatusText = document.getElementById('topbarStatusText');
  const tabAStatus = document.getElementById('tabAStatus');
  function updateTopbarStatus(){
    topbarLed.classList.toggle('on', state.signedIn);
    topbarStatusText.textContent = state.signedIn
      ? `SIGNED IN - ${state.sine}`
      : 'NOT SIGNED IN';
    tabAStatus.textContent = state.signedIn ? state.pcc : '—';
  }

  // ---------- command bar: Send button ----------
  // Enter already submits (see the #cmdline keydown listener above) - this
  // just gives the visible SEND button the same behavior.
  document.getElementById('btnSend').addEventListener('click', () => submitCommand(inputEl.value));

  // ---------- programmable function keys (PF keys) ----------
  // Modeled on real Sabre's PF keys ("used to program and store formats that
  // are used repeatedly"), but per notes/GUI Expansion Scope-Out.md a click
  // here only inserts the command and focuses the input - same as the Format
  // Finder above - it never submits on the agent's behalf.
  const FKEYS = [
    { num:'F1',  label:'HELP',        cmd:'HELP' },
    { num:'F2',  label:'SIGN IN',     cmd:'SI' },
    { num:'F3',  label:'SIGN OUT',    cmd:'SO' },
    { num:'F4',  label:'DISPLAY PNR', cmd:'*R' },
    { num:'F5',  label:'PNR HISTORY', cmd:'*H' },
    { num:'F6',  label:'PRICE',       cmd:'WP' },
    { num:'F7',  label:'TICKET',      cmd:'W‡PQ1‡FCASH' },
    { num:'F8',  label:'END + REDISPLAY', cmd:'ER' },
    { num:'F9',  label:'END TRANSACT', cmd:'ET' },
    { num:'F10', label:'IGNORE',      cmd:'I' },
  ];
  const fkeysEl = document.getElementById('fkeys');
  for(const fk of FKEYS){
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'fkey';
    btn.title = `Insert "${fk.cmd}" into the command line`;
    btn.innerHTML = `<span class="fkey-num">${fk.num}</span><span>${escapeHtml(fk.label)}</span>`;
    btn.addEventListener('click', () => {
      inputEl.value = fk.cmd;
      inputEl.focus();
      inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length);
    });
    fkeysEl.appendChild(btn);
  }
  const btnFkeysToggle = document.getElementById('btnFkeysToggle');
  btnFkeysToggle.addEventListener('click', () => {
    settings.fkeysVisible = !settings.fkeysVisible;
    applySettings(); saveSettings();
  });
  document.getElementById('btnCommandHelper').addEventListener('click', () => {
    if(!settings.dockVisible){ settings.dockVisible = true; applySettings(); saveSettings(); }
    switchDockTab('formats');
    formatsInput.focus();
  });

  // ---------- helper-apps rail ----------
  // A second, separate side panel from the dock (mirroring real Sabre Red's
  // "Helper Apps" rail) whose buttons only ever open/focus the existing dock
  // tabs or trigger the existing copy/download buttons - no new functionality,
  // just another way to reach it. runDockTarget/runDockAction are shared with
  // the File/Tools menu items below, which offer the same shortcuts.
  function runDockTarget(target){
    if(!settings.dockVisible){ settings.dockVisible = true; applySettings(); saveSettings(); }
    // Seat Map is only ever reachable here once a segment exists (the
    // button/menu item hides otherwise - see syncSeatMapAvailability()), but
    // no segment may have been explicitly viewed via 4G{N}* yet. Rather than
    // switchDockTab('seat') bouncing to the PNR tab in that case (its guard
    // against showing a stale/nonexistent segment), default to the first
    // segment through the real command - the same "run the real read-only
    // command" pattern the segment switcher and Encode/Decode's DC clicks
    // already use, so the terminal's own output and the panel never diverge.
    if(target === 'seat'){
      const segIdx = parseInt(seatMapPanel.dataset.segIdx, 10);
      if(!state.pnr.segments[segIdx]){
        if(state.pnr.segments.length) submitCommand('41');
        return;
      }
    }
    switchDockTab(target);
  }
  function runDockAction(action){
    if(action === 'copy') btnCopyRloc.click();
    else if(action === 'download') btnDownloadPnr.click();
  }
  document.querySelectorAll('#helperRail .helper-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if(btn.dataset.target) runDockTarget(btn.dataset.target);
      else if(btn.dataset.action) runDockAction(btn.dataset.action);
    });
  });
  function syncHelperRail(){
    document.querySelectorAll('#helperRail .helper-btn[data-target]').forEach(btn => {
      btn.classList.toggle('active', settings.dockVisible && btn.dataset.target === currentDockTab);
    });
  }
  syncHelperRail();

  // ---------- menu bar (File/Edit/View/Tools/Window/Help) ----------
  // A real native-app-style menu bar: each top-level item opens a dropdown
  // of items that either (a) run an existing UI action - same handlers as
  // the toolbar/helper-rail buttons they duplicate, (b) insert a command and
  // focus #cmdline without submitting it (data-insert, same convention as
  // the PF keys / Format Finder above, for anything that mutates the PNR),
  // (c) run a read-only display command immediately (data-run - safe
  // because HELP/*R/*H mutate nothing, same reasoning as the Encode/Decode
  // panel's DC{code} clicks), or (d) flip a boolean display setting
  // (data-toggle, checkmarked by syncMenuChecks()). Deliberately no
  // dark/light/text-size items here - those already live in the settings
  // panel (View > Display Settings...), and repeating the exact same
  // controls in a second place is exactly the kind of duplicated-settings
  // clutter a real app's menu bar doesn't have.
  const menus = document.querySelectorAll('#menubar .menu');
  function closeAllMenus(except){
    menus.forEach(m => { if(m !== except) m.classList.remove('open'); });
  }
  menus.forEach(menu => {
    const trigger = menu.querySelector('.menu-trigger');
    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      const wasOpen = menu.classList.contains('open');
      closeAllMenus();
      menu.classList.toggle('open', !wasOpen);
    });
    // Once one top-level menu is open, hovering a sibling switches straight
    // to it too (matching real menu-bar behavior), instead of requiring a
    // second click to close the first one first.
    trigger.addEventListener('mouseenter', () => {
      if(document.querySelector('#menubar .menu.open') && !menu.classList.contains('open')){
        closeAllMenus();
        menu.classList.add('open');
      }
    });
    menu.querySelectorAll('.menu-item').forEach(item => {
      item.addEventListener('click', (e) => {
        // Without this, the click bubbles past this handler to document's
        // "close the settings panel on an outside click" listener - which
        // then immediately re-hides the panel this same click just opened,
        // since e.target there is this menu item, not the panel or a button
        // exempted from that check. Same reasoning as the trigger's own
        // stopPropagation above.
        e.stopPropagation();
        if(item.dataset.insert !== undefined){
          inputEl.value = item.dataset.insert;
          inputEl.focus();
          inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length);
        } else if(item.dataset.run !== undefined){
          submitCommand(item.dataset.run);
        } else if(item.dataset.target !== undefined){
          runDockTarget(item.dataset.target);
        } else if(item.dataset.toggle !== undefined){
          const key = item.dataset.toggle;
          settings[key] = !settings[key];
          applySettings(); saveSettings();
        } else {
          const action = item.dataset.action;
          if(action === 'reset') document.getElementById('btnReset').click();
          else if(action === 'download') runDockAction('download');
          else if(action === 'copy') runDockAction('copy');
          else if(action === 'clear') document.getElementById('btnClear').click();
          else if(action === 'settings') toggleSettingsPanel();
          else if(action === 'command-helper') document.getElementById('btnCommandHelper').click();
          else if(action === 'reset-layout'){
            settings.dockWidth = DEFAULT_SETTINGS.dockWidth;
            settings.railWidth = DEFAULT_SETTINGS.railWidth;
            applySettings(); saveSettings();
          }
        }
        closeAllMenus();
      });
    });
  });
  document.addEventListener('click', () => closeAllMenus());
  document.addEventListener('keydown', (e) => { if(e.key === 'Escape') closeAllMenus(); });

  // ---------- resizable panels ----------
  // Drags the flex-basis of the panel just to the right of each handle -
  // the terminal (#crt, flex:1 with no fixed basis) simply absorbs whatever
  // width #dock/#helperRail give up, so there's nothing to set on it
  // directly. Widths persist the same way every other display setting does.
  // See the big comment above #shell.stacked in web/style.css - whether the
  // terminal/dock/helper-rail stack vertically depends on #dock/#helperRail's
  // *current* widths (user-resizable), not just the viewport, so this has to
  // be computed in JS rather than left to a fixed-breakpoint media query.
  const mainrowEl = document.getElementById('mainrow');
  const crtEl = document.getElementById('crt');
  function updateResponsiveLayout(){
    const dockW = settings.dockVisible ? settings.dockWidth : 0;
    const chrome = dockW + settings.railWidth + 14; // both .resizer handles
    shellEl.classList.toggle('stacked', (mainrowEl.clientWidth - chrome) < 420);
    shellEl.classList.toggle('crt-narrow', crtEl.clientWidth < 620);
  }
  window.addEventListener('resize', updateResponsiveLayout);

  // The ceiling a resize drag is allowed to reach *right now* without being
  // the thing that flips #shell into .stacked mid-drag - mirrors
  // updateResponsiveLayout()'s own "mainrow width minus both panels minus
  // both handles must leave the terminal >= 420px" check, computed against
  // whichever panel *isn't* the one being dragged. Dragging a panel wider is
  // a live, continuous action; letting it cross that threshold means the
  // layout can suddenly snap to a full-width, vertically-stacked #dock mid-
  // drag - and since .stacked forces #dock's width via `!important` (see
  // style.css), the drag's own flexBasis write stops having any visible
  // effect (looks like the drag "stopped working, only moved a tiny bit"),
  // while its mouseup handler below would otherwise still read back and
  // persist #dock's now-unrelated *stacked* width (the full mainrow width,
  // nowhere near the intended 240-640 range) as the saved dockWidth/
  // railWidth - corrupting the setting so the broken, stuck-stacked layout
  // survives a reload or a dock show/hide toggle. Clamping the drag's own
  // ceiling below that line means a resize simply runs out of room a few
  // pixels early instead of ever triggering the flip; a *genuinely* narrow
  // window (where even the minimum panel width can't avoid it) still stacks
  // normally, exactly as updateResponsiveLayout() already handles elsewhere.
  function stackAvoidingMax(settingKey, min){
    const otherWidth = settingKey === 'dockWidth'
      ? settings.railWidth
      : (settings.dockVisible ? settings.dockWidth : 0);
    return Math.max(min, mainrowEl.clientWidth - otherWidth - 14 - 420);
  }

  function wireResizer(handle, panel, settingKey, min, max){
    let dragging = false, startX = 0, startWidth = 0;
    handle.addEventListener('mousedown', (e) => {
      // Defensive: only start a drag when the handle itself is the actual
      // event target, not some descendant (the handle has no interactive
      // children today, but this stays cheap insurance against ever adding
      // one back - see the comment above #dockToggleTab in style.css for
      // why that button in particular deliberately lives outside the
      // resizer, not inside it).
      if(e.target !== handle) return;
      // A hidden dock's handle is inert: there's no panel to resize, and measuring the
      // display:none panel reads a width of 0 (which an earlier build persisted as
      // dockWidth, so the chevron then reopened the dock at 0px). Only the chevron
      // (#dockToggleTab) opens a hidden dock - never a drag.
      if(settingKey === 'dockWidth' && !settings.dockVisible) return;
      dragging = true;
      startX = e.clientX;
      startWidth = panel.getBoundingClientRect().width;
      handle.classList.add('dragging');
      document.body.classList.add('resizing-x');
      e.preventDefault();
    });
    window.addEventListener('mousemove', (e) => {
      if(!dragging) return;
      // Bail out if something else (an actual window/OS resize firing mid-
      // drag, not the drag itself) already put #shell into .stacked - the
      // handle is display:none there, so there's nothing left to drag, and
      // panel.getBoundingClientRect().width would only return the CSS-
      // forced stacked width, not a real flex-basis to persist.
      if(shellEl.classList.contains('stacked')) return;
      const effectiveMax = Math.min(max, stackAvoidingMax(settingKey, min));
      const next = Math.max(min, Math.min(effectiveMax, startWidth - (e.clientX - startX)));
      panel.style.flexBasis = next + 'px';
      settings[settingKey] = Math.round(next);
      updateResponsiveLayout();
    });
    window.addEventListener('mouseup', () => {
      if(!dragging) return;
      dragging = false;
      handle.classList.remove('dragging');
      document.body.classList.remove('resizing-x');
      if(!shellEl.classList.contains('stacked')){
        const w = Math.round(panel.getBoundingClientRect().width);
        // Never persist a width outside the drag's own range (see loadSettings()).
        if(w >= min && w <= max) settings[settingKey] = w;
        saveSettings();
      }
    });
    // Keyboard resize (left/right arrows) for anyone tabbing to the handle
    // rather than dragging with a mouse.
    handle.addEventListener('keydown', (e) => {
      if(e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if(settingKey === 'dockWidth' && !settings.dockVisible) return;
      const delta = (e.key === 'ArrowLeft' ? 1 : -1) * 20;
      const effectiveMax = Math.min(max, stackAvoidingMax(settingKey, min));
      const current = panel.getBoundingClientRect().width;
      const next = Math.max(min, Math.min(effectiveMax, current + delta));
      panel.style.flexBasis = next + 'px';
      updateResponsiveLayout();
      settings[settingKey] = Math.round(next);
      saveSettings();
      e.preventDefault();
    });
  }
  wireResizer(document.getElementById('resizerDock'), document.getElementById('dock'), 'dockWidth', 240, 640);
  wireResizer(document.getElementById('resizerRail'), document.getElementById('helperRail'), 'railWidth', 120, 280);

  applySettings();
  boot();

})();
