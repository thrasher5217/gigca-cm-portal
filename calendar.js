// Google Calendar through its private iCal link (GOOGLE_CALENDAR_ICS_URL): today's and tomorrow's events, Chicago time.
// Read-only. Only times, titles, attendee names and the meeting link are kept (no descriptions).
const ICAL = require('ical.js');
const TZ = 'America/Chicago';
const URL_ = () => process.env.GOOGLE_CALENDAR_ICS_URL || '';
const chiMid = t => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t)).map(x => [x.type, x.value]));
  return t - ((+p.hour * 60 + +p.minute) * 60 + +p.second) * 1000 - new Date(t).getMilliseconds(); };
const chiDate = t => new Date(t).toLocaleDateString('en-CA', { timeZone: TZ });
// A time whose TZID had no VTIMEZONE in the feed comes through as wall-clock time: convert it with the system's tz data.
const tzOff = (t, tz) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - t; };
const toMs = (t, tz0) => { const tz = t.timezone || tz0; let ms = t.toJSDate().getTime();
  if (tz && tz !== 'UTC' && (!t.zone || t.zone.tzid === 'floating')) { try { const g = Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second); ms = g - tzOff(g, tz); ms = g - tzOff(ms, tz); } catch (e) {} }
  return ms; };
const LINK = /https?:\/\/[^\s<>"]*(meet\.google\.com|zoom\.us|teams\.microsoft\.com|whereby\.com|around\.co)[^\s<>"]*/i;

function parse(text, from, to) {
  const comp = new ICAL.Component(ICAL.parse(text));
  comp.getAllSubcomponents('vtimezone').forEach(tz => { try { ICAL.TimezoneService.register(tz); } catch (e) {} });
  const vevents = comp.getAllSubcomponents('vevent'), byUid = {}, out = [];
  // exceptions (moved or edited single occurrences) belong to their recurring event
  const masters = [];
  for (const ve of vevents) { const ev = new ICAL.Event(ve); if (ev.isRecurrenceException()) (byUid[ev.uid] = byUid[ev.uid] || []).push(ev); else masters.push(ev); }
  const push = (ev, s, e, tz, rec) => {
    const st = String(ev.component.getFirstPropertyValue('status') || '').toUpperCase(); if (st === 'CANCELLED') return;
    // all-day events are plain dates: they run from Chicago midnight to Chicago midnight
    const dayAt = d => chiMid(Date.parse(d.toString().slice(0, 10) + 'T12:00:00Z') + 6 * 36e5);
    const S = s.isDate ? dayAt(s) : toMs(s, tz), E = s.isDate ? (e ? dayAt(e) : S + 864e5) : toMs(e || s, tz); if (E <= from || S >= to) return;
    const who = ev.attendees.map(a => a.getParameter('cn') || String(a.getFirstValue() || '').replace(/^mailto:/i, '')).filter(Boolean);
    const desc = String(ev.description || ''), loc = String(ev.location || ''), conf = ev.component.getFirstPropertyValue('x-google-conference');
    const link = (conf && String(conf)) || ((loc.match(LINK) || desc.match(LINK) || [])[0]) || null;
    out.push({ start: new Date(S).toISOString(), end: new Date(E).toISOString(), allDay: !!s.isDate, title: String(ev.summary || '(no title)').slice(0, 200),
      recurring: !!rec, with: who.slice(0, 6).join(', ') + (who.length > 6 ? ` +${who.length - 6}` : ''), location: loc && !LINK.test(loc) ? loc.slice(0, 120) : null, link });
  };
  for (const ev of masters) {
    (byUid[ev.uid] || []).forEach(x => { try { ev.relateException(x); } catch (e) {} });
    if (!ev.isRecurring()) { push(ev, ev.startDate, ev.endDate); continue; }
    const it = ev.iterator(); let n, guard = 0;
    while ((n = it.next()) && guard++ < 5000) {
      if (toMs(n, ev.startDate.timezone) >= to) break;
      const d = ev.getOccurrenceDetails(n); push(d.item, d.startDate, d.endDate, ev.startDate.timezone, true);
    }
  }
  return out.sort((a, b) => (a.start < b.start ? -1 : 1));
}

async function fetchCalendar() {
  if (!URL_()) return { ok: false, error: 'GOOGLE_CALENDAR_ICS_URL is not set' };
  const r = await fetch(URL_(), { headers: { accept: 'text/calendar' } });
  if (!r.ok) throw new Error('Google Calendar returned ' + r.status + (r.status === 404 ? ' (the secret address was reset? copy it again)' : ''));
  const text = await r.text(); if (!/BEGIN:VCALENDAR/.test(text)) throw new Error('that link did not return a calendar');
  const now = Date.now(), d0 = chiMid(now), d2 = chiMid(d0 + 50 * 36e5) /* start of the day after tomorrow */, d8 = chiMid(d0 + 7 * 864e5 + 2 * 36e5), ev = parse(text, d0, d8), today = chiDate(now), tmr = chiDate(d2 - 36e5);
  const day = e => chiDate(Math.max(+new Date(e.start), d0));
  // week: the next 7 days from today (for the Calendar page and the weekly client calls)
  return { ok: true, fetchedAt: new Date().toISOString(), today: ev.filter(e => day(e) === today), tomorrow: ev.filter(e => day(e) === tmr), week: ev, date: today };
}
module.exports = { fetchCalendar, enabled: () => !!URL_(), parse };
