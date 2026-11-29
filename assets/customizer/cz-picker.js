/* ============================================================================
   Forever Young Lighting: the tree order page (/christmas-tree-delivery/order/),
   the delivery day and time as a calendar. PAY STEP PREVIEW COPY ONLY
   (preview-pay/), DRAFT of Sat 11/28, by "Liz - Tree Customizer Page v1" for the
   lights website chat, on Liz's ask of 11/28: a calendar instead of the
   drop-down, phone first, the way most booking pages do it.

   The checkout script (tree-checkout.js, the reviewed copy, not changed for
   this) fills select[data-co="frame"] on every delivery-times answer: a first
   option with no value, then one optgroup per day (its label the day, "Tue,
   Dec 1"), one option per time (its value the time's id, which starts with the
   date, "2026-12-01.am"; its text the day and the time; a full time disabled).
   It reads the select's value when Pay is pressed. This script draws that
   select as a month of days with the picked day's times as buttons, follows
   every refill (a MutationObserver on the options and their disabled marks),
   and writes a pick back into the select: its value, then "input" and
   "change". It keeps nothing, reads no storage and sends nothing. With this
   script off, or with no day in the select, the select shows as it is.
   Loaded by the order page only, after the checkout script.
   ========================================================================= */
(function () {
  "use strict";
  var doc = document;
  var sel = doc.querySelector('select[data-co="frame"]');
  var box = doc.querySelector("[data-cz-cal]");
  var wrap = sel && sel.closest ? sel.closest("[data-cz-when]") : null;
  if (!sel || !box || !wrap || typeof MutationObserver !== "function" || typeof Intl !== "object") return;

  var DAY_MS = 864e5;
  var DATE = /^(\d{4})-(\d{2})-(\d{2})\./;
  var words = {
    prev: box.getAttribute("data-prev") || "",
    next: box.getAttribute("data-next") || "",
    pickDay: box.getAttribute("data-pick-day") || "",
    picked: box.getAttribute("data-picked") || ""
  };
  // The checkout script's own word after a full time (" (full)"), said after a day whose every time is full.
  var fullLabel = "";
  try {
    var conf = doc.getElementById("tree-checkout-config");
    var cw = conf ? JSON.parse(conf.textContent).words : null;
    if (cw && typeof cw.full_label === "string") fullLabel = cw.full_label;
  } catch (e) { /* the day is still greyed out and can't be pressed */ }

  var monthName, weekdayShort, weekdayLong;
  try {
    monthName = dateText({ month: "long", year: "numeric" });
    weekdayShort = dateText({ weekday: "short" });
    weekdayLong = dateText({ weekday: "long" });
  } catch (e) { return; }
  function dateText(o) {
    o.timeZone = "UTC";
    var f = new Intl.DateTimeFormat("en-US", o);
    return function (t) { return f.format(new Date(t)); };
  }

  // What the select holds: the days in date order, each with its times.
  var days = [], byKey = {};
  var shown = null;        // the month on show, as year * 12 + month (0 to 11)
  var pickedDay = null;    // the day pressed ("2026-12-01"), with or without a time
  var lastValue = sel.value;
  var tabKey = null;       // the day the Tab key lands on in the month on show
  var on = false;

  // The parts are made once; what they hold is drawn again on every change.
  var head = make("div", "cz-cal__head");
  var prev = navButton(-1, words.prev, "M15 5l-7 7 7 7");
  var month = make("p", "cz-cal__month");
  month.id = "cz-cal-month";
  month.setAttribute("aria-live", "polite");
  var next = navButton(1, words.next, "M9 5l7 7-7 7");
  head.appendChild(prev); head.appendChild(month); head.appendChild(next);
  var grid = make("div", "cz-cal__grid");
  grid.setAttribute("role", "group");
  var named = sel.getAttribute("aria-labelledby");
  grid.setAttribute("aria-labelledby", (named ? named + " " : "") + month.id);
  var times = make("div", "cz-cal__times");
  var said = make("p", "cz-cal__picked");
  said.setAttribute("role", "status");
  said.setAttribute("aria-live", "polite");
  while (box.firstChild) box.removeChild(box.firstChild);
  box.appendChild(head); box.appendChild(grid); box.appendChild(times); box.appendChild(said);

  function make(tag, cls) { var el = doc.createElement(tag); el.className = cls; return el; }
  function navButton(step, label, path) {
    var b = make("button", "cz-cal__nav");
    b.type = "button";
    b.setAttribute("data-nav", String(step));
    b.setAttribute("aria-label", label);
    var svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    var p = doc.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", path);
    svg.appendChild(p);
    b.appendChild(svg);
    return b;
  }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function monthOf(t) { var d = new Date(t); return d.getUTCFullYear() * 12 + d.getUTCMonth(); }
  function keyOf(t) { var d = new Date(t); return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()); }

  function read() {
    var list = [], map = {};
    var groups = sel.getElementsByTagName("optgroup");
    for (var i = 0; i < groups.length; i++) {
      var label = groups[i].label || "";
      var opts = groups[i].getElementsByTagName("option");
      for (var j = 0; j < opts.length; j++) {
        var op = opts[j], m = DATE.exec(op.value);
        if (!m) continue;
        var t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
        var key = m[1] + "-" + m[2] + "-" + m[3];
        if (isNaN(t) || keyOf(t) !== key) continue;     // not a real date
        var day = map[key];
        if (!day) { day = map[key] = { key: key, label: label, t: t, frames: [], open: false }; list.push(day); }
        var whole = op.textContent || "", lead = day.label + ", ";
        day.frames.push({ id: op.value, text: whole, full: op.disabled,
          time: lead.length > 2 && whole.indexOf(lead) === 0 ? whole.slice(lead.length) : whole });
        if (!op.disabled) day.open = true;
      }
    }
    list.sort(function (a, b) { return a.t - b.t; });
    days = list; byKey = map;
  }

  function setOn(flag) {
    if (flag === on) return;
    on = flag;
    wrap.classList[flag ? "add" : "remove"]("cz-when--cal");
    box.hidden = !flag;
    // While the calendar stands in for the select, the select is out of sight, out of the Tab order and out of what
    // a screen reader reads. The checkout script still fills it, reads it and may focus it (see the end).
    if (flag) { sel.setAttribute("aria-hidden", "true"); sel.setAttribute("tabindex", "-1"); }
    else { sel.removeAttribute("aria-hidden"); sel.removeAttribute("tabindex"); }
  }

  function sync() {
    read();
    var v = sel.value;
    if (v && DATE.test(v)) pickedDay = v.slice(0, 10);
    else if (lastValue) pickedDay = null;                 // the select was cleared: so is the calendar
    lastValue = v;
    if (pickedDay && !(byKey[pickedDay] && (byKey[pickedDay].open || v))) pickedDay = null;
    if (!days.length) { setOn(false); return; }
    setOn(true);
    var lo = monthOf(days[0].t), hi = monthOf(days[days.length - 1].t);
    if (shown === null || shown < lo || shown > hi) {
      shown = monthOf(((pickedDay && byKey[pickedDay]) || firstOpen(null) || days[0]).t);
    }
    draw();
  }

  function firstOpen(inMonth) {
    for (var i = 0; i < days.length; i++) if (days[i].open && (inMonth === null || monthOf(days[i].t) === inMonth)) return days[i];
    return null;
  }
  function lastOpen(inMonth) {
    for (var i = days.length - 1; i >= 0; i--) if (days[i].open && monthOf(days[i].t) === inMonth) return days[i];
    return null;
  }
  function tabStop() {
    var here = function (k) { return !!(k && byKey[k] && byKey[k].open && monthOf(byKey[k].t) === shown); };
    if (here(pickedDay)) return pickedDay;
    if (here(tabKey)) return tabKey;
    var f = firstOpen(shown);
    return f ? f.key : null;
  }
  function focusOn(css) {
    var el = box.querySelector(css);
    if (!el || el.disabled) return false;
    el.focus();
    return doc.activeElement === el;
  }

  function draw() {
    var had = doc.activeElement && box.contains(doc.activeElement) ? doc.activeElement : null;
    var hadDay = had && had.getAttribute("data-day"), hadTime = had && had.getAttribute("data-frame");
    var off = sel.disabled;
    box.classList[sel.getAttribute("aria-invalid") === "true" ? "add" : "remove"]("is-invalid");

    var lo = monthOf(days[0].t), hi = monthOf(days[days.length - 1].t);
    var y = Math.floor(shown / 12), m = shown % 12;
    month.textContent = monthName(Date.UTC(y, m, 1));
    prev.disabled = off || shown <= lo;
    next.disabled = off || shown >= hi;

    while (grid.firstChild) grid.removeChild(grid.firstChild);
    for (var w = 0; w < 7; w++) {
      var wd = make("span", "cz-cal__wd"), ref = Date.UTC(1970, 0, 4 + w);   // Sunday 4 January 1970 and the week after
      wd.setAttribute("aria-hidden", "true");
      wd.title = weekdayLong(ref);
      wd.textContent = weekdayShort(ref);
      grid.appendChild(wd);
    }
    var lead = new Date(Date.UTC(y, m, 1)).getUTCDay(), count = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    for (var g = 0; g < lead; g++) {
      var gap = make("span", "cz-cal__gap");
      gap.setAttribute("aria-hidden", "true");
      grid.appendChild(gap);
    }
    var stop = tabStop();
    for (var d = 1; d <= count; d++) {
      var key = y + "-" + pad(m + 1) + "-" + pad(d), day = byKey[key];
      if (!day) {                                          // not a delivery day: a number only
        var none = make("span", "cz-cal__none");
        none.setAttribute("aria-hidden", "true");
        none.textContent = String(d);
        grid.appendChild(none);
        continue;
      }
      var b = make("button", "cz-cal__day");
      b.type = "button";
      b.textContent = String(d);
      b.setAttribute("data-day", key);
      b.setAttribute("aria-label", day.label + (day.open ? "" : fullLabel));
      b.setAttribute("aria-pressed", key === pickedDay ? "true" : "false");
      b.disabled = off || !day.open;
      b.tabIndex = key === stop ? 0 : -1;
      grid.appendChild(b);
    }

    while (times.firstChild) times.removeChild(times.firstChild);
    var pd = pickedDay ? byKey[pickedDay] : null;
    if (!pd) {
      var hint = make("p", "cz-cal__hint");
      hint.textContent = words.pickDay;
      times.appendChild(hint);
    } else {
      var name = make("p", "cz-cal__dayname");
      name.id = "cz-cal-day";
      name.textContent = pd.label;
      var slots = make("div", "cz-cal__slots");
      slots.setAttribute("role", "group");
      slots.setAttribute("aria-labelledby", name.id);
      for (var f = 0; f < pd.frames.length; f++) {
        var fr = pd.frames[f], tb = make("button", "cz-cal__time");
        tb.type = "button";
        tb.textContent = fr.time;
        tb.setAttribute("data-frame", fr.id);
        tb.setAttribute("aria-label", fr.text);
        tb.setAttribute("aria-pressed", sel.value === fr.id ? "true" : "false");
        tb.disabled = off || fr.full;
        slots.appendChild(tb);
      }
      times.appendChild(name);
      times.appendChild(slots);
    }

    var op = sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex] : null;
    var now = sel.value && op ? words.picked + " " + op.textContent : "";
    if (said.textContent !== now) said.textContent = now;

    // The focus stays where it was: on the same day or time, drawn anew.
    if (hadDay) focusOn('[data-day="' + hadDay + '"]') || focusOn('.cz-cal__day[tabindex="0"]');
    else if (hadTime) focusOn('[data-frame="' + hadTime + '"]') || focusOn('[data-day="' + pickedDay + '"]');
  }

  // A pick goes into the select: the checkout script reads its value; "input" and "change" tell anything else.
  function write(v) {
    sel.value = v;
    if (sel.value !== v) sel.value = "";
    lastValue = sel.value;
    fire("input");
    fire("change");
  }
  function fire(type) {
    var ev;
    try { ev = new Event(type, { bubbles: true }); } catch (e) { ev = doc.createEvent("Event"); ev.initEvent(type, true, false); }
    sel.dispatchEvent(ev);
  }

  box.addEventListener("click", function (e) {
    var b = e.target && e.target.closest ? e.target.closest("button") : null;
    if (!b || b.disabled || !box.contains(b)) return;
    if (b.hasAttribute("data-nav")) {
      shown += +b.getAttribute("data-nav");
      tabKey = null;
      draw();
      if (b.disabled) focusOn(".cz-cal__nav:not([disabled])") || focusOn('.cz-cal__day[tabindex="0"]');
      return;
    }
    var key = b.getAttribute("data-day");
    if (key) {
      tabKey = key;
      if (key !== pickedDay) {
        pickedDay = key;
        if (sel.value && sel.value.slice(0, 10) !== key) write("");   // a time on another day no longer stands
      }
      draw();
      focusOn('[data-day="' + key + '"]');
      return;
    }
    var id = b.getAttribute("data-frame");
    if (id) {
      write(id);
      draw();
      focusOn('[data-frame="' + id + '"]');
    }
  });

  // Keys in the month: the arrows go a day or a week to the next open day, Home and End to the month's first and
  // last open day, Page Up and Page Down to the first open day of the month before or after.
  box.addEventListener("keydown", function (e) {
    var key = e.target && e.target.getAttribute ? e.target.getAttribute("data-day") : null;
    if (!key || !byKey[key] || e.altKey || e.ctrlKey || e.metaKey) return;
    var t = byKey[key].t, to;
    switch (e.key) {
      case "ArrowLeft": to = seek(t - DAY_MS, -1); break;
      case "ArrowRight": to = seek(t + DAY_MS, 1); break;
      case "ArrowUp": to = seek(t - 7 * DAY_MS, -1); break;
      case "ArrowDown": to = seek(t + 7 * DAY_MS, 1); break;
      case "Home": to = firstOpen(monthOf(t)); break;
      case "End": to = lastOpen(monthOf(t)); break;
      case "PageUp": to = firstOpen(monthOf(t) - 1); break;
      case "PageDown": to = firstOpen(monthOf(t) + 1); break;
      default: return;
    }
    e.preventDefault();
    if (!to) return;
    tabKey = to.key;
    shown = monthOf(to.t);
    draw();
    focusOn('[data-day="' + to.key + '"]');
  });
  function seek(t, dir) {
    var lo = days[0].t, hi = days[days.length - 1].t;
    for (; t >= lo && t <= hi; t += dir * DAY_MS) {
      var k = keyOf(t);
      if (byKey[k] && byKey[k].open) return byKey[k];
    }
    return null;
  }

  // The checkout script focuses the select when Pay is pressed with no time picked, and after an answer that names
  // the delivery time. While the calendar stands in for it, the focus goes on to the calendar.
  sel.addEventListener("focus", function () {
    if (!on || box.hidden) return;
    focusOn('.cz-cal__time[aria-pressed="true"]') || focusOn(".cz-cal__time:not([disabled])") ||
      focusOn('.cz-cal__day[tabindex="0"]') || focusOn(".cz-cal__day:not([disabled])") || focusOn(".cz-cal__nav:not([disabled])");
  });

  new MutationObserver(sync).observe(sel, {
    childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: ["disabled", "aria-invalid", "label", "value"]
  });
  sel.addEventListener("change", sync);
  sync();
})();
