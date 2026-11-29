/* The pay step on the tree order page. One plain script, no build, no outside code.
 * Hooks and words: page/PAGE-HOOKS.md. It does nothing unless the page has
 *   <script type="application/json" id="tree-checkout-config">{"api": "...", ...}</script>
 * and it falls back to the page's request form whenever paying online can't go ahead.
 * Nothing personal is ever put in an address or written to the console. */
(function (root) {
  "use strict";

  var DEFAULT_WORDS = {
    left: "You left the payment page. Your delivery time is open again.",
    pick_frame: "Pick a delivery day and time.",
    pick_order: "Finish your tree choices first.",
    check: "Please check: {fields}.",
    labels: {
      name: "your name", phone: "your mobile number", email: "your email", address1: "your street address",
      address2: "the second address line", zip: "your ZIP code", town: "your town", notes: "the note",
      frame: "the delivery time", choices: "your tree choices"
    },
    frame_full: "That delivery time just filled. Pick another one.",
    fallback: "Paying online is not working right now. Send your order below and we text you back to confirm.",
    not_served: "We do not deliver to that town online yet. Send your order below and we text you back.",
    sold_out: "Our trees are all taken for now. Send a request below and we text you back.",
    starting: "Starting your payment.",
    no_times: "All our delivery times are taken for now. Send your order below and we text you back.",
    checking: "Checking your last payment.",
    paid_already: "Your payment went through (order {ref}). We text you to confirm your delivery.",
    uncertain: "We could not check your last payment yet. Please wait a minute before paying again, or send your order below.",
    booked_pending: "Thank you. We are confirming your payment and text you to confirm your delivery.",
    booked_paid: "Paid. Your delivery time is booked.",
    booked_no_place: "Paid. That delivery time filled up, so we text you shortly to set a new one.",
    new_order: "Start a new order",
    booked_unresolved: "We could not confirm your payment yet. Check again in a minute, or text us if this does not change.",
    booked_none: "We have no payment for this order. If you paid, text us and we sort it out.",
    check_again: "Check again",
    booked_cant_check: "We can't check your payment from this page. If you paid, we text you to confirm your delivery; you can also text us.",
    storage_off: "Paying online is not available in this browser window. Send your order below and we text you back to confirm.",
    refund_rule: "Cancel by 6 PM the day before your delivery for a full refund. No refunds after that.",
    full_label: " (full)"
  };

  // ---------- the parts with no page in them (tested in Node) ----------

  function words(config) {
    var w = {}, k;
    var given = (config && config.words) || {};
    for (k in DEFAULT_WORDS) w[k] = DEFAULT_WORDS[k];
    for (k in given) if (k !== "labels") w[k] = given[k];
    w.labels = {};
    for (k in DEFAULT_WORDS.labels) w.labels[k] = DEFAULT_WORDS.labels[k];
    for (k in (given.labels || {})) w.labels[k] = given.labels[k];
    return w;
  }

  /** What the address says when the customer comes back: { release: token|null, code: string|null, clean: string|null }. */
  function readReturn(search) {
    var q = new URLSearchParams(search || "");
    var e = q.get("e"), t = q.get("t");
    var out = { release: null, code: null, clean: null };
    if (!e) return out;
    if (e === "left" && t && /^[0-9A-Z]{20}$/.test(t)) out.release = t;
    out.code = /^[a-z_]{1,30}$/.test(e) ? e : null;
    q.delete("e"); q.delete("t");
    var rest = q.toString();
    out.clean = rest ? "?" + rest : "";
    return out;
  }

  /** The picker's groups from the /windows answer: [{ label, options: [{ value, text, disabled }] }]. */
  function frameGroups(win, fullLabel) {
    var groups = [];
    var days = (win && win.days) || [];
    for (var i = 0; i < days.length; i++) {
      var d = days[i], options = [];
      for (var j = 0; j < d.frames.length; j++) {
        var f = d.frames[j];
        // (r15, the page chat's finding 2) The day is in each option's text too, so a closed picker reads in full.
        options.push({ value: f.id, text: d.label + ", " + f.label + (f.open ? "" : fullLabel), disabled: !f.open });
      }
      groups.push({ label: d.label, options: options });
    }
    return groups;
  }

  function anyOpen(win) {
    var days = (win && win.days) || [];
    for (var i = 0; i < days.length; i++) for (var j = 0; j < days[i].frames.length; j++) if (days[i].frames[j].open) return true;
    return false;
  }

  /** The order post (application/x-www-form-urlencoded) from the choices, the boxes and the picked time. */
  function buildBody(order, boxes, frame) {
    var p = new URLSearchParams();
    p.append("product", order.product || "");
    var addons = order.addons || [];
    for (var i = 0; i < addons.length; i++) p.append("addon", addons[i]);
    p.append("stand", order.stand || "");
    p.append("frame", frame || "");
    var names = ["name", "phone", "email", "address1", "address2", "town", "zip", "notes"];
    for (var k = 0; k < names.length; k++) p.append(names[k], boxes[names[k]] || "");
    p.append("shown_cents", order.total_cents == null ? "" : String(order.total_cents));
    p.append("reply", "json");
    p.append("company-website", boxes["company-website"] || "");
    return p.toString();
  }

  /** What to do with the server's answer: go | fields | frame_full | fallback (with which line). */
  function decide(status, body, apiOrigin) {
    if (body && body.ok === true && typeof body.pay_url === "string") {
      var u;
      try { u = new URL(body.pay_url); } catch (e) { return { kind: "fallback", say: "fallback" }; }
      var local = u.origin === apiOrigin && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(u.origin);
      if (u.protocol === "https:" || local) return { kind: "go", url: u.href };
      return { kind: "fallback", say: "fallback" };
    }
    var code = body && body.code;
    if (code === "fields") {
      // (r20, finding 76) Only a list of field names counts; anything else is the plain fallback.
      if (!Array.isArray(body.fields)) return { kind: "fallback", say: "fallback" };
      var f = body.fields.map(function (x) { return (x === "addon" || x === "stand" || x === "product") ? "choices" : x; });
      if (!f.length) return { kind: "fallback", say: "fallback" }; // the trap field, or a body the server could not read
      return { kind: "fields", fields: f.filter(function (x, i) { return f.indexOf(x) === i; }) };
    }
    if (code === "frame_full") return { kind: "frame_full" };
    if (code === "sold_out") return { kind: "fallback", say: "sold_out" };
    if (code === "not_served") return { kind: "fallback", say: "not_served" };
    return { kind: "fallback", say: "fallback" }; // price_changed, too_many, try_later, closed, anything else
  }

  function isToken(t) { return typeof t === "string" && /^[0-9A-Z]{20}$/.test(t); }

  /**
   * (round 2b) Which held place to free when the order page shows again after the customer went to pay: the token kept
   * in memory (the page came back from the browser's cache) or in this tab's session storage (the back button loaded
   * the page fresh). None when the address carries ?e=left (that path frees it already) or on the booked page (paid).
   */
  function toRelease(o) {
    if (!o || o.booked || o.backRelease) return null;
    if (isToken(o.memory)) return o.memory;
    return isToken(o.stored) ? o.stored : null;
  }

  /**
   * (round 3, finding 4) The release answer, as the page acts on it: "freed" (nothing paid, nothing held: paying again
   * is allowed), "paid" (never offer paying again on this load), or "uncertain" (keep the token, no new payment).
   */
  function settleAnswer(body) {
    var state = body && body.ok === true ? body.state : null;
    if (state === "freed" || state === "none") return { kind: "freed", ref: "" };
    if (state === "paid" || state === "paid_no_place") return { kind: "paid", ref: typeof body.ref === "string" && /^FY-[0-9A-Z]{6}$/.test(body.ref) ? body.ref : "" };
    return { kind: "uncertain", ref: "" };
  }

  function fillWords(text, values) {
    return String(text).replace(/\{(\w+)\}/g, function (m, k) { return values[k] != null ? values[k] : m; });
  }

  function listLabels(fields, labels) {
    var l = fields.map(function (f) { return labels[f] || f; });
    if (l.length <= 1) return l.join("");
    return l.slice(0, -1).join(", ") + " and " + l[l.length - 1];
  }

  var core = { DEFAULT_WORDS: DEFAULT_WORDS, words: words, readReturn: readReturn, frameGroups: frameGroups, anyOpen: anyOpen,
    buildBody: buildBody, decide: decide, fillWords: fillWords, listLabels: listLabels, isToken: isToken, toRelease: toRelease, settleAnswer: settleAnswer };
  root.FYLTreeCheckout = core;

  // ---------- the page ----------
  var doc = root.document;
  if (!doc || !root.fetch) return;

  function start() {
    var tag = doc.getElementById("tree-checkout-config");
    if (!tag) return;
    var config;
    try { config = JSON.parse(tag.textContent); } catch (e) { return; }
    if (!config || typeof config.api !== "string" || !/^https?:\/\//.test(config.api)) return;
    var api = config.api.replace(/\/+$/, "");
    var apiOrigin = new URL(api).origin;
    var w = words(config);
    var q = function (sel) { return doc.querySelector(sel); };
    var qa = function (sel) { return Array.prototype.slice.call(doc.querySelectorAll(sel)); };
    // One message line may sit in a pay part and one in a request part (or outside both): the text goes to the
    // lines the customer can see now, the others are cleared. When the mode changes, the text moves with it.
    // Liz's refund rule (11/27): shown next to the pay button before paying, and on the booked page.
    qa('[data-co="refund-rule"]').forEach(function (el) { el.textContent = w.refund_rule; });
    var said = "";
    var say = function (text) {
      said = text || "";
      qa('[data-co="message"]').forEach(function (el) {
        el.textContent = el.closest("[hidden]") ? "" : said;
      });
    };

    // (round 3, finding 5) One deadline covers the whole call: the answer's headers AND reading its body. A stalled
    // body can't keep the page waiting; on the deadline the call fails and the caller brings the request form back.
    function timedJson(url, options, ms) {
      var ctl = null;
      var timer = null;
      var deadline = new Promise(function (_, reject) {
        timer = setTimeout(function () { if (ctl) { try { ctl.abort(); } catch (e) { /* ignore */ } } reject(new Error("timeout")); }, ms);
      });
      // (r22, finding 81) A request that throws while it is being started (fetch refusing at once) fails like any
      // other request: as a rejected promise, with its deadline cleared, so the operation that asked handles its own
      // failure through its usual ending (its owner check included), and nothing escapes into the caller's code.
      // (r23, finding 85) Setting up the request's cancel (AbortController) is part of starting it too.
      var work;
      try {
        ctl = root.AbortController ? new AbortController() : null;
        if (ctl) options.signal = ctl.signal;
        work = root.fetch(url, options).then(function (r) {
          return r.json().then(function (b) { return { status: r.status, ok: r.ok, body: b }; },
            function () { return { status: r.status, ok: r.ok, body: null }; });
        });
      } catch (e) {
        work = Promise.reject(e);
      }
      return Promise.race([work, deadline]).then(function (a) { clearTimeout(timer); return a; },
        function (e) { clearTimeout(timer); throw e; });
    }
    function getJson(path) { return timedJson(api + path, { credentials: "omit" }, 8000); }
    function postJson(path, body) {
      return timedJson(api + path, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: body, credentials: "omit" }, 15000);
    }

    // The held place's release token, between "Pay" and the customer's return: in memory, and in this tab's session
    // storage (it is not personal: it only frees or checks one unpaid attempt). Blocked storage: memory only.
    var HELD_KEY = "fyl-tree-held";
    var held = null;
    function stored(op, value) {
      try {
        var s = root.sessionStorage;
        if (!s) return null;
        if (op === "get") return s.getItem(HELD_KEY);
        if (op === "set") s.setItem(HELD_KEY, value); else s.removeItem(HELD_KEY);
      } catch (e) { /* blocked storage: memory only */ }
      return null;
    }
    // (finding 23) The tab's storage is the one truth when it works: a copy of this page restored from the browser's
    // cache may remember an older attempt in memory while a newer copy kept a newer one in storage. Memory is used
    // only when storage is blocked. Forgetting removes only the token named, never whatever happens to be kept.
    function storageWorks() {
      try { var s = root.sessionStorage; if (!s) return false; s.getItem(HELD_KEY); return true; } catch (e) { return false; }
    }
    // (finding 29) A save is checked by reading it back. Online paying needs the tab's storage to keep what it is
    // given (a probe write read back): without that, the protection against a second payment can't be kept across
    // copies of the page, so the page keeps the request form instead.
    function remember(token) {
      if (!isToken(token)) return false;
      held = token; stored("set", token);
      return stored("get") === token;
    }
    function storageReliable() {
      try {
        var s = root.sessionStorage;
        if (!s) return false;
        var probe = "p" + Math.random().toString(36).slice(2);
        s.setItem("fyl-tree-probe", probe);
        var ok = s.getItem("fyl-tree-probe") === probe;
        s.removeItem("fyl-tree-probe");
        return ok;
      } catch (e) { return false; }
    }
    function forget(token) {
      if (held === token) held = null;
      if (stored("get") === token) stored("del");
    }
    function keptToken() {
      if (storageWorks()) { var s = stored("get"); held = isToken(s) ? s : null; return held; }
      return isToken(held) ? held : null;
    }

    // (follow-up 13) A payment that went through is kept too, under its own key, until the customer asks for a new
    // order with the page's data-co="new-order" button. Until then this tab never offers paying again, on a fresh load,
    // a reload or a cache return. The button is a required hook: without it the paid state is a dead end in this tab
    // (the line only; no Pay and, since r15, no request form).
    var PAID_KEY = "fyl-tree-paid";
    var paidMem = null;
    function paidStore(op, value) {
      try {
        var s = root.sessionStorage;
        if (!s) return null;
        if (op === "get") return s.getItem(PAID_KEY);
        if (op === "set") s.setItem(PAID_KEY, value); else s.removeItem(PAID_KEY);
      } catch (e) { /* blocked storage: memory only */ }
      return null;
    }
    // (finding 35) Saving the paid mark is checked by reading it back; the caller keeps the attempt's token (which can
    // still be settled again) until the paid mark is really saved.
    function rememberPaid(ref) {
      paidMem = /^FY-[0-9A-Z]{6}$/.test(ref || "") ? ref : "paid";
      paidStore("set", paidMem);
      return !storageWorks() || paidStore("get") === paidMem;
    }
    // (finding 30) "Start a new order" gives the tab a new generation (session key fyl-tree-gen). Answers that come
    // back to an older copy of a page, asked under an older generation, show on that copy but save nothing.
    var GEN_KEY = "fyl-tree-gen";
    function gen() { try { var s = root.sessionStorage; return (s && s.getItem(GEN_KEY)) || ""; } catch (e) { return ""; } }
    function newGen() { try { root.sessionStorage.setItem(GEN_KEY, "g" + Math.random().toString(36).slice(2)); } catch (e) { /* blocked */ } }
    // (finding 25) The booked page keeps the token of the order it confirmed under its own key, so a reload can ask
    // the server again and show the same confirmed details. Only the booked page reads it; it frees nothing (the
    // booked page only asks /status). The new-order button forgets it with the paid mark.
    var BOOKED_KEY = "fyl-tree-booked";
    function bookedSave(token) { bookedStore("set", token); return bookedStore("get") === token; }
    function bookedStore(op, value) {
      try {
        var s = root.sessionStorage;
        if (!s) return null;
        if (op === "get") return s.getItem(BOOKED_KEY);
        if (op === "set") s.setItem(BOOKED_KEY, value); else s.removeItem(BOOKED_KEY);
      } catch (e) { /* blocked storage: nothing kept */ }
      return null;
    }
    function paidRef() {
      var v = storageWorks() ? paidStore("get") : paidMem; // (finding 30) another copy may have cleared it
      return v ? (v === "paid" ? "" : v) : null;
    }

    // (round 3, finding 4) Settles the last attempt: the server frees it if unpaid, or books it if the company says
    // it was paid, and answers which. The kept token is dropped only on a clear answer ("freed" or "paid"); while the
    // answer is "uncertain" (or no answer came) it is kept, and no new payment is started.
    // (follow-up 14) One request per token at a time: a second caller (the retry timer, a cache return, a click) gets
    // the same answer instead of sending its own, so no older answer can arrive after a newer attempt has started.
    var asking = {};
    function askRelease(token) {
      if (asking[token]) return asking[token];
      var p = postJson("/api/tree/release", "token=" + encodeURIComponent(token)).then(function (a) {
        return settleAnswer(a.ok ? a.body : null);
      }, function () { return { kind: "uncertain", ref: "" }; });
      asking[token] = p;
      p.then(function () { delete asking[token]; });
      return p;
    }
    // (finding 48) Each caller applies the answer to the tab's storage itself, and only while it still owns what it
    // asked about: the tab's generation is unchanged and, for a caller that passes `owns`, that check still holds. A
    // caller that no longer owns it changes nothing in storage (not even forgetting the old token, which may be the
    // tab's only block against paying again); it still gets the answer for its own screen.
    function settleHeld(token, owns) {
      var asked = gen();
      return askRelease(token).then(function (r) {
        if (gen() !== asked || (owns && !owns())) return r;
        // (finding 35) A paid answer: the token is forgotten only once the paid mark is really saved; if it can't be,
        // the token stays, so the next load settles it again and still offers no payment.
        if (r.kind === "paid") { if (rememberPaid(r.ref)) forget(token); }
        else if (r.kind !== "uncertain") forget(token);
        return r;
      });
    }

    // 1. Coming back from the payment page.
    var back = readReturn(root.location.search);
    if (back.code && root.history && root.history.replaceState) {
      root.history.replaceState(null, "", root.location.pathname + back.clean + root.location.hash);
    }

    // 2. The booked page. (round 3, finding 10) It never claims a booking it can't see: the address only says what
    // was picked. The line says "confirming" until the server, asked with this tab's kept token, says paid.
    var booked = q('[data-co="booked"]');
    if (booked) {
      var bq = new URLSearchParams(root.location.search);
      var refBox = q('[data-co="ref"]'), whenBox = q('[data-co="when"]'), statusBox = q('[data-co="booked-status"]');
      var ref = bq.get("r") || "", frameId = bq.get("f") || "";
      var againButtons = qa('[data-co="check-again"]');
      var showStatus = function (state) {
        booked.setAttribute("data-state", state);
        if (statusBox) {
          statusBox.textContent = state === "paid" ? w.booked_paid : state === "paid_no_place" ? w.booked_no_place
            : state === "unresolved" ? w.booked_unresolved : state === "none" ? w.booked_none
            : state === "unverifiable" ? w.booked_cant_check : w.booked_pending;
        }
        // (finding 25) An explicit ending. (finding 31) Check again only while it can still help ("could not confirm
        // yet", with this tab's current token); "no payment found" and "can't check here" show how to reach us
        // instead (the optional data-co="contact" parts).
        againButtons.forEach(function (el) {
          el.hidden = state !== "unresolved";
          if (!el.textContent) el.textContent = w.check_again;
        });
        qa('[data-co="contact"]').forEach(function (el) {
          el.hidden = !(state === "unresolved" || state === "none" || state === "unverifiable");
        });
      };
      var verified = false;
      showStatus("pending");
      if (refBox && /^FY-[0-9A-Z]{6}$/.test(ref)) refBox.textContent = ref;
      if (whenBox && /^\d{4}-\d{2}-\d{2}\.[a-z0-9-]{1,20}$/.test(frameId)) {
        var parts = frameId.split(".");
        var dt = new Date(parts[0] + "T12:00:00Z");
        whenBox.textContent = dt.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
        getJson("/api/tree/windows?product=" + encodeURIComponent(bq.get("p") || "")).then(function (a) {
          // (finding 24) The address's time is only a first guess: once the server has confirmed the order, a late
          // windows answer never writes over the verified time.
          if (verified) return;
          var days = (a.ok && a.body && a.body.days) || [];
          for (var i = 0; i < days.length; i++) for (var j = 0; j < days[i].frames.length; j++) {
            if (days[i].frames[j].id === frameId) whenBox.textContent = days[i].label + ", " + days[i].frames[j].label;
          }
        }).catch(function () {});
      }
      // (follow-up 16) Asked again every 15 seconds while the answer is "pending" or does not come (8 times, 2
      // minutes), and on "paid" the order number and delivery time shown are the server's, not the address's.
      // (finding 25) The token asked with: this tab's kept attempt, or else the one this page confirmed before (a
      // reload). After 8 checks with no clear answer, or on "none" or "freed", the page says so and offers to check
      // again; it never stays on "confirming" with nothing running.
      var keptAttempt = keptToken();
      var currentToken = function () { return keptToken() || (isToken(bookedStore("get")) ? bookedStore("get") : null); };
      var bookedToken = currentToken();
      var myGen = gen(); // (finding 30) the tab's order generation this page was opened under
      var checks = 0;
      var checking = false;
      var checkStatus = function () {
        // (finding 30) A new order began in this tab since: this copy stops checking and saves nothing.
        if (gen() !== myGen) { checking = false; showStatus("unverifiable"); return; }
        checks++;
        checking = true;
        postJson("/api/tree/status", "token=" + encodeURIComponent(bookedToken)).then(function (a) {
          var b = a.ok && a.body ? a.body : {};
          if (b.state === "paid" || b.state === "paid_no_place") {
            checking = false;
            verified = true;
            if (refBox && /^FY-[0-9A-Z]{6}$/.test(b.ref || "")) refBox.textContent = b.ref;
            if (whenBox && typeof b.when === "string" && b.when) whenBox.textContent = b.when;
            booked.setAttribute("data-verified", "true");
            showStatus(b.state);
            // (finding 30) Saved only if the tab is still on this order (no new order began since this page opened).
            // (finding 35) The paid mark and the confirmed order are saved and read back first; only then is the
            // attempt's token forgotten. If a save fails, the token stays, so the order page settles it again later.
            if (gen() === myGen) { if (rememberPaid(b.ref) && bookedSave(bookedToken)) forget(bookedToken); }
            return;
          }
          if (b.state === "none" || b.state === "freed") { checking = false; showStatus("none"); return; }
          if (checks < 8) setTimeout(checkStatus, 15000); else { checking = false; showStatus("unresolved"); }
        }).catch(function () {
          if (checks < 8) setTimeout(checkStatus, 15000); else { checking = false; showStatus("unresolved"); }
        });
      };
      againButtons.forEach(function (el) {
        el.addEventListener("click", function () {
          if (checking) return;
          // (finding 31) Only with the tab's current token, the one this page checks. No cooldown is needed: the button
          // shows only after a whole series of 8 checks 15 seconds apart has ended, and is hidden while one runs.
          if (!bookedToken || currentToken() !== bookedToken || gen() !== myGen) { showStatus("unverifiable"); return; }
          checks = 0;
          showStatus("pending");
          checkStatus();
        });
      });
      // (finding 31) No token at all (another tab, a shared link, storage lost): say so at once, with how to reach us.
      if (bookedToken) checkStatus(); else showStatus("unverifiable");
      return;
    }

    // 3. The order page. data-co="pay" may be on several parts (for example a <fieldset hidden disabled> of boxes under
    // the town, and another with the button after the note box); all of them are shown and hidden together.
    var pay = q('[data-co="pay"]');
    var picker = q('select[data-co="frame"]');
    var button = q('[data-co="pay-button"]');
    var form = q("[data-cz-form]") || (pay && pay.closest("form")) || q("form");
    var getOrder = root[config.order_fn || "czGetOrder"];
    if (!pay || !picker || !button || !form || typeof getOrder !== "function") return;
    // (r23, finding 85) The order callback belongs to the page builder's code: if it throws (or one of its fields
    // does), the page counts it as no order. Read once, as a copy of the four fields the page uses.
    function readOrder() {
      try {
        var o = getOrder();
        if (!o || typeof o !== "object") return null;
        return { product: o.product, addons: o.addons, stand: o.stand, total_cents: o.total_cents };
      } catch (e) {
        return null;
      }
    }

    // A pay part is hidden AND disabled outside pay mode, so its required boxes never stop the request form from
    // sending. A request part is hidden AND disabled in pay mode, so Enter in a box cannot send a request.
    // mode: true = paying (the pay parts), false = requesting (the request parts), "paid" = neither: a payment went
    // through, so only the line and "Start a new order" show (r15, the page chat's finding 1, the website chat's call).
    // In the paid state a request part that holds a message line stays on show, disabled, so the line can be read;
    // everything else in it (the confirm line, the send button) is hidden, and shown again when the mode changes.
    // (r16, finding 54) At every level down to the line: a wrapper that holds the line stays, its other children are
    // hidden, so a line wrapped together with the confirm line and the send button still shows alone.
    var PAID_HID = "data-co-paid-hidden";
    var modeNow = false; // (r16, finding 53) what the page shows now; it starts as the request form
    // (r19, the class behind findings 53, 56, 61 and 66 to 69) ONE owner of the page's controls and line. Every
    // operation that will end later takes the owner number when it starts: a pay-mode lookup, the "time just filled"
    // refresh, a payment start, a settle (on load, on a cache return, a retry, before a payment, a newer attempt's),
    // a "Start a new order" press. When it ends, it touches Pay, Send, the mode or the line only if it still holds the
    // number (and the tab's state still allows it: the kept token, the paid mark, a start's own checks); otherwise it
    // changes nothing on the screen, because the operation that took over draws the page. NOTES section 30 lists
    // every ending and its check. (Storage writes keep their own rules: findings 30, 35, 45 and 48.)
    var op = 0;
    var lookupOpen = false; // the current owner is a lookup that has not ended yet
    // (r20, finding 74) A takeover also cancels a scheduled retry: the new owner settles or decides itself, and an old
    // retry can no longer take the page back from it.
    function take(lookup) { op++; lookupOpen = !!lookup; stopRetry(); return op; }
    function setMode(mode) {
      modeNow = mode;
      var paying = mode === true, requesting = mode === false;
      qa('[data-co="pay"]').forEach(function (el) {
        el.hidden = !paying;
        if ("disabled" in el) el.disabled = !paying;
      });
      qa('[data-co="request"]').forEach(function (el) {
        var keepLine = mode === "paid" && !!el.querySelector('[data-co="message"]');
        el.hidden = !(requesting || keepLine);
        if ("disabled" in el) el.disabled = !requesting;
        qa2(el, "[" + PAID_HID + "]").forEach(function (c) { c.hidden = false; c.removeAttribute(PAID_HID); });
        if (keepLine) hideAllButLine(el);
      });
      say(said);
    }
    function qa2(el, sel) { return Array.prototype.slice.call(el.querySelectorAll(sel)); }
    function hideAllButLine(el) {
      Array.prototype.slice.call(el.children || []).forEach(function (c) {
        if (c.getAttribute("data-co") === "message") return;
        if (c.querySelector('[data-co="message"]')) { hideAllButLine(c); return; }
        if (!c.hidden) { c.hidden = true; c.setAttribute(PAID_HID, ""); }
      });
    }
    function newOrderButtons(show) {
      qa('[data-co="new-order"]').forEach(function (el) {
        el.hidden = !show;
        if (show && !el.textContent) el.textContent = w.new_order;
      });
    }
    // (r20, finding 74) Every screen the page settles on is drawn whole, by one of two helpers. show(): the mode, Pay
    // on and the busy mark off, the new-order button shown in the paid state only, and the line (kept when none is
    // given). working(): an operation is on its way: Pay off, the new-order button hidden, its line. So a takeover can
    // never inherit a disabled Pay or a stray new-order button from the screen it replaced.
    function show(mode, line) {
      busy = false; button.disabled = false;
      newOrderButtons(mode === "paid");
      setMode(mode);
      if (line !== undefined) say(line);
    }
    function working(line) {
      busy = true; button.disabled = true;
      newOrderButtons(false);
      say(line);
    }
    function showPaidState(ref) {
      show("paid", fillWords(w.paid_already, { ref: ref || "" }));
    }
    // (finding 40) "Start a new order" first settles the attempt this tab still keeps (a paid order whose paid mark
    // could not be saved at the time keeps its token) once more; an unclear answer changes nothing. Then the old marks
    // go, each checked: the confirmed order, a new generation, the paid mark, and the kept token last. (finding 45) The
    // token goes last because it may be the only lasting block (its paid mark may never have been saved): whichever
    // step fails, the paid mark or the token is still there, so paying stays off on this copy and on every reload
    // until a press finishes. A step that fails is not undone.
    // (finding 44) The press is tied to what the tab held when it was made (its generation, its kept token and its
    // start mark). If the settle's answer comes back after the tab moved on (another copy began a new order or a new
    // payment meanwhile), this press is stale: it changes nothing, and the copy only shows what the tab holds now.
    qa('[data-co="new-order"]').forEach(function (el) {
      el.addEventListener("click", function () {
        // (r20, finding 74) Only from the paid state with nothing on its way (the button shows only there, too).
        if (busy || modeNow !== "paid") return;
        var press = { gen: gen(), old: keptToken(), start: startMark("get") };
        if (!press.old) { finishNewOrder(press); return; }
        var mine = take();
        working(w.checking);
        settleHeld(press.old, function () { return pressCurrent(press); }).then(function (r) {
          if (mine !== op) return; // (r19, finding 69) a newer operation owns the page now
          if (!pressCurrent(press)) { showKept(); return; }
          if (r.kind === "uncertain") { newOrderFailed("uncertain"); return; } // nothing changed
          finishNewOrder(press);
        });
      });
    });
    function pressCurrent(press) {
      var k = keptToken();
      return gen() === press.gen && (k === press.old || k === null) && startMark("get") === press.start;
    }
    // (r15, the page chat's finding 10) A press that can't finish hides its button and shows the request form with
    // its line; the paid mark or the kept token is still there. A reload settles a kept token first: the paid state and
    // the button on "paid", the uncertain line and the request form with the server down, even with a paid mark stored
    // (r17, finding 59); with no token kept, the paid mark gives the paid state and the button.
    function newOrderFailed(line) { fallBack(line); }
    function finishNewOrder(press) {
      bookedStore("del");
      if (bookedStore("get") !== null) { newOrderFailed("storage_off"); return; }
      newGen();
      var after = gen();
      if (!after || after === press.gen) { newOrderFailed("storage_off"); return; }
      paidStore("del");
      if (paidStore("get") !== null) { newOrderFailed("storage_off"); return; }
      paidMem = null;
      if (press.old) {
        forget(press.old);
        if (keptToken() === press.old) { newOrderFailed("storage_off"); return; }
      }
      // The old payment is gone: the paid display stays, empty and working (Pay off, no new-order button), until the
      // lookup draws the page (r21: a busy lookup, through working(); see loadPayMode for the two kinds).
      working("");
      loadPayMode();
    }
    // (r19, finding 73) The sold-out note follows the latest availability the page accepted: shown on a sold-out
    // answer, hidden on any other pay-mode lookup answer (the only road to the pay step).
    function soldOut(show) {
      qa('[data-co="sold-out"]').forEach(function (el) { el.hidden = !show; });
    }
    function fallBack(line) {
      show(false, w[line] || w.fallback);
      if (line === "sold_out") soldOut(true);
    }
    function fillPicker(win) {
      var keep = picker.value;
      while (picker.firstChild) picker.removeChild(picker.firstChild);
      var first = doc.createElement("option");
      first.value = ""; first.textContent = w.pick_frame;
      picker.appendChild(first);
      frameGroups(win, w.full_label).forEach(function (g) {
        var og = doc.createElement("optgroup");
        og.label = g.label;
        g.options.forEach(function (o) {
          var op = doc.createElement("option");
          op.value = o.value; op.textContent = o.text; op.disabled = o.disabled;
          og.appendChild(op);
        });
        picker.appendChild(og);
      });
      var still = keep && picker.querySelector('option[value="' + keep + '"]:not([disabled])');
      picker.value = still ? keep : "";
    }
    // (r17, finding 57) An answer is used only if it has the shape the server sends: a catalog says "on" or "off", and
    // the windows carry a list of days, each with a list of times. Anything else (a 200 with {} from a wrong address,
    // say) counts as a failed lookup, so it can't pass for "ordering off" or "no open times". (r18, finding 62) Each
    // day is checked too: a day whose times are not a list (an object, say) would otherwise read as "nothing open".
    function goodCatalog(b) { return !!b && typeof b === "object" && (b.ordering === "on" || b.ordering === "off"); }
    // (r19, finding 70) And each time the page uses: an id it can send back, a label to show, and `open` as a real
    // true or false (the text "false" is not "open").
    var FRAME_ID = /^\d{4}-\d{2}-\d{2}\.[a-z0-9-]{1,20}$/;
    function goodFrame(f) {
      return !!f && typeof f === "object" && typeof f.id === "string" && FRAME_ID.test(f.id) &&
        typeof f.label === "string" && f.label !== "" && typeof f.open === "boolean";
    }
    function goodWindows(b) {
      if (!b || typeof b !== "object" || !Array.isArray(b.days)) return false;
      for (var i = 0; i < b.days.length; i++) {
        var d = b.days[i];
        if (!d || !Array.isArray(d.frames) || typeof d.label !== "string" || d.label === "") return false;
        for (var j = 0; j < d.frames.length; j++) if (!goodFrame(d.frames[j])) return false;
      }
      return true;
    }
    function loadWindows(product) {
      // (r22, finding 81) Building the address is part of starting the request: a product name that can't be put
      // in it (encodeURIComponent throws) fails the request, as a rejected promise, like a refused fetch.
      return Promise.resolve().then(function () {
        return getJson("/api/tree/windows?product=" + encodeURIComponent(product));
      }).then(function (a) {
        if (!a.ok || !goodWindows(a.body)) throw new Error("windows");
        return a.body;
      });
    }

    var order0 = readOrder() || {};
    var product = order0.product || config.product || "";
    // (finding 49) A pay-mode lookup's answer is applied only if the lookup still owns the page and nothing blocks
    // paying when it comes (no paid mark, no kept token). Two different endings otherwise (r21, finding 80; r22,
    // finding 83): a lookup that lost the page (a newer operation, a payment start among them, took it: r17, finding
    // 56) draws nothing; one that still owns it but finds a paid mark or a kept attempt draws that state instead.
    // Lookups run in one of two ways: busy (working(): Pay off, no new-order button; after a return, a new order, a
    // chained settle or showKept) or behind the usable request form with the pay parts hidden (the first load, and a
    // retry after an unclear answer that comes back freed).
    function loadPayMode() {
      // (r17, finding 56; r19) A payment start on its way decides the page: it takes the owner number, so a lookup that
      // ends during it no longer owns the page. (No caller starts a lookup while a start is on its way: Pay and the
      // new-order button are off, and a cache return then only marks the start restored.)
      var mine = take(true);
      // (r21, finding 80) Two different things: a lookup that lost the page (a newer operation draws it) returns
      // silently; one that still owns it but finds a paid mark or a kept attempt that appeared meanwhile draws that
      // state (showKept) before returning, so the page never stays blank and busy.
      function stillMine() {
        if (mine !== op) return false;
        lookupOpen = false;
        if (paidRef() !== null || keptToken() !== null) { showKept(); return false; }
        return true;
      }
      Promise.all([
        getJson("/api/tree/catalog").then(function (a) { if (!a.ok || !goodCatalog(a.body)) throw new Error("catalog"); return a.body; }),
        loadWindows(product)
      ]).then(function (both) {
        if (!stillMine()) return;
        if (both[0].ordering === "on" && both[1].sold_out === true) { fallBack("sold_out"); return; }
        soldOut(false); // (r19, finding 73) not sold out now
        if (both[0].ordering === "on" && !storageReliable()) { fallBack("storage_off"); return; }
        if (both[0].ordering !== "on" || !anyOpen(both[1])) { show(false); return; } // the request form, say nothing
        fillPicker(both[1]);
        show(true);
      }).catch(function () {
        // The server is not there. On a page that shows the request form already (a first load), it stays, as today.
        // (r16, finding 53) On a page that shows something else (the paid display after "Start a new order", or the
        // pay step), the request form and its line come back, under the same guards as an answer.
        if (!stillMine()) return;
        if (modeNow !== false) fallBack("fallback");
      });
    }
    // A settle that ends later, as an owned operation: its answer reaches afterSettle only while it still owns the page
    // (r19, finding 68: an old answer, uncertain or not, never redraws over a newer operation's screen).
    function settleOwned(token, then) {
      var mine = take();
      settleHeld(token).then(function (r) { if (mine === op) then(r); });
    }

    // What to do with a settled attempt. "freed": the page may offer paying again. "paid": it never does on this
    // load. "uncertain": the request form stays, the token is kept, and the page asks again a few times.
    var retries = 0;
    var retryTimer = null;
    function stopRetry() { if (retryTimer !== null) { clearTimeout(retryTimer); retryTimer = null; } }
    function afterSettle(r, fromPageshow, token) {
      // (finding 23) An answer belongs to the attempt it was asked about. If this tab now keeps a different (newer)
      // attempt, that one is settled before the page offers anything.
      var now = keptToken();
      if (r.kind !== "uncertain" && now && now !== token) {
        working(w.checking);
        settleOwned(now, function (r2) { afterSettle(r2, fromPageshow, now); });
        return;
      }
      if (r.kind !== "uncertain") stopRetry();
      if (r.kind === "freed") {
        // (follow-up 13) A payment this tab already made still wins: an old attempt freed later (an old payment
        // page's back link from the history) does not bring paying back; only the new-order button does.
        if (paidRef() !== null) { showPaidState(paidRef()); return; }
        // (r20) Pay stays off and the new-order button hidden until the lookup draws the page: every caller is in the
        // settle's working state or (a retry) on the request form, so only the line changes here.
        say(w.left);
        // (round 3b) Always the full pay-mode check: the page may be showing the request form after an earlier
        // "uncertain", and a cache return must bring the pay step back too, not only refill the picker.
        loadPayMode();
        return;
      }
      if (r.kind === "paid") { showPaidState(r.ref); return; }
      show(false, w.uncertain);
      // (r20) A retry is counted when it runs, not when it is planned: a takeover that cancels a planned retry (finding
      // 74) does not use up one of the three.
      if (retries < 3 && retryTimer === null) {
        retryTimer = setTimeout(function () {
          retryTimer = null;
          retries++;
          var t = keptToken();
          // (r19) The retry is an owned settle like the others (a start stops it first; nothing else runs while the
          // page shows "uncertain": no Pay, no new-order button).
          if (t) settleOwned(t, function (r2) { afterSettle(r2, false, t); });
        }, 20000);
      }
    }

    var busy = false;
    // (follow-up 14) An old payment page's back link (from the browser's history) while this tab keeps a newer
    // attempt: the newer one is settled and stays kept; the old one was settled before the newer one could start.
    var keptNow = stored("get");
    var oldLink = !!back.release && isToken(keptNow) && keptNow !== back.release;
    var first = oldLink ? keptNow : (back.release || toRelease({ backRelease: back.release, stored: keptNow }));
    // (round 3b) The payment page's own link carries the token: keep it (memory and this tab's storage) until the
    // server gives a clear answer, so an "uncertain" answer, a retry, a reload or a cache return can still settle it.
    if (back.release && !oldLink) remember(back.release);
    if (first) {
      working(w.checking);
      settleOwned(first, function (r) { afterSettle(r, false, first); });
    } else if (paidRef() !== null) {
      showPaidState(paidRef());
    } else {
      loadPayMode();
    }

    function box(name) {
      var el = form.querySelector('[name="' + name + '"]');
      return el ? el.value : "";
    }
    function field(name) {
      if (name === "town") return form.querySelector('[name="city"]');
      if (name === "frame") return picker;
      var co = q('[data-co="' + name + '"]');
      return co || form.querySelector('[name="' + name + '"]');
    }
    // The browser's back button can bring this page back from its cache after we sent the customer to pay. The button
    // stays off while the last attempt is settled; a new payment is possible only after "freed".
    root.addEventListener("pageshow", function (ev) {
      if (!ev.persisted) return;
      // (finding 37) A start still on its way when the page left: the button stays off until its answer is handled.
      if (startPending) { startPending.restored = true; say(w.checking); return; }
      onShow();
    });
    function onShow() {
      var token = keptToken(); // (finding 23) this tab's current attempt, not this copy's memory
      // (r19, finding 66) A cache return takes the page over: whatever this copy was waiting for (a lookup, the "time
      // just filled" refresh, a settle) no longer redraws it. A lookup it cut short is asked again.
      var wasLooking = lookupOpen || busy;
      take();
      if (!token) {
        if (paidRef() !== null) { showPaidState(paidRef()); return; }
        // (finding 30) The pay step may be off on this copy (it showed a payment that another copy has since closed
        // with "Start a new order"): bring it back. (r19) So does a lookup this return cut short. (r20) Meanwhile no
        // new-order button and no Pay: the lookup draws the page.
        if (pay.hidden || wasLooking) { working(""); loadPayMode(); return; }
        say(""); // the pay step as it was: nothing was on its way, so its controls are already right
        return;
      }
      working(w.checking);
      settleOwned(token, function (r) { afterSettle(r, true, token); });
    }
    // (finding 36) Closing an attempt the customer must not pay: the release is tried now and, while it is uncertain
    // (the company can't be asked), again every 20 seconds while this page is open, 3 more times. After that the
    // attempt stays held until the server's clean-up can settle it: from 35 minutes on, once the company answers
    // again (finding 43). (finding 41) It acts on this one token only: no callback, so closing an old attempt never
    // settles, releases or redraws anything for the attempt the tab keeps now.
    function closeAttempt(token, tries) {
      tries = tries || 0;
      settleHeld(token).then(function (r) {
        if (r.kind === "uncertain" && tries < 3) setTimeout(function () { closeAttempt(token, tries + 1); }, 20000);
      });
    }
    // (finding 41) After a stale start: this copy shows what the tab holds now, and settles nothing. A copy the
    // customer came back to from the cache meanwhile does what any return to the order page does (onShow: the tab's
    // kept attempt is settled, the round 2b rule), and only that.
    function afterStale(me) {
      if (me.restored) { onShow(); return; }
      showKept();
    }
    // What the tab holds now, shown without settling or changing anything (findings 41 and 44).
    function showKept() {
      if (paidRef() !== null) { showPaidState(paidRef()); return; }
      // (finding 48) A kept attempt blocks paying until it is settled (a reload or a return does that): the pay step
      // is not shown meanwhile.
      if (keptToken() !== null) { show(false, ""); return; }
      // (r20, finding 75) Nothing kept and nothing paid (another copy finished a new order, say): the pay step is
      // asked for again, as an owned lookup; until it answers, no Pay and no new-order button.
      working("");
      loadPayMode();
    }
    // (finding 37) A start still on its way: kept in this copy (startPending) and marked in the tab's storage
    // (fyl-tree-starting, a random id). When its answer comes, it is followed to the payment page only if it is still
    // the tab's current start: this copy was not restored from the cache meanwhile, no other start replaced the mark,
    // no attempt is kept, nothing is paid and no new order began. Otherwise the new attempt is closed, not paid.
    var START_KEY = "fyl-tree-starting";
    var startPending = null;
    function startMark(op, value) {
      try {
        var s = root.sessionStorage;
        if (!s) return null;
        if (op === "get") return s.getItem(START_KEY);
        if (op === "set") s.setItem(START_KEY, value); else s.removeItem(START_KEY);
      } catch (e) { /* blocked storage: paying is off anyway */ }
      return null;
    }
    function startPayment(order, boxes) {
      stopRetry();
      var mine = take();
      working(w.starting);
      var me = { id: "s" + Math.random().toString(36).slice(2), gen: gen(), restored: false };
      startPending = me;
      startMark("set", me.id);
      var done = function () { if (startPending === me) startPending = null; if (startMark("get") === me.id) startMark("del"); };
      // (r19, finding 67) Every outcome of a start is checked the same way, not only a successful one: the start must
      // still own the page and still be the tab's current start (this copy not restored meanwhile, the mark still its
      // own, nothing kept, nothing paid, no new order). A stale start closes any payment page it got and changes
      // nothing else; its owner shows what the tab holds now (a restored copy settles it, as any return does).
      var checked = false;
      var stale = function (next, a) {
        checked = true;
        var owner = mine === op;
        var current = owner && !me.restored && startMark("get") === me.id && keptToken() === null && paidRef() === null && gen() === me.gen;
        done();
        if (current) return false;
        if (next && next.kind === "go") closeAttempt(a.body.release); // (finding 37)
        if (owner) afterStale(me);
        return true;
      };
      // (r20, finding 76) A reply that can't be handled (it throws) ends the start like a failed one: checked by
      // stale() as every outcome is, then the fallback; startPending and the busy mark never stay set.
      // (r21, finding 79) The check runs once. A failure before it (no reply, or decide() throwing) is checked like
      // any outcome. A failure after the reply was accepted (drawing the field errors, or the move to the payment
      // page throwing after the token was kept) is not checked again (the start mark is already gone, so it would
      // look stale): its owner shows the recovery screen, the request form with the fallback line. A token it kept
      // stays kept, so paying waits until a reload or a return settles it.
      var recover = function () {
        if (mine !== op) return; // a newer operation owns the page
        if (paidRef() !== null) { showPaidState(paidRef()); return; }
        fallBack("fallback");
      };
      var failed = function () {
        if (checked) { recover(); return; }
        if (stale(null)) return;
        fallBack("fallback");
      };
      // (r23, finding 85) The body is built inside the handled chain: a throw while building it ends the start through
      // failed() (the stale check first, then the fallback), with its start mark cleared, like any failed start.
      Promise.resolve().then(function () { return postJson("/api/tree/order", buildBody(order, boxes, picker.value)); })
        .then(function (a) {
          try { reply(a); } catch (e) { failed(); }
        }, failed);
      function reply(a) {
          var next = decide(a.status, a.body, apiOrigin);
          if (stale(next, a)) return;
          if (next.kind === "go") {
            if (!remember(a.body.release)) {
              // (finding 29) The token did not stick: the customer is not sent to pay. (finding 36) The attempt's close
              // is tried now and retried while it is uncertain; the clean-up is the recovery after that.
              var lost = a.body.release;
              closeAttempt(lost);
              fallBack("storage_off");
              return;
            }
            root.location.assign(next.url);
            return;
          }
          if (next.kind === "fields") {
            next.fields.forEach(function (f) { var el = field(f); if (el) el.setAttribute("aria-invalid", "true"); });
            var firstBad = field(next.fields[0]); if (firstBad && firstBad.focus) firstBad.focus();
            show(true, fillWords(w.check, { fields: listLabels(next.fields, w.labels) }));
          } else if (next.kind === "frame_full") {
            // (r18, finding 61) Pay stays off until the times are read again, so no newer start can begin meanwhile, and
            // the refresh is a lookup like the others: it applies its answer only if it is still the newest lookup and
            // nothing blocks paying (no paid mark, no kept attempt); if one does, the copy shows what the tab holds.
            // (r19, finding 66) It takes the page over as a lookup, so a cache return meanwhile cuts it short.
            working(w.frame_full);
            var refresh = take(); // (r20) a cache return asks again for it through busy (Estrella: the flag may go)
            mine = refresh; // (r21, finding 79) the refresh carries the start's ownership: a throw after this recovers
            var owns = function () {
              if (refresh !== op) return false; // a newer operation draws the page
              lookupOpen = false;
              if (paidRef() !== null || keptToken() !== null) { showKept(); return false; }
              return true;
            };
            // (follow-up 15) If no time is open any more (the last one filled, or the 6 PM cutoff passed), the request
            // form comes back instead of a picker with nothing to pick.
            loadWindows(order.product).then(function (win) {
              if (!owns()) return;
              if (win.sold_out === true) { fallBack("sold_out"); return; }
              if (!anyOpen(win)) { fallBack("no_times"); return; }
              fillPicker(win);
              show(true);
            }).catch(function () { if (owns()) fallBack("fallback"); });
          } else {
            fallBack(next.say);
          }
      }
    }
    button.addEventListener("click", function () {
      if (busy || paidRef() !== null) return;
      qa("[aria-invalid]").forEach(function (el) { el.removeAttribute("aria-invalid"); });
      var order = readOrder();
      if (!order || order.total_cents == null) { say(w.pick_order); return; }
      if (!picker.value) { say(w.pick_frame); picker.focus(); return; }
      var need = [form.querySelector('[name="name"]'), form.querySelector('[name="phone"]'),
        q('[data-co="email"]'), q('[data-co="address1"]'), q('[data-co="zip"]')];
      for (var i = 0; i < need.length; i++) {
        if (need[i] && need[i].reportValidity && !need[i].reportValidity()) return;
      }
      var val = function (sel) { var el = q(sel); return el ? el.value : ""; };
      var boxes = {
        name: box("name"), phone: box("phone"), town: box("city"), notes: box("notes"), "company-website": box("company-website"),
        email: val('[data-co="email"]'), address1: val('[data-co="address1"]'), address2: val('[data-co="address2"]'), zip: val('[data-co="zip"]')
      };
      // (finding 4) An earlier attempt still kept in this tab is settled first; paying again only after "freed".
      var kept = keptToken();
      if (kept) {
        working(w.checking);
        settleOwned(kept, function (r) {
          if (r.kind === "freed" && !keptToken() && paidRef() === null) startPayment(order, boxes);
          else afterSettle(r, false, kept);
        });
        return;
      }
      startPayment(order, boxes);
    });
  }

  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", start);
  else start();
})(typeof window !== "undefined" ? window : globalThis);
