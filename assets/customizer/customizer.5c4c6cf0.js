/* Forever Young Lighting: the tree order page (/christmas-tree-delivery/order/).
   Loaded by that one page only, with `defer`. No library, nothing from another site.

   With this file blocked the page still reads right: the poster picture shows, the add-ons are
   a plain list with no tick boxes, the summary shows the tree, and the form sends a plain
   drop off. The advice lines for that case (.cz-nojs) show until this file starts, and it
   hides them by adding .cz--js. This file adds:

   1. The choices: add-on tick boxes, the stand (a pick-one while an add-on needs a stand
      choice, an optional tick box otherwise), the pick-one groups for what goes under and
      on the tree (round 7), the summary, the total and the one-line bar
   2. The tree picture: drag to turn, arrow keys, two buttons, picture layers. A frame is
      drawn only together with every layer that belongs on it; until then the picture that
      is up stays up. A layer's pictures are fetched only once it is picked. The turn label
      and buttons wait for a frame.
   3. The form: the `package` value, and the whole order written into the "notes" box
   4. PAY STEP PREVIEW COPY ONLY (preview-pay/, Fri 11/27): the two hooks of PAY-STEP-HOOKS.md for
      the checkout script (tree-checkout.js): window.czGetOrder(), which reads what is picked now
      and changes nothing, and a `cz:change` event on document after every redraw. Round 7's own
      script (out-r7/customizer.js) has neither and stays as it is.

   Every choice, rule and line of text comes from the JSON block the build puts in the page
   (#cz-data, made by build/customizer.py from trees.json). Nothing is hard-coded here, and
   this file never makes a price: every amount arrives as ready text. For the total it adds
   up the prices of what is picked and looks the sum up in the build's table of ready texts
   (`amounts`); a sum that is not in the table shows no total. */
