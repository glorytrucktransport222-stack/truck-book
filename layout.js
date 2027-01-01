/* One layout for the Google Sheet and for Excel, so both always look the same. */
function truckBook(D, only) {
  const C = { dark: '#1d2b0a', lime: '#9fe51c', pale: '#effad6', plate: '#f7dd22', white: '#ffffff', trip: '#f1fadf', fuel: '#ffebd6', fuel2: '#ffb36b', cost: '#ffe1e4', pay: '#cfe8ff', green: '#5fa300', orange: '#e8730c', red: '#c9283e' };
  const M = '"GH₵"#,##0.00;-"GH₵"#,##0.00', KG = '#,##0', T2 = '#,##0.00', DAY = 'dd mmm yyyy', HM = 'hh:mm';
  const NEEDF = 'Needs fuel price', NEEDR = 'Needs pay per ton', NEEDD = 'Needs driver price';
  const NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const mName = ym => NAMES[+ym.slice(5, 7) - 1] + ' ' + ym.slice(0, 4);
  const sum = (a, f) => a.reduce((t, x) => t + f(x), 0), key = n => String(n || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const by = (a, f) => a.slice().sort((x, y) => { const p = f(x), q = f(y); return p < q ? -1 : p > q ? 1 : 0; });
  const co = f => f.by !== 'brother', paidBy = f => co(f) ? 0 : f.amount || 0; // co: fuel the company supplied; the rest are top-ups the brother paid for
  const net = t => t.gross - t.tare - (t.deduct || 0);
  const printed = t => { const m = /(20\d\d)(0[1-9]|1[0-2])([0-3]\d)\d{5}$/.exec(t.ticket || ''); return m ? m[1] + '-' + m[2] + '-' + m[3] : t.date; };
  const serial = d => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5 + 25569;
  const clock = t => t ? (+t.slice(0, 2) * 60 + +t.slice(3, 5)) / 1440 : null;
  const txt = v => { v = v == null ? '' : String(v); return /^[=+\-@]/.test(v) ? ' ' + v : v; };
  const price = (ym, k) => { const m = by(D.months.filter(m => m.id <= ym && typeof m[k] === 'number'), m => m.id).pop(); return m ? m[k] : null; };
  const n2 = v => (Math.round(v * 100) / 100).toLocaleString('en-GB', { maximumFractionDigits: 2 });
  const phone = t => /^\d{10}$/.test(t || '') ? t.slice(0, 3) + ' ' + t.slice(3, 6) + ' ' + t.slice(6) : t || '';
  const col = i => String.fromCharCode(64 + i);
  const months = Array.from(new Set([].concat(D.trips, D.fuel, D.costs).map(x => x.ym))).filter(m => m && (!only || only.indexOf(m) >= 0)).sort();
  const trucks = by(D.trucks, t => t.at || 0);

  function monthOf(ym) {
    const inM = x => x.ym === ym, T = by(D.trips.filter(inM), t => printed(t) + (t.time || '') + t.ticket), F = by(D.fuel.filter(inM), f => f.date + (f.at || 0)), K = by(D.costs.filter(inM), c => c.date + (c.at || 0));
    const rate = price(ym, 'rate'), lit = price(ym, 'price'), dpay = price(ym, 'dpay'), off = price(ym, 'dchop') === 1;
    const fuelOf = (f0, t) => { const f = f0.filter(co); return f.some(x => x.price == null && lit == null) || (lit == null && t.length && !f.length) ? null : sum(f, x => (x.price != null ? x.price : lit) * x.litres); };
    const people = new Map(), get = n => { const k = key(n); if (!people.has(k)) { const d = D.drivers.filter(d => key(d.name) === k)[0]; people.set(k, { name: d ? d.name : String(n || '').trim() || 'No driver name', phone: d ? d.phone : '', trips: [], chops: [] }); } return people.get(k); };
    trucks.forEach(t => [t.dayDriver, t.nightDriver].forEach(n => { if (n) get(n); }));
    T.forEach(t => get(t.driver).trips.push(t)); K.forEach(c => { if (c.chop) get(c.driver).chops.push(c); });
    const P = Array.from(people.values()).filter(p => p.trips.length || p.chops.length).map(p => {
      const kg = sum(p.trips, net), chop = sum(p.chops, c => c.amount), full = dpay == null ? null : kg / 1000 * dpay;
      return Object.assign(p, { kg: kg, chop: chop, earned: rate == null ? null : kg / 1000 * rate, full: full, pay: full == null ? null : off ? Math.max(0, full - chop) : full });
    });
    const kg = sum(T, net), chop = sum(P, p => p.chop), other = sum(K.filter(c => !c.chop), c => c.amount), earned = rate == null ? null : kg / 1000 * rate, fuel = fuelOf(F, T), top = sum(F, paidBy);
    const due = earned == null || fuel == null ? null : earned - fuel, pay = dpay == null ? null : sum(P, p => p.pay);
    return { ym: ym, T: T, F: F, K: K, P: P, rate: rate, lit: lit, dpay: dpay, off: off, kg: kg, L: sum(F, f => f.litres), chop: chop, other: other, earned: earned, fuel: fuel, due: due, pay: pay, left: due == null || pay == null ? null : due - chop - other - top - pay, fuelOf: fuelOf, top: top, Lc: sum(F.filter(co), f => f.litres) };
  }
  const all = months.map(monthOf);
  const tripNo = {}, count = {};
  by(D.trips, t => t.date + printed(t) + (t.time || '') + (t.at || 0)).forEach(t => { const k = t.date + '|' + t.truck + '|' + key(t.driver); tripNo[t.id] = count[k] = (count[k] || 0) + 1; });

  /* ---- a page is a list of rows; a cell is {v, f: formula, z: number format, bg, ink, s: size, b: bold, a: align, span} ---- */
  function page(name, widths, freeze) {
    const p = { name: name, widths: widths, freeze: freeze || 0, rows: [] }, W = widths.length;
    p.at = () => p.rows.length + 1;
    p.gap = () => { p.rows.push({ gap: true, cells: [] }); };
    p.bar = (text, bg, ink, size, h) => { p.rows.push({ h: h, cells: Array.from({ length: W }, (_, i) => ({ v: i ? null : text, bg: bg, ink: ink, s: size, b: true, a: 'left' })) }); return p.rows.length; };
    p.line = (cells, bg, o) => { o = o || {}; p.rows.push({ h: o.h || 22, box: o.box !== false, cells: Array.from({ length: W }, (_, i) => { const c = cells[i], q = c && typeof c === 'object' ? c : { v: c }; return { v: q.v == null ? null : q.v, f: q.f, z: q.z, span: q.span, bg: q.bg || bg, ink: q.ink || o.ink || C.dark, s: o.s || 11, b: q.b != null ? q.b : !!o.b, a: q.a || o.a || (typeof q.v === 'number' && q.z !== DAY && q.z !== HM && q.z !== '0' ? 'right' : 'center') }; }) }); return p.rows.length; };
    p.head = names => p.line(names, C.dark, { ink: C.white, b: true, h: 26, a: 'center' });
    return p;
  }
  const num = (v, z, need, f) => v == null ? { v: need, a: 'right' } : { v: v, z: z, f: f, a: 'right' };

  /* ================= Drivers: month under month ================= */
  const A = page('Drivers', [14, 14, 9, 11, 17, 21, 13, 13, 13, 20, 22, 19, 20]);
  const ends = [];
  all.forEach((m, mi) => {
    if (mi) { A.gap(); A.gap(); A.rows[A.rows.length - 1].brk = true; }
    A.bar(mName(m.ym).toUpperCase(), C.dark, C.lime, 36, 62); A.gap();
    const heads = ['', 'Date', 'Time', 'Trip no.', 'Truck', 'Ticket No.', 'Gross kg', 'Tare kg', 'Deduct kg', 'Load kg', 'Tons', 'Earned', 'Chop sent'], lines = [];
    m.P.forEach(p => {
      A.bar(p.name.toUpperCase() + (p.phone ? '    ' + phone(p.phone) : ''), C.plate, C.dark, 16, 32); A.head(heads);
      const a = A.at(), used = {};
      p.trips.forEach(t => {
        const r = A.at(), ch = p.chops.filter(c => c.trip === t.id)[0]; if (ch) used[ch.id] = 1;
        A.line(['Trip', { v: serial(printed(t)), z: DAY }, { v: clock(t.time), z: HM }, { v: tripNo[t.id], z: '0' }, t.truck, txt(t.ticket), { v: t.gross, z: KG }, { v: t.tare, z: KG }, { v: t.deduct || 0, z: KG }, { v: net(t), z: KG, f: `G${r}-H${r}-I${r}` }, { v: net(t) / 1000, z: T2, f: `J${r}/1000` }, m.rate == null ? { v: NEEDR, a: 'right' } : { v: net(t) / 1000 * m.rate, z: M }, ch ? { v: ch.amount, z: M } : null], C.trip);
      });
      p.chops.forEach(c => { if (!used[c.id]) A.line(['Chop', { v: serial(c.date), z: DAY }, null, null, c.truck === 'all' ? 'All trucks' : c.truck, null, null, null, null, null, null, null, { v: c.amount, z: M }], C.cost); });
      const z = A.at() - 1, S = c => `SUM(${c}${a}:${c}${z})`;
      const e = A.line(['TOTAL', null, null, null, null, p.trips.length + (p.trips.length === 1 ? ' trip' : ' trips'), null, null, null, num(p.kg, KG, '', S('J')), num(p.kg / 1000, T2, '', S('K')), num(p.earned, M, NEEDR, S('L')), num(p.chop, M, '', S('M'))], C.lime, { b: true, s: 12, h: 28 });
      const how = m.dpay == null ? 'Type the driver’s price per ton in the app' : `${n2(p.kg / 1000)} tons × GH₵${n2(m.dpay)} per ton` + (m.off ? `, less GH₵${n2(p.chop)} chop` : '');
      const q = A.line([{ v: 'PAY THIS DRIVER', a: 'left' }, null, null, null, { v: how, a: 'left', b: false }, null, null, null, null, null, null, null, num(p.pay, M, NEEDD, m.off ? `MAX(0,K${e}*${m.dpay}-M${e})` : `K${e}*${m.dpay}`)], C.pay, { b: true, s: 13, h: 30, box: false });
      lines.push([p, e, q]); A.gap();
    });
    A.bar(mName(m.ym).toUpperCase() + ' TOTAL, ALL DRIVERS', C.dark, C.lime, 16, 32);
    A.head(['Driver', '', '', '', '', 'Trips', '', '', '', 'Load kg', 'Tons', 'Earned', 'Chop sent']);
    const a = A.at();
    lines.forEach(([p, e]) => A.line([{ v: p.name, a: 'left' }, null, null, null, null, { v: p.trips.length, z: '0' }, null, null, null, num(p.kg, KG, '', 'J' + e), num(p.kg / 1000, T2, '', 'K' + e), num(p.earned, M, NEEDR, 'L' + e), num(p.chop, M, '', 'M' + e)], C.pale, { b: true, h: 24 }));
    const z = A.at() - 1, S = c => z < a ? undefined : `SUM(${c}${a}:${c}${z})`;
    const t = A.line([{ v: 'TOTAL', a: 'left' }, null, null, null, null, { v: m.T.length, z: '0', f: S('F') }, null, null, null, num(m.kg, KG, '', S('J')), num(m.kg / 1000, T2, '', S('K')), num(m.earned, M, NEEDR, S('L')), num(m.chop, M, '', S('M'))], C.lime, { b: true, s: 13, h: 32 });
    A.gap(); A.bar('FUEL FOR EACH TRUCK', C.dark, C.lime, 16, 32);
    const fe = [];
    trucks.forEach(k => {
      const F = m.F.filter(f => f.truck === k.id); A.bar('TRUCK ' + k.id, C.plate, C.dark, 14, 28);
      if (!F.length) { A.line([{ v: 'No fuel recorded this month', a: 'left' }], C.fuel, { box: false }); return; }
      A.head(['', 'Date', '', '', 'Truck', 'Who paid', '', '', '', 'Litres', 'Brother paid', 'Price for 1 litre', 'Fuel deduction']);
      const a = A.at();
      F.forEach(f => { const r = A.at(), p = f.price != null ? f.price : m.lit;
        if (!co(f)) { A.line(['Top-up', { v: serial(f.date), z: DAY }, null, null, { v: k.id, bg: C.plate, b: true }, 'Brother', null, null, null, { v: f.litres, z: '#,##0.##' }, { v: paidBy(f), z: M }, { v: paidBy(f) / f.litres, z: M, f: `K${r}/J${r}` }, null], C.cost); return; }
        A.line(['Fuel', { v: serial(f.date), z: DAY }, null, null, { v: k.id, bg: C.plate, b: true }, 'Company', null, null, null, { v: f.litres, z: '#,##0.##' }, null, num(p, M, NEEDF), num(p == null ? null : p * f.litres, M, NEEDF, `J${r}*L${r}`)], C.fuel); });
      const z = A.at() - 1, open = F.some(f => co(f) && f.price == null && m.lit == null), cost = open ? null : sum(F.filter(co), f => (f.price != null ? f.price : m.lit) * f.litres);
      fe.push(A.line(['TOTAL', null, null, null, k.id, F.length === 1 ? '1 time' : F.length + ' times', null, null, null, num(sum(F, f => f.litres), '#,##0.##', '', `SUM(J${a}:J${z})`), num(sum(F, paidBy), M, '', `SUM(K${a}:K${z})`), null, num(cost, M, NEEDF, `SUM(M${a}:M${z})`)], C.fuel2, { b: true, s: 12, h: 28 }));
    });
    const add = c => fe.length ? fe.map(n => c + n).join('+') : undefined;
    const u = A.line([{ v: 'ALL TRUCKS', a: 'left' }, null, null, null, null, null, null, null, null, num(m.L, '#,##0.##', '', add('J')), num(m.top, M, '', add('K')), null, num(m.fuel, M, NEEDF, add('M'))], C.lime, { b: true, s: 13, h: 30 });
    A.gap(); A.bar('WHAT THE COMPANY SHOULD PAY FOR ' + mName(m.ym).toUpperCase(), C.dark, C.lime, 16, 32);
    const step = (l, how, v, bg, big) => A.line([{ v: l, a: 'left', b: big }, null, null, null, { v: how, a: 'left', b: false }, null, null, null, null, null, null, null, v], bg, { b: true, s: big ? 15 : 12, h: big ? 34 : 26, box: false });
    const mixed = m.F.some(f => co(f) && f.price != null), tops = m.F.filter(f => !co(f));
    const e1 = step('Money earned', m.rate == null ? '' : `${n2(m.kg / 1000)} tons × GH₵${n2(m.rate)} per ton`, num(m.earned, M, NEEDR, 'L' + t), C.pale);
    const e2 = step(tops.length ? 'Take away company fuel' : 'Take away fuel', n2(m.Lc) + ' litres' + (mixed ? ' at the prices recorded' : m.lit == null ? '' : ` × GH₵${n2(m.lit)} per litre`), num(m.fuel, M, NEEDF, 'M' + u), C.fuel);
    const e3 = step('COMPANY SHOULD PAY', '', num(m.due, M, NEEDF, `M${e1}-M${e2}`), C.plate, true);
    const e4 = step('Take away driver chop', '', num(m.chop, M, '', 'M' + t), C.cost);
    const e5 = step('Take away other costs', 'Repairs, tolls and others', num(m.other, M, ''), C.cost);
    const e8 = tops.length ? step('Take away fuel top-ups', `Brother bought ${n2(m.L - m.Lc)} litres, ${tops.length === 1 ? '1 time' : tops.length + ' times'}`, num(m.top, M, '', 'K' + u), C.cost) : 0;
    const e6 = step('Take away driver pay', m.dpay == null ? '' : `GH₵${n2(m.dpay)} per ton`, num(m.pay, M, NEEDD, lines.length ? lines.map(l => 'M' + l[2]).join('+') : undefined), C.pay);
    const e7 = step('LEFT FOR YOU', '', num(m.left, M, m.due == null ? NEEDF : NEEDD, `M${e3}-M${e4}-M${e5}${e8 ? '-M' + e8 : ''}-M${e6}`), C.lime, true);
    ends.push([m, { F: 'F' + t, K: 'K' + t, L: 'L' + t, fuel: 'M' + e2, due: 'M' + e3, chop: `M${e4}+M${e5}${e8 ? '+M' + e8 : ''}`, pay: 'M' + e6, left: 'M' + e7 }]);
  });
  if (all.length > 1 || (!only && all.length)) {
    A.gap(); A.gap(); A.bar('OVERALL TOTAL', C.dark, C.lime, 36, 62);
    A.bar(all.length === 1 ? mName(all[0].ym) : mName(all[0].ym) + ' to ' + mName(all[all.length - 1].ym), C.plate, C.dark, 14, 28);
    A.head(['Month', '', 'Trips', '', 'Tons', 'Earned', '', 'Fuel', '', 'Company should pay', 'Chop, top-up, costs', 'Driver pay', 'Left for you']);
    const a = A.at(), sp = (c) => Object.assign(c, { span: 2 });
    const put = (label, trips, v, bg, o) => A.line([{ v: label, a: 'left' }, null, trips, null, v[0], sp(v[1]), null, sp(v[2]), null, v[3], v[4], v[5], v[6]], bg, o);
    ends.forEach(([m, r]) => put(mName(m.ym), { v: m.T.length, z: '0', f: r.F }, [num(m.kg / 1000, T2, '', r.K), num(m.earned, M, NEEDR, r.L), num(m.fuel, M, NEEDF, r.fuel), num(m.due, M, NEEDF, r.due), num(m.chop + m.other + m.top, M, '', r.chop), num(m.pay, M, NEEDD, r.pay), num(m.left, M, 'Not known yet', r.left)], C.pale, { b: true, h: 26 }));
    const z = A.at() - 1, S = c => `SUM(${c}${a}:${c}${z})`, tot = k => all.some(m => m[k] == null) ? null : sum(all, m => m[k]);
    put('ALL MONTHS', { v: sum(all, m => m.T.length), z: '0', f: S('C') }, [num(sum(all, m => m.kg) / 1000, T2, '', S('E')), num(tot('earned'), M, NEEDR, S('F')), num(tot('fuel'), M, NEEDF, S('H')), num(tot('due'), M, NEEDF, S('J')), num(sum(all, m => m.chop + m.other + m.top), M, '', S('K')), num(tot('pay'), M, NEEDD, S('L')), num(tot('left'), M, 'Not known yet', S('M'))], C.lime, { b: true, s: 12, h: 38 });
  }
  if (!all.length) A.bar('NO RECORDS YET', C.dark, C.lime, 24, 46);

  /* ================= Records: every line ================= */
  const R = page('Records', [9, 14, 9, 9, 15, 18, 20, 11, 11, 10, 11, 10, 10, 13, 20, 16, 16], 3);
  R.bar('Every record' + (all.length === 1 ? ', ' + mName(all[0].ym) : ''), C.dark, C.lime, 22, 44); R.gap();
  R.head(['Type', 'Date', 'Time', 'Trip no.', 'Truck', 'Driver', 'Ticket No.', 'Gross kg', 'Tare kg', 'Deduct kg', 'Load kg', 'Tons', 'Litres', 'Fuel price', 'Cost for', 'Earned', 'Taken off']);
  const a0 = R.at(), tag = (v, bg) => ({ v: v, bg: bg, ink: C.white, b: true }), pl = t => ({ v: t === 'all' ? 'All trucks' : t, bg: C.plate, b: true }), byId = {};
  D.trips.forEach(t => { byId[t.id] = t; });
  all.forEach(m => m.T.forEach(t => { const r = R.at(); R.line([tag('Trip', C.green), { v: serial(printed(t)), z: DAY }, { v: clock(t.time), z: HM }, { v: tripNo[t.id], z: '0' }, pl(t.truck), txt(t.driver), txt(t.ticket), { v: t.gross, z: KG }, { v: t.tare, z: KG }, { v: t.deduct || 0, z: KG }, { v: net(t), z: KG, b: true }, { v: net(t) / 1000, z: T2, b: true, f: `K${r}/1000` }, null, null, null, m.rate == null ? null : { v: net(t) / 1000 * m.rate, z: M, b: true }, null], C.trip); }));
  all.forEach(m => m.F.forEach(f => { const own = !co(f), p = own ? paidBy(f) / f.litres : f.price != null ? f.price : m.lit; R.line([tag(own ? 'Top-up' : 'Fuel', C.orange), { v: serial(f.date), z: DAY }, null, null, pl(f.truck), null, null, null, null, null, null, null, { v: f.litres, z: '#,##0.##' }, p == null ? null : { v: p, z: M }, own ? 'Fuel, brother paid' : null, null, num(own ? paidBy(f) : p == null ? null : p * f.litres, M, NEEDF)], C.fuel); }));
  all.forEach(m => m.K.forEach(c => { const t = byId[c.trip]; R.line([tag('Cost', C.red), { v: serial(c.date), z: DAY }, null, t ? { v: tripNo[t.id], z: '0' } : null, pl(c.truck), c.chop ? txt(c.driver) : null, t ? txt(t.ticket) : null, null, null, null, null, null, null, null, c.chop ? 'Driver chop' : txt(c.what), null, { v: c.amount, z: M, b: true }], C.cost); }));
  const z0 = R.at() - 1, SR = c => z0 < a0 ? undefined : `SUM(${c}${a0}:${c}${z0})`, allFuel = all.some(m => m.fuel == null), noRate = all.some(m => m.earned == null);
  R.line([{ v: 'TOTAL', a: 'left' }, null, null, null, null, null, null, null, null, null, num(sum(all, m => m.kg), KG, '', SR('K')), num(sum(all, m => m.kg) / 1000, T2, '', SR('L')), num(sum(all, m => m.L), '#,##0.##', '', SR('M')), null, null, num(noRate ? null : sum(all, m => m.earned), M, NEEDR, SR('P')), num(allFuel ? null : sum(all, m => m.fuel + m.chop + m.other + m.top), M, NEEDF, SR('Q'))], C.lime, { b: true, s: 12, h: 28 });

  /* ================= Each truck ================= */
  const B = page('Each truck', [22, 10, 14, 19, 12, 19, 19, 19, 21]);
  all.forEach((m, i) => {
    if (i) B.gap();
    B.bar(mName(m.ym).toUpperCase(), C.dark, C.lime, 26, 48); B.head(['Truck', 'Trips', 'Tons', 'Earned', 'Litres', 'Fuel deduction', 'Brother’s top-ups', 'Chop and costs', 'Left before driver pay']);
    const row = (name, T, F, K, bg, plain) => {
      const kg = sum(T, net), e = m.rate == null ? null : kg / 1000 * m.rate, fu = plain ? 0 : m.fuelOf(F, T), k = sum(K, c => c.amount), tp = sum(F, paidBy);
      B.line([{ v: name, bg: bg || C.plate, b: true }, { v: T.length, z: '0' }, { v: kg / 1000, z: T2 }, num(e, M, NEEDR), { v: sum(F, f => f.litres), z: '#,##0.##' }, num(fu, M, NEEDF), { v: tp, z: M }, { v: k, z: M }, num(e == null || fu == null ? null : e - fu - tp - k, M, NEEDF)], bg || C.pale, { h: 28, s: 12, b: !!bg });
    };
    trucks.forEach(t => row(t.id, m.T.filter(x => x.truck === t.id), m.F.filter(x => x.truck === t.id), m.K.filter(x => x.truck === t.id)));
    const sh = m.K.filter(c => c.truck === 'all'); if (sh.length) row('Shared costs', [], [], sh, null, true);
    row('TOTAL', m.T, m.F, m.K, C.lime);
  });
  if (!all.length) B.bar('NO RECORDS YET', C.dark, C.lime, 24, 46);
  return [A, R, B].map(p => ({ name: p.name, widths: p.widths, freeze: p.freeze, rows: p.rows }));
}