(function () {
  "use strict";

  var root = document.querySelector("[data-cz]");
  var dataEl = document.getElementById("cz-data");
  if (!root || !dataEl) return;
  var cfg;
  try { cfg = JSON.parse(dataEl.textContent); } catch (e) { return; }

  var reduce = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  function $(sel) { return root.querySelector(sel); }
  function all(sel) { return [].slice.call(root.querySelectorAll(sel)); }
  function byId(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  /* -- 1. the choices ------------------------------------------------------------------- */
  var standPick = $("[data-cz-standpick]"), gateEl = $("[data-cz-gate]"),
      linesEl = $("[data-cz-lines]"), totalEl = $("[data-cz-total]"), totalV = $("[data-cz-total-v]"),
      barEl = $("[data-cz-bar]"), barText = $("[data-cz-bar-text]"), packageEl = $("[data-cz-package]"),
      clearedEls = all("[data-cz-cleared]"), addedEls = all("[data-cz-added]");
  var stands = cfg.stand.options, groups = cfg.groups || [];
  var wasForced = null;
  var shown = null;            // which line of the order list was changed last (to keep it in view)
  var ties = cfg.ties || [];   // each add-on that picks need: its ready "we added it" line and its note for the order list
  var shownAt = {};            // add-on id -> the group (its input name) whose pick ticked it: where the page says so
  var lastGroup = null;        // the group of the pick being handled right now
  var sayEl = $("[data-cz-say]"); // a line only screen readers get: the new total, or that a stand is needed
  var lastSaid = null;         // what that line last stood for (nothing is said for the first view)
  var auto = {};               // add-on box id -> true while the page ticked it for a pick (not the customer)
  var takenAt = null;          // where the page took add-ons back for a pick set to None: { input, text }
  // (Sun 11/29) What our decorations include at no price (the January visit to take them back): its one row for the
  // order list, and the boxes of our options that bring it.
  var inc = cfg.included || null;

  /* What is chosen right now. The inputs are the one record of it, so a browser that restores
     them (back button, reload) is read correctly. Which stand inputs count depends on whether
     a ticked add-on needs a stand choice: then the pick-one counts, otherwise the tick boxes. */
  function state() {
    var product = cfg.products[0];
    cfg.products.forEach(function (p) { var i = byId(p.dom); if (i && i.checked) product = p; });
    var added = cfg.addons.filter(function (a) { var i = byId(a.dom); return i && i.checked; });
    var forced = added.some(function (a) { return a.needs_stand_choice; });
    var stand = null;
    stands.forEach(function (o) {
      var i = byId(forced ? o.radio : o.box);
      if (i && i.checked) stand = o;
    });
    // One option or none from each group, in the groups' own order (the order they are drawn in).
    var picks = [];
    groups.forEach(function (g) {
      g.options.forEach(function (o) { var i = byId(o.dom); if (i && i.checked) picks.push({ group: g, option: o }); });
    });
    return { product: product, added: added, forced: forced, stand: stand, picks: picks, blocked: forced && !stand };
  }

  /* A group may need an add-on (we cannot dress a tree we leave at the door). A pick in such a
     group ticks that add-on; unticking the add-on takes those picks off again. The page says so
     in plain words beside the groups, with the add-on's price, before anyone picks. */
  function needsOf(g) { return g.needs_doms || []; }
  // (Sun 11/29) Whether one of our decorations is picked now (then the order list ends with what they include).
  function includedNow() {
    return !!inc && inc.ours.some(function (d) { var i = byId(d); return !!(i && i.checked); });
  }
  // (Sun 11/29) The groups whose tick box is ticked while their first step (ours or your own) is not chosen yet.
  function openGroups() { return groups.filter(function (g) { return g.pending; }); }
  function picked(g) { return g.options.some(function (o) { var i = byId(o.dom); return i && i.checked; }); }
  // Ticks every add-on a picked group needs. Gives back the ids of the boxes it ticked.
  function tickNeeded() {
    var ticked = [];
    groups.forEach(function (g) {
      if (!picked(g)) return;
      needsOf(g).forEach(function (dom) {
        var need = byId(dom);
        if (need && !need.checked) { need.checked = true; ticked.push(dom); }
      });
    });
    return ticked;
  }
  // An add-on the page ticked goes again once no pick needs it. One the customer ticked stays.
  // Gives back the ready sentence that says what came off, or null.
  function takeBack() {
    var off = [];
    ties.forEach(function (t) {
      if (!auto[t.dom]) return;
      if (groups.some(function (g) { return picked(g) && needsOf(g).indexOf(t.dom) >= 0; })) return;
      var i = byId(t.dom);
      delete auto[t.dom];
      if (i && i.checked) { i.checked = false; off.push(t.dom); }
    });
    return off.length ? (cfg.taken || {})[off.join(" ")] || null : null;
  }
  function clearedOf(dom) {
    var said = null;
    ties.forEach(function (t) { if (t.dom === dom) said = t.cleared; });
    return said;
  }
  function clearPicksOf(addonDom) {
    var took = false;
    groups.forEach(function (g) {
      if (needsOf(g).indexOf(addonDom) < 0) return;
      var none = byId(g.none);
      if (none && !none.checked) { none.checked = true; took = true; }
    });
    return took;
  }

  /* When the stand changes from tick box to pick-one or back, the choice goes with it:
     a stand we bring stays chosen; "my own stand" has no tick box, so it is dropped. */
  function carryStand(forced) {
    var from = null;
    stands.forEach(function (o) { var i = byId(forced ? o.box : o.radio); if (i && i.checked) from = o; });
    stands.forEach(function (o) {
      var i = byId(forced ? o.radio : o.box);
      if (i) i.checked = !!from && from.id === o.id;
    });
  }

  // The line sits under the row of the box that was picked (the boxes stand side by side in rows).
  function placeUnder(box, input) {
    var grid = box.parentNode, lab = input && input.parentNode;
    if (!grid || !lab || lab.parentNode !== grid) return;
    var labs = [], k;
    for (k = 0; k < grid.children.length; k++) if (grid.children[k] !== box) labs.push(grid.children[k]);
    var cols = 0;
    for (k = 0; k < labs.length; k++) if (labs[k].offsetTop === labs[0].offsetTop) cols++;
    var at = labs.indexOf(lab), last = labs[Math.min(labs.length - 1, at - (at % (cols || 1)) + (cols || 1) - 1)];
    if (last.nextSibling !== box) grid.insertBefore(box, last.nextSibling);
  }
  // The part of the screen nothing covers: under the header (and under the picture where it stays
  // in view), above the site's bottom bar where there is one.
  function openZone() {
    var bottom = window.innerHeight || document.documentElement.clientHeight, top = 0;
    [document.querySelector(".site-header"), barEl, $("[data-cz-stage]")].forEach(function (e) {
      if (!e || !e.getClientRects().length) return;
      var pos = window.getComputedStyle(e).position, r = e.getBoundingClientRect();
      if ((pos === "sticky" || pos === "fixed") && r.top < bottom / 2) top = Math.max(top, r.bottom);
    });
    var dock = document.querySelector(".dock");
    if (dock && dock.getClientRects().length) { var d = dock.getBoundingClientRect(); if (d.top > bottom / 2) bottom = d.top; }
    return { top: top, bottom: bottom };
  }
  // A line the page has just shown must be on the screen at that moment. The page is moved just far
  // enough, in one step, and only if the line is not already in view.
  function reveal(el) {
    var z = openZone(), r = el.getBoundingClientRect(), by = 0;
    if (r.bottom > z.bottom - 8) by = r.bottom - z.bottom + 8;
    else if (r.top < z.top + 8) by = r.top - z.top - 8;
    if (!by) return;
    try { window.scrollBy({ top: by, behavior: "instant" }); } catch (x) { window.scrollBy(0, by); }
  }
  function tieNote(dom, s) {
    var note = null;
    ties.forEach(function (t) {
      if (t.dom === dom && t.note && s.picks.some(function (p) { return needsOf(p.group).indexOf(dom) >= 0; })) note = t.note;
    });
    return note;
  }

  function line(label, value, price, sub, key) {
    var row = el("div", "cz-line"), dd = el("dd");
    if (key) row.setAttribute("data-cz-row", key);
    row.appendChild(el("dt", "", label));
    dd.appendChild(el("span", "cz-line__v", value));
    if (price) dd.appendChild(el("span", "cz-line__fee", price));
    if (sub) dd.appendChild(el("span", "cz-line__sub", sub));
    row.appendChild(dd);
    return row;
  }
  // The total: the prices of what is picked, added up in cents, looked up in the build's table of
  // ready texts. No total while a stand pick is still needed, while a price is missing, or for a
  // sum the build did not foresee.
  // (pay copy) The sum in cents, only when the build has its ready text: so the checkout script gets exactly
  // the total the page shows, or null while none shows.
  function centsOf(s) {
    if (s.blocked) return null;
    if (openGroups().length) return null;   // (Sun 11/29) a group's first choice still open: no total until it is chosen
    var parts = [s.product.price].concat(s.added.map(function (a) { return a.price; }));
    if (s.stand && s.stand.ours) parts.push(s.stand.price);
    s.picks.forEach(function (p) { parts.push(p.option.price); });
    var cents = 0;
    for (var k = 0; k < parts.length; k++) {
      if (typeof parts[k] !== "number") return null;
      cents += Math.round(parts[k] * 100);
    }
    return cfg.amounts[String(cents)] ? cents : null;
  }
  function totalOf(s) {
    var cents = centsOf(s);
    return cents === null ? null : cfg.amounts[String(cents)];
  }

  function renderSummary(s) {
    var total = totalOf(s);
    if (linesEl) {
      var frag = document.createDocumentFragment(), at = linesEl.scrollTop;
      frag.appendChild(line(cfg.text.tree_label, s.product.name, s.product.price_text, s.product.summary_text, "tree"));
      // An add-on that picks need says so in its line, for as long as such a pick stands.
      s.added.forEach(function (a) { frag.appendChild(line(cfg.text.addon_label, a.short, a.price_text, tieNote(a.dom, s), a.dom)); });
      if (s.stand) frag.appendChild(line(cfg.text.stand_label, s.stand.short, s.stand.price_text, null, "stand"));
      else if (s.blocked) {
        var need = line(cfg.text.stand_label, cfg.stand.needed_short, null, null, "stand");
        need.querySelector(".cz-line__v").className = "cz-line__v is-empty";
        frag.appendChild(need);
      }
      s.picks.forEach(function (p) { frag.appendChild(line(p.group.short, p.option.short, p.option.price_text, null, p.group.input)); });
      // (Sun 11/29) A group ticked with its first step still open asks for it here (there is no total until then);
      // then what our decorations include, in one short row at the bottom of the list.
      openGroups().forEach(function (g) {
        var ask = line(g.short, cfg.text.choose_first, null, null, g.input);
        ask.querySelector(".cz-line__v").className = "cz-line__v is-empty";
        frag.appendChild(ask);
      });
      if (includedNow()) frag.appendChild(line(inc.label, inc.short, inc.fee, null, "included"));
      linesEl.textContent = "";
      linesEl.appendChild(frag);
      // On a wide screen the order box stays in view and a long list scrolls inside it, between the
      // heading and the total. The list keeps its place, and the line just changed is brought into
      // view inside the list. A list that scrolls can be reached with the keyboard.
      linesEl.scrollTop = at;
      if (linesEl.scrollHeight > linesEl.clientHeight + 1) {
        linesEl.setAttribute("tabindex", "0");
        var rows = linesEl.children, row = null;
        for (var r = 0; r < rows.length; r++) if (shown && rows[r].getAttribute("data-cz-row") === shown) row = rows[r];
        if (row) {
          var box = linesEl.getBoundingClientRect(), rr = row.getBoundingClientRect();
          if (rr.top < box.top) linesEl.scrollTop -= box.top - rr.top;
          else if (rr.bottom > box.bottom) linesEl.scrollTop += rr.bottom - box.bottom;
        }
      } else linesEl.removeAttribute("tabindex");
    }
    if (totalEl && totalV) { totalV.textContent = total || ""; totalEl.hidden = !total; }
    // Said to a screen reader when it changes: the new total, or that a stand must be picked first.
    var said = s.blocked ? cfg.stand.needed_line : (total ? cfg.text.total_label + " " + total : "");
    if (sayEl && lastSaid !== null && said && said !== lastSaid) sayEl.textContent = said;
    lastSaid = said;
    // The bar is one line and cuts off on a phone, so a pick that is still needed leads it.
    if (barText) {
      var bits = [s.product.name].concat(s.added.map(function (a) { return a.short; }));
      if (s.stand) bits.push(s.stand.short);
      s.picks.forEach(function (p) { bits.push(p.option.short); });
      if (s.blocked) bits.unshift(cfg.stand.needed_short);
      else if (total) bits.unshift(total);
      if (!s.blocked && openGroups().length) bits.unshift(openGroups()[0].short + ": " + cfg.text.choose_first);
      barText.textContent = bits.join(" · ");
    }
  }

  var viewer = null;
  function render() {
    // A pick that needs an add-on never stands without it (also after the browser restores the inputs).
    var ticked = tickNeeded();
    ticked.forEach(function (dom) { auto[dom] = true; });
    if (lastGroup) ticked.forEach(function (dom) { shownAt[dom] = lastGroup.input; });
    var s = state();
    if (wasForced !== null && s.forced !== wasForced) { carryStand(s.forced); s = state(); }
    wasForced = s.forced;
    if (standPick) standPick.hidden = !s.forced;
    all("[data-cz-standbox-row]").forEach(function (r) { r.hidden = s.forced; });
    stands.forEach(function (o) { var i = byId(o.radio); if (i) i.required = s.forced; });
    root.classList.toggle("is-gated", s.blocked);
    if (gateEl) gateEl.hidden = !s.blocked;
    // The form's package value: the plain drop off, or the value of the last ticked add-on that has
    // one, or after those the value of the last group with a pick that has one.
    if (packageEl) {
      var value = cfg.package;
      s.added.forEach(function (a) { if (a.package) value = a.package; });
      s.picks.forEach(function (p) { if (p.group.package) value = p.group.package; });
      packageEl.value = value;
    }
    // Where a pick ticked an add-on, the page says so right under that pick, with the add-on's price,
    // for as long as the pick stands and the add-on stays ticked.
    ties.forEach(function (t) { var i = byId(t.dom); if (shownAt[t.dom] && !(i && i.checked)) delete shownAt[t.dom]; });
    groups.forEach(function (g, k) {
      var box = addedEls[k], mine = null;
      if (!box) return;
      s.picks.forEach(function (p) { if (p.group === g) mine = p; });
      // The last pick set back to None here: the page took back what it had added, and says so here.
      if (!mine && takenAt && takenAt.input === g.input) {
        box.textContent = takenAt.text;
        placeUnder(box, byId(g.none));
        box.hidden = false;
        reveal(box);
        return;
      }
      var said = mine ? ties.filter(function (t) { return shownAt[t.dom] === g.input; }) : [];
      if (!said.length) { box.hidden = true; return; }
      box.textContent = said.map(function (t) { return t.added; }).join(" ");
      placeUnder(box, byId(mine.option.dom));
      box.hidden = false;
      if (ticked.length && lastGroup === g) reveal(box);
    });
    renderSummary(s);
    if (viewer) {
      // Drawn in this order over the tree: the stand, the add-ons' layers, then the groups in their
      // own order (what is under the tree first, the topper last).
      var names = [];
      if (s.stand && s.stand.layer) names.push(s.stand.layer);
      s.added.forEach(function (a) { if (a.layer && names.indexOf(a.layer) < 0) names.push(a.layer); });
      s.picks.forEach(function (p) { if (p.option.layer && names.indexOf(p.option.layer) < 0) names.push(p.option.layer); });
      viewer.show(s.product, names);
    }
    // (pay copy) After every redraw: each change, and when the browser restores the page.
    try { document.dispatchEvent(new CustomEvent("cz:change")); } catch (x) {}
    return s;
  }

  /* -- 2. the tree picture --------------------------------------------------------------- */
  function Viewer(stage) {
    var poster = $("[data-cz-poster]"), canvas = $("[data-cz-canvas]"), hint = $("[data-cz-hint]"),
        turns = $("[data-cz-turns]");
    var ctx = canvas && canvas.getContext ? canvas.getContext("2d") : null;
    if (!stage || !poster || !ctx) return null;

    var packs = {}, base = null, layers = [], pos = 0, shown = -1, dirty = false, raf = 0,
        level = 0, touched = false, spin = 0, coast = 0, setId = null, drawn = false;
    var saver = !!(navigator.connection && navigator.connection.saveData);
    // How much to fetch. 0: nothing yet (the poster is already on the page). 1: the first pass,
    // every fourth frame. 2: every frame. A wide screen goes to 2 once the page has loaded; a
    // narrow one (a phone) stops at 1 until the visitor touches the picture, so nobody who only
    // reads the page pays for 36 frames they never see. A data-saver connection stays at 0
    // until that first touch.
    var wide = !!(window.matchMedia && window.matchMedia("(min-width: " + cfg.eager_from_px + "px)").matches);

    function pack(path, n) {
      if (!packs[path]) packs[path] = { path: path, n: n, imgs: [], ok: [], asked: [], todo: [], got: 0, busy: 0, pass: 0, hold: null };
      return packs[path];
    }
    function fetchNext(p) {
      if (p.busy >= 4) return;
      var i;
      do { if (!p.todo.length) return; i = p.todo.shift(); } while (p.asked[i]);   // never the same picture twice
      var im = new Image();
      p.asked[i] = true;
      p.busy++;
      im.decoding = "async";
      im.onload = function () {
        p.imgs[i] = im; p.ok[i] = true; p.got++; p.busy--;
        if (p.hold === i) p.hold = null;
        dirty = true; request();
        if (whole()) hintSpin();
        fetchNext(p);
      };
      im.onerror = function () { p.busy--; if (p.hold === i) p.hold = null; dirty = true; request(); fetchNext(p); };
      im.src = p.path + "f" + (i < 10 ? "0" : "") + i + ".webp";
    }
    // A layer that was just picked: its picture for the frame that is on show is fetched first, and
    // until it has arrived the picture that is up stays up. So picking an option never makes the
    // tree jump to another frame. (Before anything is fetched at all there is nothing to hold.)
    function first(p) {
      if (level < 1 || shown < 0 || p.ok[shown] || p.asked[shown]) return;
      p.hold = shown;
      p.todo.unshift(shown);
    }
    function holding() { return layers.some(function (l) { return l.hold !== null; }); }
    function start(p) {
      var i;
      if (level >= 1 && p.pass < 1) { p.pass = 1; for (i = 0; i < p.n; i += 4) p.todo.push(i); }
      if (level >= 2 && p.pass < 2) { p.pass = 2; for (i = 1; i < p.n; i++) if (i % 4) p.todo.push(i); }
      for (i = 0; i < 4; i++) fetchNext(p);
    }
    function raise(to) {
      if (to <= level) return;
      level = to;
      if (base) start(base);
      layers.forEach(start);
    }

    // A frame can be drawn only when its tree picture AND every layer that belongs on it have
    // arrived, so a picture is never shown half put together.
    // One exception: a layer whose files were all asked for and not one arrived is given up on,
    // so an add-on picture that cannot be fetched never freezes the tree. The tree is then drawn
    // without that layer.
    function dead(l) { return l.pass > 0 && !l.busy && !l.todo.length && l.got === 0; }
    function ready(i) {
      if (!base.ok[i]) return false;
      for (var k = 0; k < layers.length; k++) if (!layers[k].ok[i] && !dead(layers[k])) return false;
      return true;
    }
    function packsNow() { return base ? [base].concat(layers) : []; }
    function idle() { return packsNow().every(function (p) { return !p.busy && !p.todo.length; }); }
    function whole() { return !!base && packsNow().every(function (p) { return p.got === p.n; }); }
    function nearest(want) {
      var n = base.n;
      for (var d = 0; d <= n / 2; d++) {
        var a = (want + d) % n, b = (want - d + n) % n;
        if (ready(a)) return a;
        if (ready(b)) return b;
      }
      return -1;
    }
    // The "Drag to turn" label and the two turn buttons show only when the tree can turn: once a
    // frame has been drawn. Until then the poster is a still picture and nothing promises more.
    // One case shows them earlier: on a data-saver connection nothing is fetched until the first
    // touch, so they are the way to ask for the frames; if that touch brings no frame at all,
    // they go away again. The label goes for good at the first touch.
    function controls() {
      var on = drawn || (saver && !(touched && idle()));
      if (turns) turns.hidden = !on;
      if (hint) hint.hidden = !on || touched;
    }
    function paint() {
      raf = 0;
      if (!base) return;
      controls();
      var n = base.n, want = ((Math.round(pos) % n) + n) % n, i;
      // The first picture on the canvas is the very frame the poster shows, so nothing moves when
      // the canvas takes the poster's place. (If the visitor has already turned it, or that one
      // file never arrives, the nearest frame that is ready will do.)
      if ((canvas.hidden && !touched && !idle()) || holding()) i = ready(want) ? want : -1; else i = nearest(want);
      if (i < 0 || (i === shown && !dirty)) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(base.imgs[i], 0, 0, canvas.width, canvas.height);
      layers.forEach(function (l) { if (l.ok[i]) ctx.drawImage(l.imgs[i], 0, 0, canvas.width, canvas.height); });
      shown = i; dirty = false;
      canvas.setAttribute("data-cz-frame", i);
      if (canvas.hidden) { canvas.hidden = false; poster.style.visibility = "hidden"; }
      if (!drawn) { drawn = true; controls(); }
    }
    function request() { if (!raf) raf = window.requestAnimationFrame(paint); }

    /* Called on every change: the picture set and the size on the ruler for the chosen
       product, and the picture layers of what is added. The build has checked that every
       name in `names` is in the set. */
    function show(product, names) {
      var g = product.geo;
      stage.style.setProperty("--frame-ar", g.ar);
      stage.style.setProperty("--frame-ft", g.frame_ft);
      stage.style.setProperty("--below-ft", g.below_ft);
      stage.style.setProperty("--lo", g.lo);
      stage.style.setProperty("--hi", g.hi);
      if (product.set !== setId) {                   // nothing is loaded for a product until it is chosen
        var s = cfg.sets[product.set];
        setId = product.set;
        base = pack(s.path, s.frames);
        canvas.width = s.width; canvas.height = s.height;
        shown = -1; dirty = true; drawn = false;
        canvas.hidden = true; poster.style.visibility = "";
        if (poster.getAttribute("src") !== s.path + "poster.webp") poster.src = s.path + "poster.webp";
        start(base);
      }
      layers = names.map(function (nm) { var l = pack(base.path + nm + "/", base.n); first(l); start(l); return l; });
      dirty = true; request();
    }

    function touch() {
      touched = true;
      if (spin) { window.cancelAnimationFrame(spin); spin = 0; }
      if (coast) { window.cancelAnimationFrame(coast); coast = 0; }
      raise(2);
      controls();
    }
    function step(by) { pos = Math.round(pos) + by; request(); }

    // One slow turn, once, when every frame and layer has arrived, to show that the tree turns.
    // Only on a wide screen, where every frame was fetched anyway. Never for a visitor who asks for
    // reduced motion, and never after they have touched it.
    function hintSpin() {
      if (!cfg.hint_spin || !wide || reduce || touched || spin) return;
      var r = stage.getBoundingClientRect(), vh = window.innerHeight || document.documentElement.clientHeight;
      if (r.bottom < 0 || r.top > vh) return;
      var from = pos, t0 = 0, dur = 4200, n = base.n;
      function tick(t) {
        if (!t0) t0 = t;
        var k = Math.min(1, (t - t0) / dur);
        var e = k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
        pos = from + n * e;
        request();
        spin = k < 1 ? window.requestAnimationFrame(tick) : 0;
      }
      spin = window.requestAnimationFrame(tick);
    }

    // Drag. Up and down still scrolls the page (touch-action: pan-y); side to side turns the tree.
    var drag = null;
    function perFrame() { return Math.max(5, stage.clientWidth / 40); }
    stage.addEventListener("pointerdown", function (e) {
      if (e.button || (e.target.closest && e.target.closest("button"))) return;
      touch();
      drag = { id: e.pointerId, x: e.clientX, pos: pos, moved: false, lx: e.clientX, lt: e.timeStamp, v: 0 };
    });
    stage.addEventListener("pointermove", function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      var dx = e.clientX - drag.x;
      if (!drag.moved) {
        if (Math.abs(dx) < 4) return;
        drag.moved = true;
        try { stage.setPointerCapture(drag.id); } catch (err) {}
        stage.classList.add("is-dragging");
      }
      var dt = e.timeStamp - drag.lt;
      if (dt > 0) { drag.v = .7 * ((e.clientX - drag.lx) / perFrame() / dt) + .3 * drag.v; drag.lx = e.clientX; drag.lt = e.timeStamp; }
      pos = drag.pos + dx / perFrame();           // frames count up as the tree's near side moves right
      request();
    });
    function drop(e) {
      if (!drag || (e && e.pointerId !== drag.id)) return;
      var v = drag.moved && e && e.type === "pointerup" && e.timeStamp - drag.lt < 80 ? drag.v : 0;
      drag = null;
      stage.classList.remove("is-dragging");
      if (reduce || Math.abs(v) < .004) return;
      var last = 0;                               // let it run on a little and settle
      function glide(t) {
        var dt = last ? Math.min(40, t - last) : 16;
        last = t;
        pos += v * dt;
        v *= Math.pow(.995, dt);
        request();
        coast = Math.abs(v) > .002 ? window.requestAnimationFrame(glide) : 0;
      }
      coast = window.requestAnimationFrame(glide);
    }
    stage.addEventListener("pointerup", drop);
    stage.addEventListener("pointercancel", drop);

    stage.addEventListener("keydown", function (e) {
      if (e.target !== stage) return;
      var by = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
      if (!by && e.key !== "Home") return;
      e.preventDefault();
      touch();
      if (by) step(by); else { pos = 0; request(); }
    });

    // The two buttons: one press is one step; holding keeps turning.
    if (turns) {
      var hold = 0;
      var release = function () { if (hold) { window.clearInterval(hold); hold = 0; } };
      [].forEach.call(turns.querySelectorAll("[data-cz-turn]"), function (b) {
        var by = Number(b.getAttribute("data-cz-turn"));
        b.addEventListener("pointerdown", function (e) {
          if (e.button) return;
          touch(); step(by); release();
          hold = window.setInterval(function () { step(by); }, 90);
        });
        b.addEventListener("click", function (e) { if (e.detail === 0) { touch(); step(by); } });   // keyboard
        ["pointerup", "pointerleave", "pointercancel", "blur"].forEach(function (n) { b.addEventListener(n, release); });
      });
    }

    // Start fetching once the page itself has loaded: everything on a wide screen, the first
    // pass on a narrow one. On a data-saver connection, wait until the visitor touches the tree.
    if (!saver) {
      var go = function () { window.setTimeout(function () { raise(wide ? 2 : 1); }, 150); };
      if (document.readyState === "complete") go(); else window.addEventListener("load", go);
    }
    return { show: show };
  }

  /* -- 3. the form: the whole order goes out in its existing "notes" box ------------------- */
  // The form keeps the live tree form's field names (name, phone, city, package, notes, page).
  // So when it is sent, the order is written into "notes", above what the visitor typed. The
  // typed box is put back if they come back to this page.
  var form = $("[data-cz-form]"), notes = $('textarea[name="notes"]'), dayRow = $("[data-cz-day]"),
      day = dayRow ? dayRow.querySelector("input") : null, carry = null;
  function orderText(s) {
    var n = cfg.note, total = totalOf(s), out = [n.title];
    out.push(n.tree + ": " + s.product.name + " (" + s.product.summary_text + ")");
    if (s.added.length) s.added.forEach(function (a) { out.push(n.addons + ": " + a.short); });   // one line for each add-on
    else out.push(n.addons + ": " + n.none);
    // (Sun 11/29) What our decorations include, after the add-ons: its row's label, name and fee word.
    if (includedNow()) out.push(inc.label + ": " + inc.short + " (" + inc.fee + ")");
    out.push(n.stand + ": " + (s.stand ? s.stand.short : n.none));
    s.picks.forEach(function (p) { out.push(p.group.short + ": " + p.option.short); });   // one line for each option picked
    if (total) out.push(n.total + ": " + total);
    out.push(n.day + ": " + (day && day.value.trim() ? day.value.trim() : n.not_given));
    out.push(n.note + ": " + (notes && notes.value.trim() ? notes.value.trim() : n.none));
    return out.join("\n");
  }
  if (form) form.addEventListener("submit", function (e) {
    var s = render();
    if (s.blocked) { e.preventDefault(); if (gateEl && gateEl.scrollIntoView) gateEl.scrollIntoView({ block: "center" }); return; }
    // (Sun 11/29) A group ticked with its first choice still open: nothing is sent half chosen; the page goes to it.
    var open = openGroups()[0], openAt = open && byId(open.ask.more);
    if (open) { e.preventDefault(); if (openAt && openAt.scrollIntoView) openAt.scrollIntoView({ block: "center" }); return; }
    if (!notes) return;
    if (!carry) { carry = document.createElement("input"); carry.type = "hidden"; form.appendChild(carry); }
    carry.value = orderText(s);
    carry.name = "notes";
    notes.removeAttribute("name");
  });
  window.addEventListener("pageshow", function () {
    if (carry) carry.removeAttribute("name");
    if (notes) notes.name = "notes";
    wasForced = null;
    render();
  });

  /* -- 4. (pay copy) what is picked now, for the checkout script (PAY-STEP-HOOKS.md) ---------- */
  // { product, addons, stand, total_cents }: the product id; the ticked add-on ids in the block's order, then each
  // group pick's option id in the groups' order; the stand's id (own, basic) or ""; the total the page shows, in
  // cents, or null while none shows. It reads the same boxes the page reads and changes nothing.
  window.czGetOrder = function () {
    var s = state();
    return {
      product: s.product.id,
      addons: s.added.map(function (a) { return a.id; }).concat(s.picks.map(function (p) { return p.option.id; })),
      stand: s.stand ? s.stand.id : "",
      total_cents: centsOf(s)
    };
  };

  /* -- wire up ---------------------------------------------------------------------------- */
  root.classList.add("cz--js");
  if (dayRow) dayRow.hidden = false;
  viewer = Viewer($("[data-cz-stage]"));
  root.addEventListener("change", function (e) {
    var t = e.target;
    if (!t || (t.type !== "radio" && t.type !== "checkbox")) return;
    // (Sun 11/29) A group's tick box and steps are not picks themselves: they check one of the group's own radios
    // and send its change (section 5 below).
    if (t.hasAttribute("data-cz-ui")) return;
    // The stand tick boxes are a pick-at-most-one: ticking one unticks the others.
    if (t.checked && t.hasAttribute("data-cz-standbox")) {
      all("[data-cz-standbox]").forEach(function (i) { if (i !== t) i.checked = false; });
    }
    shown = t.hasAttribute("data-cz-addon") ? t.id : (t.name && t.name.indexOf("cz-pick-") === 0 ? t.name : "stand");
    // An add-on the customer ticks or unticks is the customer's own choice from then on.
    if (t.hasAttribute("data-cz-addon")) delete auto[t.id];
    // An add-on unticked: the picks that need it come off with it. Then any add-on the page ticked
    // that no pick needs now comes off too. The page says so where the click was.
    var took = !t.checked && t.hasAttribute("data-cz-addon") && clearPicksOf(t.id);
    var back = takeBack();
    takenAt = back && !took && t.name ? { input: t.name, text: back } : null;
    clearedEls.forEach(function (e) {
      var here = took && e.getAttribute("data-cz-cleared") === t.id;
      if (here) e.textContent = (clearedOf(t.id) || e.textContent) + (back ? " " + back : "");
      e.hidden = !here;
    });
    lastGroup = null;
    groups.forEach(function (g) { if (t.name === g.input) lastGroup = g; });
    render();
    lastGroup = null;
    takenAt = null;
    clearedEls.forEach(function (e) { if (!e.hidden) reveal(e); });
  });
  // On a narrow screen the picture stays in view over the choices. A box reached with the keyboard
  // must not be left under it: the page is moved just far enough to show the box.
  root.addEventListener("focusin", function (e) {
    var t = e.target, st = $("[data-cz-stage]");
    if (!t || !st || !t.matches || !t.matches(".cz-opt input")) return;
    try { if (!t.matches(":focus-visible")) return; } catch (x) { return; }
    if (window.getComputedStyle(st).position !== "sticky") return;
    var box = t.parentNode.getBoundingClientRect(), s = st.getBoundingClientRect();
    if (box.top < s.bottom + 8 && box.bottom > 0) window.scrollBy(0, box.top - s.bottom - 8);
  });
  var go = $("[data-cz-go]");
  if (go) go.hidden = false;
  if (barEl) barEl.hidden = false;

  // The sticky parts sit just under the site header, whatever its height is today.
  var head = document.querySelector(".site-header__inner");
  // On a narrow screen the picture sits right under the order bar, so the bar's height is measured too.
  function measure() {
    if (head) root.style.setProperty("--cz-top", (head.offsetHeight + 3) + "px");
    if (barEl && barEl.offsetHeight) root.style.setProperty("--cz-bar", barEl.offsetHeight + "px");
  }
  measure();
  window.addEventListener("resize", measure);

  render();

  /* -- 5. (Sun 11/29, Liz's list) a group that starts with one tick box ------------------------
     Lights, garland and ornaments: one tick box first; ticked, its choices open under it (ours or
     the customer's own, how many, the colors). The group's own radios (None and every option) stay
     the one record of the pick, out of sight. The tick box and the steps only choose among them:
     each choice checks one radio and sends its change, as a click on it would. After every redraw
     they are set again from the radios, so a pick the page takes off (setup unticked) or the
     browser restores shows the same here. */
  var askGroups = groups.filter(function (g) { return g.ask; });
  function pickOf(g) {
    var p = null;
    g.options.forEach(function (o) { var i = byId(o.dom); if (i && i.checked) p = o; });
    return p;
  }
  function isOwn(o) { return !!(o && o.facets && o.facets.whose === "own"); }
  function optionOf(g, test) {
    var hit = null;
    g.options.forEach(function (o) { if (!hit && test(o)) hit = o; });
    return hit;
  }
  // One of ours with this size and look (either may be left open).
  function ours(g, size, look) {
    return optionOf(g, function (o) {
      return !isOwn(o) && (size === undefined || o.facets.size === size) && (look === undefined || o.facets.look === look);
    });
  }
  function choose(g, o) {
    var i = byId(o ? o.dom : g.none);
    if (!i || i.checked) { askSync(); return; }
    i.checked = true;
    i.dispatchEvent(new Event("change", { bubbles: true }));
  }
  // (Sun 11/29 evening) A group whose first step is ours or your own (lights, ornaments).
  function hasWhose(g) { return g.steps.some(function (st) { return st.key === "whose"; }); }
  root.addEventListener("change", function (e) {
    var t = e.target, kind = t && t.getAttribute ? t.getAttribute("data-cz-ui") : null, g = null;
    if (!kind) return;
    askGroups.forEach(function (x) {
      if (t.id === x.ask.box || x.steps.some(function (st) { return st.input === t.name; })) g = x;
    });
    if (!g) return;
    var now = pickOf(g);
    var base = (now && !isOwn(now) ? now : null) || g.lastOurs || optionOf(g, function (o) { return o.id === g.ask.start; });
    var to;
    if (kind === "ask" && hasWhose(g)) {
      // (Sun 11/29 evening, Liz: "the add lights option still shows all of them") Ticked, only ours or your own opens,
      // with nothing picked yet: the colors (and how many) open once ours is chosen. Unticked, any pick comes off.
      g.pending = !!t.checked;
      if (t.checked || !now) { render(); return; }
      to = null;
    }
    else if (kind === "ask") to = t.checked ? (g.memo || optionOf(g, function (o) { return o.id === g.ask.start; })) : null;
    else if (kind === "whose") { g.pending = false; to = t.value === "own" ? optionOf(g, isOwn) : base; }
    else if (kind === "size") to = ours(g, t.value, base.facets.look) || ours(g, t.value);
    else to = ours(g, base.facets.size, t.value) || ours(g, undefined, t.value);
    choose(g, to);
  });
  // (Sun 11/29 evening) Setup unticked takes every pick off; a group still waiting for its first choice shuts too.
  root.addEventListener("change", function (e) {
    var t = e.target, shut = false;
    if (!t || !t.hasAttribute || !t.hasAttribute("data-cz-addon") || t.checked) return;
    askGroups.forEach(function (g) { if (g.pending && needsOf(g).indexOf(t.id) >= 0) { g.pending = false; shut = true; } });
    if (shut) render();
  });
  function askSync() {
    askGroups.forEach(function (g) {
      var p = pickOf(g), box = byId(g.ask.box), more = byId(g.ask.more);
      if (p) { g.memo = p; if (!isOwn(p)) g.lastOurs = p; g.pending = false; }
      var open = !!p || !!g.pending;
      if (box) { box.checked = open; box.setAttribute("aria-expanded", open ? "true" : "false"); }
      if (more) more.hidden = !open;
      var f = g.pending ? {} : (p || g.memo || {}).facets || {};
      g.steps.forEach(function (st) {
        var el = byId(st.dom);
        if (el) el.hidden = !!(st.when && f.whose !== st.when);
        all('input[name="' + st.input + '"]').forEach(function (i) { i.checked = f[st.key] !== undefined && i.value === f[st.key]; });
      });
    });
  }
  document.addEventListener("cz:change", askSync);
  askSync();

  /* -- 6. (Mon 11/30, Liz: "add a just deliver option to it as well please 0 dolla") Just deliver -------------------
     One more tick box beside setup and the stand, at $0: no setup, no stand. Ticked, it takes every add-on and a stand
     we bring off; unticking setup takes the decorations off as always, and their line shows under this box. Setup, a
     stand of ours, a decoration, or a tick box waiting for ours or your own takes it off again. It is the page's own:
     nothing is sent for it, and the order the checkout reads is then the tree alone, as with nothing ticked. */
  var just = $("[data-cz-just]"), justSaid = $('[data-cz-cleared="cz-just"]'), justBusy = false;
  if (just) {
    just.addEventListener("change", function (e) {
      e.stopPropagation();                 // everything for this box happens here
      if (justSaid) justSaid.hidden = true;
      if (!just.checked) { render(); return; }
      var had = state().picks.length;
      justBusy = true;
      try {
        all("[data-cz-addon]").forEach(function (a) {
          if (a.checked) { a.checked = false; a.dispatchEvent(new Event("change", { bubbles: true })); }
        });
        all("[data-cz-standbox]").forEach(function (b) {
          if (b.checked) { b.checked = false; b.dispatchEvent(new Event("change", { bubbles: true })); }
        });
        askGroups.forEach(function (g) { g.pending = false; });
      } finally { justBusy = false; }
      clearedEls.forEach(function (x) { x.hidden = true; });
      render();
      var said = ties.map(function (t) { return t.cleared; }).filter(Boolean)[0];
      if (justSaid && had && said) {
        justSaid.textContent = said;
        justSaid.hidden = false;
        reveal(justSaid);
      }
    });
    document.addEventListener("cz:change", function () {
      if (justBusy || !just.checked) return;
      var s = state();
      if (s.added.length || (s.stand && s.stand.ours) || s.picks.length || openGroups().length) just.checked = false;
    });
  }
})();
