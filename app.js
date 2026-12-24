/* Aayul purchase and payments, local edition. One file, no server. Data saves itself in this browser on every change,
   and can be written to / read from a backup file for sharing. */
(function () {
  let db = null;
  const $ = (s, el = document) => el.querySelector(s);
  const h = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const inr = (n) => (n === null || n === undefined || n === "" || isNaN(Number(n))) ? "" : Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });
  const dmy = (d) => d ? new Date(d + (d.length === 10 ? "T00:00:00" : "")).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" }) : "";
  const mlabel = (ym) => ym ? new Date(ym + "-01T00:00:00").toLocaleDateString("en-GB", { month: "short", year: "2-digit" }) : "";
  const today = () => new Date().toISOString().slice(0, 10);
  const nid = () => db.nextId++;
  const vendor = (id) => db.vendors.find(v => v.id === Number(id));
  const po = (id) => db.pos.find(p => p.id === Number(id));
  const poRate = (p) => (p.gstRate === undefined || p.gstRate === "" ? 5 : Number(p.gstRate));
  const reqGst = (r) => (r.gst === undefined || r.gst === "" ? 5 : Number(r.gst));
  const estValue = (r) => Math.round(net(r, chosen(r)) * (1 + reqGst(r) / 100) * 100) / 100;
  const nextPoNo = () => { const ps = db.pos.map(x => x.poNo).filter(Boolean).sort(); if (!ps.length) return ""; const m = ps[ps.length - 1].match(/^(.*?)(\d+)$/); return m ? m[1] + String(Number(m[2]) + 1).padStart(m[2].length, "0") : ""; };
  const poDue = (p) => Math.max(0, poValue(p) - paidOnPo(p.id));
  const poHeld = (p) => Math.max(0, paidOnPo(p.id) - poValue(p));
  const heldTotal = () => Math.round(db.pos.reduce((s, p) => s + poHeld(p), 0) * 100) / 100;
  const poValue = (p) => { if (!p) return 0; const all = db.requests.filter(r => r.poId === p.id); if (!all.length) return Number(p.value || 0); return Math.round(all.filter(r => r.status !== "Cancelled").reduce((s, r) => { const g = (r.gst === undefined || r.gst === "") ? poRate(p) : Number(r.gst); return s + net(r, chosen(r)) * (1 + g / 100); }, 0) * 100) / 100; };
  const cat = (sub) => (db.subcategories.find(s => s.name === sub) || {}).category || "";
  const net = (r, q) => q && q.list !== "" && q.list !== null ? Math.round(Number(r.qty) * Number(q.list) * (1 - Number(q.disc || 0) / 100) * 100) / 100 : 0;
  const chosen = (r) => r.quotes[r.chosen] || null;
  const paidOnPo = (id) => db.paymentsOut.filter(p => p.poId === id).reduce((s, p) => s + Number(p.amount), 0);

  // ---------- cloud storage (Supabase): one JSON document, saved with a version check
  const sb = window.supabase.createClient(window.SB_URL, window.SB_KEY);
  let version = 0, me = null, polling = null;
  const canWrite = () => !!me && ["doctor", "eir", "accountant", "analyst", "admin", "ca"].includes(me.role);
  const isAdmin = () => !!me && me.role === "admin";
  const who = () => (me && (me.full_name || me.username)) || "unknown";
  async function fetchState() {
    const { data, error } = await sb.from("app_state").select("data,version").eq("id", 1).single();
    if (error) throw error;
    db = data.data; version = data.version;
    db.scheduled = db.scheduled || []; db.audit = db.audit || []; db.credits = db.credits || []; db.inventory = db.inventory || []; db.reimb = db.reimb || [];
  }
  async function save(what) {
    if (what) db.audit.unshift({ at: new Date().toISOString(), who: who(), what });
    if (db.audit.length > 2000) db.audit.length = 2000;
    $("#saved").textContent = "saving…";
    const { data: v, error } = await sb.rpc("save_state", { expected_version: version, new_data: db });
    if (error) { $("#saved").textContent = "not saved"; alert("Could not save: " + error.message); await fetchState(); route(); return false; }
    if (v === -1) { $("#saved").textContent = "not saved"; alert("Someone else saved a change a moment ago. The page has been refreshed; please redo your last change."); await fetchState(); route(); return false; }
    version = v; $("#saved").textContent = "saved " + new Date().toLocaleTimeString("en-GB"); return true;
  }
  async function pollVersion() {
    if ($("#modal").classList.contains("open")) return;
    const { data } = await sb.from("app_state").select("version").eq("id", 1).single();
    if (data && data.version !== version) { await fetchState(); route(); }
  }
  function download(name, blob) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
  function backup() { download(`Aayul-backup-${today()}.json`, new Blob([JSON.stringify(db, null, 1)], { type: "application/json" })); }
  function restore(file) {
    const rd = new FileReader();
    rd.onload = async () => { try { const d = JSON.parse(rd.result); if (!d.requests || !d.pos) throw 0; d.audit = db.audit; db = d; await save("Restored from backup " + file.name); route(); } catch { alert("That is not an Aayul backup file."); } };
    rd.readAsText(file);
  }

  // ---------- sign in
  const toEmail = (u) => u.trim().toLowerCase().replace(/\s+/g, "") + "@aayul.local";
  async function signIn(username, password) {
    const { error } = await sb.auth.signInWithPassword({ email: toEmail(username), password });
    return error ? "Wrong username or password." : "";
  }
  async function loadMe() {
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return false;
    const { data } = await sb.from("profiles").select("id,username,full_name,role").eq("id", user.id).single();
    me = data; return !!me;
  }
  function showLogin(msg) {
    $(".shell").style.display = "none";
    const el = $("#login"); el.style.display = "flex";
    $("#login .err").textContent = msg || "";
  }
  async function boot() {
    try { if (!(await loadMe())) return showLogin(""); } catch { return showLogin("Could not reach the server. Check the internet connection."); }
    $("#login").style.display = "none"; $(".shell").style.display = "";
    try { await fetchState(); } catch (e) { return showLogin("Signed in, but could not load data: " + (e.message || e)); }
    route(); $("#saved").textContent = "connected";
    clearInterval(polling); polling = setInterval(pollVersion, 15000);
  }
  window.doLogin = async (e) => {
    e.preventDefault(); const f = e.target; f.querySelector("button").disabled = true;
    const err = await signIn(f.username.value, f.password.value);
    f.querySelector("button").disabled = false;
    if (err) { $("#login .err").textContent = err; return; }
    f.password.value = ""; await boot();
  };
  window.doLogout = async () => { await sb.auth.signOut(); me = null; clearInterval(polling); showLogin(""); };
  window.changePassword = async () => {
    const p1 = prompt("New password (at least 8 characters):"); if (p1 === null) return;
    if (p1.length < 8) return alert("At least 8 characters.");
    const { error } = await sb.auth.updateUser({ password: p1 });
    alert(error ? "Could not change password: " + error.message : "Password changed.");
  };
  // ---------- modal
  function modal(title, bodyHtml, onSave, wide) {
    const m = $("#modal"); m.classList.add("open"); m.classList.toggle("wide", !!wide);
    $("#modal .title").textContent = title; $("#modal form").innerHTML = bodyHtml;
    $("#modal form").onsubmit = (e) => { e.preventDefault(); const fd = new FormData(e.target); if (onSave(fd, e.target) !== false) close(); };
    const f = $("#modal form input:not([type=hidden]),#modal form select"); if (f) f.focus();
  }
  function close() { $("#modal").classList.remove("open"); }
  const sel = (name, opts, val, extra = "") => `<select name="${name}" ${extra}>${opts.map(o => `<option value="${h(o.v)}" ${String(o.v) === String(val) ? "selected" : ""}>${h(o.l)}</option>`).join("")}</select>`;
  const lab = (l, inner, cls = "") => `<label class="${cls}"><span>${l}</span>${inner}</label>`;
  const inp = (name, val, extra = "") => `<input name="${name}" value="${h(val ?? "")}" ${extra}>`;
  const monthOpts = () => { const o = []; const d = new Date(2026, 11, 1); for (let i = 0; i < 30; i++) { const x = new Date(d.getFullYear(), d.getMonth() + i, 1); const v = `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}`; o.push({ v, l: mlabel(v) }); } return o; };
  const vendorOpts = () => [{ v: "", l: "pick vendor" }, ...db.vendors.map(v => ({ v: v.id, l: v.name }))];
  const poOpts = (none = "none") => [{ v: "", l: none }, ...db.pos.map(p => ({ v: p.id, l: p.poNo }))];

  // ---------- pages
  const pages = {};
  // search box: re-renders the page with q.s; keeps the cursor in the box after each keystroke
  const sbox = (page, q, ph) => { if ((q.s || "").trim()) setTimeout(() => { const i = document.getElementById("rq"); if (i && document.activeElement !== i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 0);
    const keep = Object.entries(q).filter(([k]) => k !== "s").map(([k, v]) => `${k}:'${h(v)}'`).join(",");
    return `<input id="rq" type="search" value="${h(q.s || "")}" placeholder="${ph}" oninput="go('${page}',{${keep}${keep ? "," : ""}s:this.value})" style="width:220px">`; };
  const hits = (term, ...vals) => vals.some(v => String(v ?? "").toLowerCase().includes(term));
  pages.requests = (q) => {
    const months = [...new Set(db.requests.map(r => r.forMonth))].sort();
    const month = q.m || months[months.length - 1] || "2026-12";
    const term = (q.s || "").trim().toLowerCase();
    const hit = (r) => { const p = po(r.poId); return hits(term, r.item, r.reqNo, r.subcat, p && p.poNo, ...r.quotes.map(x => x.brand)); };
    const fil = q.v || "";
    const pass = (r) => fil === "active" ? r.status === "Active" : fil === "cancelled" ? r.status === "Cancelled" : fil === "onpo" ? !!r.poId : true;
    const rows = db.requests.filter(r => (term ? hit(r) : r.forMonth === month) && pass(r)).sort((a, b) => a.reqNo.localeCompare(b.reqNo));
    const active = rows.filter(r => r.status === "Active");
    const sumNet = active.reduce((s, r) => s + net(r, chosen(r)), 0);
    // group items under their PO: groups keep the order of their first item; items without a PO stand alone
    const groups = []; const byPo = {};
    rows.forEach(r => { if (r.poId && byPo[r.poId]) byPo[r.poId].push(r); else { const g = [r]; if (r.poId) byPo[r.poId] = g; groups.push(g); } });
    const poTotal = groups.reduce((s, g) => s + poValue(po(g[0].poId)), 0);
    const w = canWrite();
    const itemCells = (r) => { const c = chosen(r); return `<td class="actions">${w ? `<button onclick="editRequest(${r.id})">Edit</button>${r.status === "Active" ? `<button onclick="setStatus(${r.id},'Cancelled')">Cancel</button>` : `<button onclick="setStatus(${r.id},'Active')">Reactivate</button>`}` : ""}</td>
      <td>${h(r.reqNo)}</td><td><span class="tag ${r.status.replace(" ", "")}">${r.status}</span></td><td>${h(r.subcat)}</td><td>${h(r.item)}</td><td class="n">${inr(r.qty)}</td>
      <td>${r.purpose ? h(r.purpose) : '<span class="note">missing</span>'}</td>
      <td>${r.quotes.map((x, i) => `<div ${i === r.chosen ? 'style="font-weight:bold"' : ""}>${i + 1}. ${h((vendor(x.vendorId) || {}).name)} · ${h(x.brand)} · ₹${inr(x.list)} · ${Number(x.disc || 0)}% · ₹${inr(net(r, x))}</div>`).join("")}</td>
      <td>${c ? h((vendor(c.vendorId) || {}).name) + '<br><span class="note">' + h(c.brand) + "</span>" : ""}</td>
      <td class="n">${inr(net(r, c))}</td><td>${dmy(r.receivedOn)}</td>`; };
    const poCells = (g) => { const p = po(g[0].poId); const rs = g.length > 1 ? ` rowspan="${g.length}"` : ""; return `<td class="po"${rs}>${p ? `<a href="#" class="polink" onclick="printPo(${p.id});return false" title="Open the purchase order document">${h(p.poNo)}</a>` : ""}</td><td class="po"${rs}>${p ? dmy(p.date) : ""}</td><td class="po n"${rs}>${p ? inr(poValue(p)) : ""}</td>`; };
    const viewSel = `<select onchange="go('requests',this.value==='po'?{v:'po'}:{m:'${month}',v:this.value})"><option value=""${fil === "" ? " selected" : ""}>All items</option><option value="active"${fil === "active" ? " selected" : ""}>Active only</option><option value="cancelled"${fil === "cancelled" ? " selected" : ""}>Cancelled</option><option value="po"${fil === "po" ? " selected" : ""}>Awaiting PO</option><option value="onpo"${fil === "onpo" ? " selected" : ""}>On a PO</option></select>`;
    if (q.v === "po") {
      const wait = db.requests.filter(r => r.status === "Active" && !r.poId && (!term || hit(r))).sort((a, b) => a.reqNo.localeCompare(b.reqNo));
      const tot = Math.round(wait.reduce((s, r) => s + estValue(r), 0) * 100) / 100;
      const noPrice = wait.filter(r => { const c = chosen(r); return !c || c.list === "" || c.list === undefined; }).length;
      return `<h1>Requests · awaiting PO</h1>
    <div class="bar">
      ${viewSel}
      ${sbox("requests", { v: "po", s: q.s }, "Search item or vendor")}
      <span class="note">${wait.length} items awaiting a PO · ₹${inr(tot)} incl GST${noPrice ? ` · ${noPrice} without a price` : ""}</span>
      ${w ? `<button class="primary" onclick="editRequest(null,'${month}')">+ New request</button>` : ""}
    </div>
    <table><thead><tr><th></th><th>Req no</th><th>Sub-category</th><th>Item</th><th class="n">Qty</th><th>Chosen vendor</th><th class="n">Est. rate</th><th class="n">GST</th><th class="n">Est. value</th><th>Status</th></tr></thead>
    <tbody>${wait.map(r => { const c = chosen(r) || {}; const rate = (c.list === "" || c.list === undefined) ? "" : Number(c.list) * (1 - Number(c.disc || 0) / 100); return `<tr><td class="actions">${w ? `<button onclick="editRequest(${r.id})">Edit</button><button onclick="raisePo(${r.id})">Raise PO</button>` : ""}</td><td>${h(r.reqNo)}</td><td>${h(r.subcat)}</td><td>${h(r.item)}</td><td class="n">${inr(r.qty)}</td><td>${c.vendorId ? h((vendor(c.vendorId) || {}).name) : `<span class="note">not sourced yet</span>`}</td><td class="n">${rate === "" ? `<span class="note">no price</span>` : inr(Math.round(rate * 100) / 100)}</td><td class="n">${reqGst(r)}%</td><td class="n">${inr(estValue(r))}</td><td><span class="tag ${r.status.replace(" ", "")}">${r.status}</span></td></tr>`; }).join("") || `<tr><td colspan="10" class="note">Nothing awaiting a PO.</td></tr>`}
    <tr class="total"><td colspan="8">Awaiting PO, estimated value incl GST</td><td class="n">${inr(tot)}</td><td></td></tr></tbody></table>`;
    }
    return `<h1>Requests · ${term ? "search" : mlabel(month)}</h1>
    <div class="bar">
      <label>For month ${sel("m", [...new Set([...months, month, ...monthOpts().slice(0, 14).map(o => o.v)])].sort().map(v => ({ v, l: mlabel(v) })), month, 'onchange="go(\'requests\',{m:this.value})"')}</label>
      ${viewSel}
      ${sbox("requests", { m: month, v: q.v, s: q.s }, "Search PO or item")}
      <span class="note">${term ? `${rows.length} matching across all months` : fil ? `${rows.length} shown · chosen net ₹${inr(sumNet)}` : `${active.length} active items · chosen net ₹${inr(sumNet)}`}</span>
      ${w ? `<button class="primary" onclick="editRequest(null,'${month}')">+ New request</button>` : ""}
    </div>
    <table><thead><tr><th>PO no</th><th>PO date</th><th class="n">Order value incl GST</th><th></th><th>Req no</th><th>Status</th><th>Sub-category</th><th>Item</th><th class="n">Qty</th><th>Purpose</th><th>Quotations (vendor · brand · list · disc · net)</th><th>Chosen</th><th class="n">Chosen net</th><th>Received</th></tr></thead>
    <tbody>${groups.map(g => g.map((r, i) => `<tr class="${i === 0 ? "gs" : ""}">${i === 0 ? poCells(g) : ""}${itemCells(r)}</tr>`).join("")).join("")}
      <tr class="total"><td colspan="2">${term ? "POs shown" : "POs this month"}</td><td class="n">${inr(poTotal)}</td><td colspan="9">Active items, chosen net</td><td class="n">${inr(sumNet)}</td><td></td></tr></tbody></table>`;
  };

  window.setStatus = (id, s) => { const r = db.requests.find(r => r.id === id); r.status = s; save(`${r.reqNo} set ${s}`); route(); };
  window.raisePo = (id) => editRequest(id, null, true);
  window.editRequest = (id, month, openPo) => {
    const r = id ? db.requests.find(r => r.id === id) : { status: "Active", forMonth: month, subcat: "", item: "", qty: 1, purpose: "", quotes: [{}], chosen: 0, why: "", poId: "", receivedOn: "", delivery: "", expectedOn: "", qtyRecd: "", hsn: "", gst: 5 };
    const qrow = (x, i) => `<tr><td>${i + 1}.</td><td>${sel("q_vendor", vendorOpts(), x.vendorId, "required")}</td><td>${inp("q_brand", x.brand, 'placeholder="Brand"')}</td><td>${inp("q_cat", x.catNo)}</td><td>${inp("q_list", x.list, 'type="number" step="any" required')}</td><td>${inp("q_disc", x.disc ?? 0, 'type="number" step="any" style="width:60px"')}</td><td style="text-align:center"><input type="radio" name="chosen" value="${i}" ${i === (r.chosen || 0) ? "checked" : ""}></td><td><button type="button" onclick="this.closest('tr').remove()" title="Remove">×</button></td></tr>`;
    modal(id ? `${r.reqNo} · ${r.item}` : "New request", `
      <fieldset><legend>Requested by Aayul</legend><div class="grid">
        ${lab("Status", sel("status", ["Active", "Cancelled", "On hold"].map(v => ({ v, l: v })), r.status))}
        ${lab("For month", sel("forMonth", monthOpts(), r.forMonth))}
        ${lab("Sub-category", sel("subcat", [{ v: "", l: "pick" }, ...db.subcategories.map(s => ({ v: s.name, l: s.name }))], r.subcat, "required"))}
        ${lab("Qty", inp("qty", r.qty, 'type="number" step="any" required'))}
        ${lab("HSN / SAC", inp("hsn", r.hsn, 'placeholder="e.g. 3822"'))}
        ${lab("GST %", sel("gst", [0, 5, 12, 18, 28].map(v => ({ v, l: v + "%" })), r.gst === undefined || r.gst === "" ? 5 : r.gst))}
        ${lab("Item", inp("item", r.item, 'required placeholder="Name, pack size, grade"'), "w2")}
        ${lab("Purpose", inp("purpose", r.purpose, 'placeholder="What experiment or step this is for"'), "w2")}
      </div></fieldset>
      <fieldset><legend>Sourced by EIR</legend>
        <table class="qt"><thead><tr><th></th><th>Vendor</th><th>Brand</th><th>Catalogue no</th><th>List price</th><th>Disc %</th><th>Chosen</th><th></th></tr></thead><tbody id="qrows">${r.quotes.map(qrow).join("")}</tbody></table>
        <button type="button" onclick="addQuoteRow()">+ Add quotation</button>
        <p class="note">Vendor missing? Close this, add it on the Vendors page, then come back. Net total is qty × list × (1 − disc).</p>
        ${lab("Why this one", inp("why", r.why, 'placeholder="Why this vendor and brand, and not the others"'), "w2")}
      </fieldset>
      <fieldset><legend>Order and delivery</legend><div class="grid">
        ${lab("Existing PO", sel("poId", poOpts(), r.poId))}
        ${lab("Expected on", inp("expectedOn", r.expectedOn, 'type="date"'))}
        ${lab("Delivery status", sel("delivery", DSTAT.map(v => ({ v, l: v })), r.delivery || ""))}
        ${lab("Qty received", inp("qtyRecd", r.qtyRecd, 'type="number" step="any"' + ((r.recd || []).length ? ' readonly title="Recorded delivery by delivery on the Deliveries page"' : "")))}
        ${lab("Received on", inp("receivedOn", r.receivedOn, 'type="date"' + ((r.recd || []).length ? ' readonly title="Recorded delivery by delivery on the Deliveries page"' : "")))}
      </div>
      <details${openPo ? " open" : ""}><summary>Or raise a new PO for this item</summary><div class="grid">
        ${lab("PO no", inp("newPoNo", openPo ? nextPoNo() : "", 'placeholder="CBPL/PO/2026-27/007"'))}${lab("PO date", inp("newPoDate", today(), 'type="date"'))}${lab("Order value incl GST", inp("newPoValue", openPo ? estValue(r) : "", 'type="number" step="any"'))}
        <span class="note" style="align-self:end">Vendor is taken from the chosen quotation.</span>
        ${[1, 2, 3].map(i => lab(`Tranche ${i}`, `<span class="row">${inp("t" + i + "_pct", "", 'type="number" step="any" placeholder="%" style="width:60px"')} by ${inp("t" + i + "_date", "", 'type="date"')}</span>`)).join("")}
      </div></details></fieldset>
      <div class="bar"><button class="primary" type="submit">Save</button><button type="button" onclick="closeModal()">Cancel</button></div>`,
      (fd, form) => {
        const qs = []; form.querySelectorAll("#qrows tr").forEach(tr => { const g = n => tr.querySelector(`[name=${n}]`).value; qs.push({ vendorId: Number(g("q_vendor")) || null, brand: g("q_brand"), catNo: g("q_cat"), list: g("q_list") === "" ? "" : Number(g("q_list")), disc: Number(g("q_disc") || 0) }); });
        if (!qs.length) { alert("Add at least one quotation."); return false; }
        const ch = form.querySelector("input[name=chosen]:checked"); const chIdx = ch ? [...form.querySelectorAll("input[name=chosen]")].indexOf(ch) : 0;
        let poId = fd.get("poId") ? Number(fd.get("poId")) : "";
        if (fd.get("newPoNo").trim()) {
          if (db.pos.some(p => p.poNo === fd.get("newPoNo").trim())) { alert("That PO number already exists."); return false; }
          const p = { id: nid(), poNo: fd.get("newPoNo").trim(), vendorId: qs[chIdx].vendorId, date: fd.get("newPoDate") || today(), value: Number(fd.get("newPoValue") || 0), gstRate: 5, gstIncl: false, tranches: [1, 2, 3].map(i => ({ pct: Number(fd.get(`t${i}_pct`) || 0), date: fd.get(`t${i}_date`) })).filter(t => t.pct > 0) };
          db.pos.push(p); poId = p.id;
        }
        const forMonth = fd.get("forMonth");
        if (!id) { const pre = mlabel(forMonth).slice(0, 3).toUpperCase(); const n = db.requests.filter(x => x.reqNo.startsWith(pre + "-")).reduce((m, x) => Math.max(m, Number(x.reqNo.split("-")[1]) || 0), 0) + 1; r.id = nid(); r.reqNo = `${pre}-${String(n).padStart(2, "0")}`; db.requests.push(r); }
        Object.assign(r, { status: fd.get("status"), forMonth, subcat: fd.get("subcat"), item: fd.get("item").trim(), qty: Number(fd.get("qty")), hsn: fd.get("hsn").trim(), gst: Number(fd.get("gst")), expectedOn: fd.get("expectedOn"), delivery: fd.get("delivery"), qtyRecd: fd.get("qtyRecd"), purpose: fd.get("purpose").trim(), quotes: qs, chosen: chIdx, why: fd.get("why").trim(), poId, receivedOn: fd.get("receivedOn") }); if (!(r.recd || []).length && Number(r.qtyRecd) > 0) { r.recd = [{ date: r.receivedOn || today(), qty: Number(r.qtyRecd) }]; } if ((r.recd || []).length) syncRecd(r);
        save(`${id ? "Edited" : "Added"} ${r.reqNo}`); go("requests", { m: forMonth });
      }, true);
  };
  window.addQuoteRow = () => { const tb = $("#qrows"); const i = tb.children.length; const tr = document.createElement("tr"); tr.innerHTML = `<td>${i + 1}.</td><td>${sel("q_vendor", vendorOpts(), "", "required")}</td><td>${inp("q_brand", "", 'placeholder="Brand"')}</td><td>${inp("q_cat", "")}</td><td>${inp("q_list", "", 'type="number" step="any" required')}</td><td>${inp("q_disc", 0, 'type="number" step="any" style="width:60px"')}</td><td style="text-align:center"><input type="radio" name="chosen" value="${i}"></td><td><button type="button" onclick="this.closest('tr').remove()" title="Remove">×</button></td>`; tb.appendChild(tr); };
  window.closeModal = close;

  pages.payments = (q = {}) => {
    const tIn = db.paymentsIn.reduce((s, r) => s + Number(r.amount), 0), tOut = db.paymentsOut.reduce((s, r) => s + Number(r.amount), 0);
    const w = canWrite();
    const term = (q.s || "").trim().toLowerCase();
    const pIn = db.paymentsIn.filter(r => !term || hits(term, r.from, r.ref, r.note, r.mode));
    const pOut = db.paymentsOut.filter(r => !term || hits(term, (po(r.poId) || {}).poNo, r.paidTo, r.ref, r.note, r.category, r.mode));
    const pos = db.pos.filter(p => !term || hits(term, p.poNo, (vendor(p.vendorId) || {}).name));
    const sIn = pIn.reduce((s, r) => s + Number(r.amount), 0), sOut = pOut.reduce((s, r) => s + Number(r.amount), 0);
    return `<h1>Payments</h1>
    <div class="bar">${sbox("payments", q, "Search PO, vendor or reference")}${term ? `<span class="note">${pOut.length} payments out · ${pos.length} POs matching</span>` : ""}</div>
    <div class="kpis"><div class="kpi"><div class="l">Funds received</div><div class="v">₹${inr(tIn)}</div></div><div class="kpi"><div class="l">Paid out</div><div class="v">₹${inr(tOut)}</div></div><div class="kpi"><div class="l">Cash in hand</div><div class="v">₹${inr(tIn - tOut)}</div></div></div>
    <h2>Funds received ${w ? '<button onclick="editPayIn(null)">+ Add</button>' : ""}</h2>
    <table><thead><tr><th></th><th>Date</th><th>Received from</th><th class="n">Amount</th><th>Mode</th><th>Bank reference</th><th>Note</th></tr></thead><tbody>
    ${pIn.length ? "" : '<tr><td colspan="7" class="note">No entries</td></tr>'}
    ${[...pIn].sort((a, b) => a.date.localeCompare(b.date)).map(r => `<tr><td class="actions">${w ? `<button onclick="editPayIn(${r.id})">Edit</button><button onclick="del('paymentsIn',${r.id})">Delete</button>` : ""}</td><td>${dmy(r.date)}</td><td>${h(r.from)}</td><td class="n">${inr(r.amount)}</td><td>${h(r.mode)}</td><td>${h(r.ref)}</td><td>${h(r.note)}</td></tr>`).join("")}
    <tr class="total"><td colspan="3">Total</td><td class="n">${inr(sIn)}</td><td colspan="3"></td></tr></tbody></table>
    <h2>Paid out ${w ? '<button onclick="editPayOut(null)">+ Add</button>' : ""}</h2>
    <table><thead><tr><th></th><th>Date</th><th>Paid to</th><th class="n">Amount</th><th>Mode</th><th>Bank reference</th><th>Note</th><th>PO no</th><th>Broad category</th></tr></thead><tbody>
    ${pOut.length ? "" : '<tr><td colspan="9" class="note">No entries</td></tr>'}
    ${[...pOut].sort((a, b) => a.date.localeCompare(b.date)).map(r => `<tr><td class="actions">${w ? `<button onclick="editPayOut(${r.id})">Edit</button><button onclick="del('paymentsOut',${r.id})">Delete</button>` : ""}</td><td>${dmy(r.date)}</td><td>${h(r.paidTo)}</td><td class="n">${inr(r.amount)}</td><td>${h(r.mode)}</td><td>${h(r.ref)}</td><td>${h(r.note)}</td><td>${h((po(r.poId) || {}).poNo)}</td><td>${h(r.category)}</td></tr>`).join("")}
    <tr class="total"><td colspan="3">Total</td><td class="n">${inr(sOut)}</td><td colspan="5"></td></tr></tbody></table>
    <h2>Purchase orders, paid and balance ${w ? '<button onclick="editPo(null)">+ Add PO</button>' : ""}</h2>
    <table><thead><tr><th></th><th>PO no</th><th>Vendor</th><th>PO date</th><th class="n">Order value incl GST</th><th>Tranches</th><th class="n">Paid</th><th class="n">Balance</th></tr></thead><tbody>
    ${[...pos].sort((a, b) => a.poNo.localeCompare(b.poNo)).map(p => { const pd = paidOnPo(p.id); return `<tr><td class="actions">${w ? `<button onclick="editPo(${p.id})">Edit</button>` : ""}<button onclick="printPo(${p.id})" title="Open the purchase order document">PO</button></td><td>${h(p.poNo)}</td><td>${h((vendor(p.vendorId) || {}).name)}</td><td>${dmy(p.date)}</td><td class="n">${inr(poValue(p))}</td><td>${(p.tranches || []).map((t, i) => `<span class="${t.date && t.date <= today() && pd < poValue(p) * (p.tranches.slice(0, i + 1).reduce((s, x) => s + x.pct, 0) / 100) - 0.5 ? "due" : ""}">${t.pct}% by ${dmy(t.date) || "?"}</span>`).join(" · ")}</td><td class="n">${inr(pd)}</td><td class="n">${inr(poValue(p) - pd)}</td></tr>`; }).join("")}
    <tr class="total"><td colspan="4">Total</td><td class="n">${inr(pos.reduce((s, p) => s + poValue(p), 0))}</td><td></td><td class="n">${inr(pos.reduce((s, p) => s + paidOnPo(p.id), 0))}</td><td class="n">${inr(pos.reduce((s, p) => s + poValue(p) - paidOnPo(p.id), 0))}</td></tr></tbody></table>
    `;
  };
  window.del = (coll, id) => { if (!confirm("Delete this entry? It cannot be undone.")) return; const i = db[coll].findIndex(x => x.id === id); const x = db[coll][i]; db[coll].splice(i, 1); save(`Deleted ${coll} ₹${inr(x.amount)} ${x.paidTo || x.from || ""}`); route(); };
  window.editPayIn = (id) => {
    const r = id ? db.paymentsIn.find(x => x.id === id) : { date: today(), from: "T9L", amount: "", mode: "NEFT", ref: "", note: "" };
    modal(id ? "Edit receipt" : "Funds received", `<div class="grid g2">${lab("Date", inp("date", r.date, 'type="date" required'))}${lab("Received from", inp("from", r.from, "required"))}${lab("Amount", inp("amount", r.amount, 'type="number" step="any" required'))}${lab("Mode", inp("mode", r.mode))}${lab("Bank reference", inp("ref", r.ref))}${lab("Note", inp("note", r.note))}</div><div class="bar"><button class="primary">Save</button><button type="button" onclick="closeModal()">Cancel</button></div>`,
      (fd) => { if (!id) { r.id = nid(); db.paymentsIn.push(r); } Object.assign(r, { date: fd.get("date"), from: fd.get("from").trim(), amount: Number(fd.get("amount")), mode: fd.get("mode"), ref: fd.get("ref"), note: fd.get("note") }); save(`Receipt ₹${inr(r.amount)} from ${r.from}`); route(); });
  };
  window.editPayOut = (id) => {
    const r = id ? db.paymentsOut.find(x => x.id === id) : { date: today(), paidTo: "", vendorId: "", amount: "", mode: "NEFT", ref: "", note: "", poId: "", rmbId: "", category: "" };
    modal(id ? "Edit payment" : "Paid out", `<div class="grid g2">${lab("Date", inp("date", r.date, 'type="date" required'))}${lab("Paid to (vendor, person, or anyone)", inp("paidTo", r.paidTo, 'required list="vendornames"'))}${lab("Amount", inp("amount", r.amount, 'type="number" step="any" required'))}${lab("Mode", inp("mode", r.mode))}${lab("Bank reference", inp("ref", r.ref))}${lab("Note", inp("note", r.note))}${lab("PO no (blank for salaries etc)", sel("poId", poOpts(), r.poId))}${lab("Reimbursement no", sel("rmbId", rmbOpts(), r.rmbId))}${lab("Broad category", sel("category", [{ v: "", l: "pick" }, ...db.categories.map(c => ({ v: c, l: c }))], r.category, "required"))}</div>
      <datalist id="vendornames">${db.vendors.map(v => `<option value="${h(v.name)}">`).join("")}</datalist>
      <p class="note">Salaries: one row per bank transfer, PO blank, category Salaries and training. Record the net amount that left the bank.</p>
      <div class="bar"><button class="primary">Save</button><button type="button" onclick="closeModal()">Cancel</button></div>`,
      (fd) => { if (!id) { r.id = nid(); db.paymentsOut.push(r); } const v = db.vendors.find(v => v.name === fd.get("paidTo").trim()); Object.assign(r, { date: fd.get("date"), paidTo: fd.get("paidTo").trim(), vendorId: v ? v.id : "", amount: Number(fd.get("amount")), mode: fd.get("mode"), ref: fd.get("ref"), note: fd.get("note"), poId: fd.get("poId") ? Number(fd.get("poId")) : "", rmbId: fd.get("rmbId") ? Number(fd.get("rmbId")) : "", category: fd.get("category") }); save(`Payment ₹${inr(r.amount)} to ${r.paidTo}`); route(); });
  };
  window.editPo = (id) => {
    const p = id ? db.pos.find(x => x.id === id) : { poNo: "", vendorId: "", date: today(), value: "", tranches: [] };
    const t = (i) => p.tranches[i] || { pct: "", date: "" };
    modal(id ? "Edit PO " + p.poNo : "New purchase order", `<div class="grid g2">${lab("PO no", inp("poNo", p.poNo, "required"))}${lab("Vendor", sel("vendorId", vendorOpts(), p.vendorId, "required"))}${lab("PO date", inp("date", p.date, 'type="date" required'))}${id && db.requests.some(r => r.poId === id && r.status !== "Cancelled") ? lab("Order value incl GST", inp("value", poValue(p), 'type="number" step="any" readonly title="Worked out from the items on this PO and their GST rates"')) : lab("Order value incl GST", inp("value", p.value, 'type="number" step="any" required'))}
      ${lab("GST rate %", inp("gstRate", p.gstRate === undefined ? 5 : p.gstRate, 'type="number" step="any"'))}${lab("Order value is", sel("gstIncl", [{ v: "1", l: "inclusive of GST" }, { v: "0", l: "before GST" }], p.gstIncl === false ? "0" : "1"))}
      ${[0, 1, 2].map(i => lab(`Tranche ${i + 1}`, `<span class="row">${inp("t" + i + "_pct", t(i).pct, 'type="number" step="any" placeholder="%" style="width:60px"')} by ${inp("t" + i + "_date", t(i).date, 'type="date"')}</span>`)).join("")}</div>
      <div class="bar"><button class="primary">Save</button><button type="button" onclick="closeModal()">Cancel</button></div>`,
      (fd) => { if (!id) { if (db.pos.some(x => x.poNo === fd.get("poNo").trim())) { alert("That PO number already exists."); return false; } p.id = nid(); db.pos.push(p); } Object.assign(p, { poNo: fd.get("poNo").trim(), vendorId: Number(fd.get("vendorId")), date: fd.get("date"), value: Number(fd.get("value")), gstRate: Number(fd.get("gstRate") === "" ? 5 : fd.get("gstRate")), gstIncl: fd.get("gstIncl") !== "0", tranches: [0, 1, 2].map(i => ({ pct: Number(fd.get(`t${i}_pct`) || 0), date: fd.get(`t${i}_date`) })).filter(x => x.pct > 0) }); save(`PO ${p.poNo} ${id ? "edited" : "added"}`); route(); });
  };

  pages.vendors = (q = {}) => {
    const w = canWrite();
    const term = (q.s || "").trim().toLowerCase();
    const vlist = db.vendors.filter(v => !term || hits(term, v.name, v.gstin, v.contact, v.notes));
    const credit = (c) => paidOnPo(c.poId) - Number(c.kept || 0);
    const bal = db.vendors.map(v => { const cs = db.credits.filter(c => c.vendorId === v.id); const s = (st) => cs.filter(c => c.status === st).reduce((a, c) => a + credit(c), 0); return { v, open: s("Open"), adj: s("Adjusted"), ref: s("Refunded"), tot: cs.reduce((a, c) => a + credit(c), 0) }; });
    return `<h1>Vendors</h1>
    <div class="bar">${sbox("vendors", q, "Search vendor")}${term ? `<span class="note">${vlist.length} matching</span>` : ""}${w ? '<button class="primary" onclick="editVendor(null)">+ Add vendor</button>' : ""}</div>
    <h2>Vendor list</h2>
    <table><thead><tr><th></th><th>Vendor</th><th>GSTIN</th><th>Contact</th><th>Notes</th><th class="n">POs</th><th class="n">Paid to date</th><th class="n">Balance due</th><th class="n">With vendor</th><th class="n">Net payable</th></tr></thead><tbody>
    ${vlist.map(v => { const vpos = db.pos.filter(p => p.vendorId === v.id); const r2 = (x) => Math.round(x * 100) / 100; const vpaid = db.paymentsOut.filter(p => p.vendorId === v.id).reduce((s, p) => s + Number(p.amount), 0); const vdue = r2(vpos.reduce((s, p) => s + poDue(p), 0)); const vheld = r2(vpos.reduce((s, p) => s + poHeld(p), 0)); return `<tr><td class="actions">${w ? `<button onclick="editVendor(${v.id})">Edit</button>` : ""}</td><td>${h(v.name)}</td><td>${h(v.gstin)}</td><td>${h(v.contact)}</td><td>${h(v.notes)}</td><td class="n">${vpos.length}</td><td class="n">${inr(vpaid)}</td><td class="n">${inr(vdue)}</td><td class="n">${vheld ? `<b>${inr(vheld)}</b>` : "0"}</td><td class="n">${inr(r2(vdue - vheld))}</td></tr>`; }).join("")}</tbody></table>
    <h2>Credit ledger ${w ? '<button onclick="editCredit(null)">+ Record credit</button>' : ""}</h2>
    <table><thead><tr><th></th><th>Date</th><th>Vendor</th><th>Against PO</th><th class="n">Paid on this PO</th><th class="n">Kept by vendor</th><th class="n">Credit</th><th>Reason</th><th>Status</th><th>Adjusted against</th><th>Adjusted on</th></tr></thead><tbody>
    ${db.credits.length ? "" : '<tr><td colspan="11" class="note">No credits recorded</td></tr>'}
    ${db.credits.map(c => `<tr><td class="actions">${w ? `<button onclick="editCredit(${c.id})">Edit</button>` : ""}</td><td>${dmy(c.date)}</td><td>${h((vendor(c.vendorId) || {}).name)}</td><td>${h((po(c.poId) || {}).poNo)}</td><td class="n">${inr(paidOnPo(c.poId))}</td><td class="n">${inr(c.kept)}</td><td class="n">${inr(credit(c))}</td><td>${h(c.reason)}</td><td>${h(c.status)}</td><td>${h((po(c.adjPoId) || {}).poNo)}</td><td>${dmy(c.adjOn)}</td></tr>`).join("")}</tbody></table>
    <h2>Balance by vendor</h2>
    <table><thead><tr><th>Vendor</th><th class="n">Credit open</th><th class="n">Adjusted</th><th class="n">Refunded</th><th class="n">Total credit</th></tr></thead><tbody>
    ${bal.map(b => `<tr><td>${h(b.v.name)}</td><td class="n">${inr(b.open)}</td><td class="n">${inr(b.adj)}</td><td class="n">${inr(b.ref)}</td><td class="n">${inr(b.tot)}</td></tr>`).join("")}
    <tr class="total"><td>Total</td><td class="n">${inr(bal.reduce((s, b) => s + b.open, 0))}</td><td class="n">${inr(bal.reduce((s, b) => s + b.adj, 0))}</td><td class="n">${inr(bal.reduce((s, b) => s + b.ref, 0))}</td><td class="n">${inr(bal.reduce((s, b) => s + b.tot, 0))}</td></tr></tbody></table>`;
  };
  window.editVendor = (id) => {
    const v = id ? db.vendors.find(x => x.id === id) : { name: "", gstin: "", contact: "", notes: "" };
    modal(id ? "Edit vendor" : "Add vendor", `<div class="grid g2">${lab("Vendor name", inp("name", v.name, "required"), "w2")}${lab("GSTIN", inp("gstin", v.gstin))}${lab("Contact (name, phone, email)", inp("contact", v.contact))}${lab("Notes", inp("notes", v.notes), "w2")}</div><div class="bar"><button class="primary">Save</button><button type="button" onclick="closeModal()">Cancel</button></div>`,
      (fd) => { const name = fd.get("name").trim(); if (!id && db.vendors.some(x => x.name.toLowerCase() === name.toLowerCase())) { alert("That vendor already exists."); return false; } if (!id) { v.id = nid(); db.vendors.push(v); } Object.assign(v, { name, gstin: fd.get("gstin"), contact: fd.get("contact"), notes: fd.get("notes") }); save(`Vendor ${name} ${id ? "edited" : "added"}`); route(); });
  };
  window.editCredit = (id) => {
    const c = id ? db.credits.find(x => x.id === id) : { date: today(), vendorId: "", poId: "", kept: 0, reason: "Order cancelled", status: "Open", adjPoId: "", adjOn: "" };
    modal(id ? "Edit credit" : "Record vendor credit", `<div class="grid g2">${lab("Date", inp("date", c.date, 'type="date" required'))}${lab("Vendor", sel("vendorId", vendorOpts(), c.vendorId, "required"))}${lab("Against PO", sel("poId", poOpts("pick PO"), c.poId, 'required onchange="document.getElementById(\'paidhint\').textContent=\'Paid on this PO: ₹\'+paidOnPoText(this.value)"'))}<span class="note" id="paidhint" style="align-self:end">Paid on this PO: ₹${inr(paidOnPo(c.poId))}</span>${lab("Kept by vendor (cancellation fee etc, 0 if none)", inp("kept", c.kept, 'type="number" step="any" required'))}${lab("Reason", sel("reason", ["Order cancelled", "Overpaid", "Goods returned", "Short supply"].map(v => ({ v, l: v })), c.reason))}${lab("Status", sel("status", ["Open", "Adjusted", "Refunded"].map(v => ({ v, l: v })), c.status))}${lab("Adjusted against PO", sel("adjPoId", poOpts(), c.adjPoId))}${lab("Adjusted / refunded on", inp("adjOn", c.adjOn, 'type="date"'))}</div><div class="bar"><button class="primary">Save</button><button type="button" onclick="closeModal()">Cancel</button></div>`,
      (fd) => { if (!id) { c.id = nid(); db.credits.push(c); } Object.assign(c, { date: fd.get("date"), vendorId: Number(fd.get("vendorId")), poId: Number(fd.get("poId")), kept: Number(fd.get("kept") || 0), reason: fd.get("reason"), status: fd.get("status"), adjPoId: fd.get("adjPoId") ? Number(fd.get("adjPoId")) : "", adjOn: fd.get("adjOn") }); save(`Credit recorded for ${(vendor(c.vendorId) || {}).name}`); route(); });
  };
  window.paidOnPoText = (id) => inr(paidOnPo(Number(id)));

  function cashRows(from, to) {
    const inRange = (d) => (!from || d >= from) && (!to || d <= to);
    const months = [...new Set([...db.paymentsIn, ...db.paymentsOut].filter(p => inRange(p.date)).map(p => p.date.slice(0, 7)))].sort();
    const get = (m, f) => f.filter(p => p.date.slice(0, 7) === m && inRange(p.date)).reduce((s, p) => s + Number(p.amount), 0);
    const rows = [["Rs", ...months.map(mlabel), "Total"]];
    const ins = months.map(m => get(m, db.paymentsIn)); rows.push(["Funds received", ...ins, ins.reduce((a, b) => a + b, 0)]);
    rows.push(["Paid out, by broad category"]);
    const outs = db.categories.map(c => { const v = months.map(m => get(m, db.paymentsOut.filter(p => p.category === c))); rows.push(["  " + c, ...v, v.reduce((a, b) => a + b, 0)]); return v; });
    const tot = months.map((_, i) => outs.reduce((s, v) => s + v[i], 0)); rows.push(["Total paid out", ...tot, tot.reduce((a, b) => a + b, 0)]);
    const netm = months.map((_, i) => ins[i] - tot[i]); rows.push(["Net cash movement", ...netm, netm.reduce((a, b) => a + b, 0)]);
    let run = 0; rows.push(["Cash in hand, cumulative", ...netm.map(n => (run += n)), ""]);
    return rows;
  }
  pages.cashflow = (q) => {
    const rows = cashRows(q.from, q.to);
    return `<h1>Cash Flow · actuals by month</h1>
    <div class="bar"><label>From <input type="date" id="cf_from" value="${h(q.from || "")}"></label><label>To <input type="date" id="cf_to" value="${h(q.to || "")}"></label><button onclick="go('cashflow',{from:document.getElementById('cf_from').value,to:document.getElementById('cf_to').value})">Apply</button><button onclick="go('cashflow',{})">All</button></div>
    <table><thead><tr>${rows[0].map((c, i) => `<th class="${i ? "n" : ""}">${h(c)}</th>`).join("")}</tr></thead><tbody>
    ${rows.slice(1).map(r => r.length === 1 ? `<tr><td colspan="${rows[0].length}" style="background:var(--grey-l);font-weight:bold">${h(r[0])}</td></tr>` : `<tr class="${/^Total|^Net/.test(r[0]) ? "total" : ""}"><td>${h(r[0])}</td>${r.slice(1).map(v => `<td class="n">${v === "" ? "" : (v ? inr(v) : "")}</td>`).join("")}</tr>`).join("")}
    </tbody></table>${rows[0].length === 2 ? '<p class="note">No payments in this range.</p>' : ""}`;
  };


  // ---------- due schedule (tranches across all live POs)
  function dueRows() {
    const out = [];
    db.pos.forEach(p => {
      const items = db.requests.filter(r => r.poId === p.id);
      if (items.length && items.every(r => r.status === "Cancelled")) return;   // whole order cancelled
      let paid = paidOnPo(p.id), cum = 0;
      (p.tranches || []).forEach((t, i) => {
        const amt = Math.round(poValue(p) * t.pct) / 100; cum += amt;
        let covered = Math.min(amt, Math.max(0, paid - (cum - amt)));          // payments fill tranches in order
        if (covered < 1) covered = 0;                                            // ignore paise-level spill
        const open = Math.round((amt - covered) * 100) / 100;
        if (open >= 1) out.push({ date: t.date || "", po: p, seq: i + 1, pct: t.pct, amt, covered, open });
      });
    });
    return out.sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999"));
  }
  // A scheduled item counts as paid when it was marked paid, OR when Payments holds a matching outflow:
  // same payee (case-insensitive), same amount within Rs 1, same broad category, dated within 45 days before or after the due date.
  // Each payment can settle only one scheduled item.
  function openScheduled() {
    const used = new Set((db.scheduled || []).map(x => x.paidId).filter(Boolean));
    const out = [];
    for (const x of [...(db.scheduled || [])].sort((a, b) => a.date.localeCompare(b.date))) {
      if (x.paidId) continue;
      const lim = 45 * 86400000, due = new Date(x.date + "T00:00:00").getTime();
      const hit = db.paymentsOut.find(p => !used.has(p.id) && p.paidTo.trim().toLowerCase() === x.payee.trim().toLowerCase()
        && Math.abs(Number(p.amount) - Number(x.amount)) < 1 && p.category === x.category
        && Math.abs(new Date(p.date + "T00:00:00").getTime() - due) <= lim);
      if (hit) { used.add(hit.id); continue; }
      out.push(x);
    }
    return out;
  }
  pages.due = () => {
    const rows = dueRows(), t = today();
    const d = new Date(t + "T00:00:00"); const wk = new Date(d); wk.setDate(d.getDate() + 7); const w7 = wk.toISOString().slice(0, 10);
    const mo = new Date(d); mo.setDate(d.getDate() + 30); const d30 = mo.toISOString().slice(0, 10);
    const grp = (r) => !r.date ? "No date set" : r.date < t ? "Overdue" : r.date <= w7 ? "This week" : r.date <= d30 ? "Next 30 days" : "Later";
    const order = ["Overdue", "This week", "Next 30 days", "Later", "No date set"];
    const cash = db.paymentsIn.reduce((s, r) => s + Number(r.amount), 0) - db.paymentsOut.reduce((s, r) => s + Number(r.amount), 0);
    const due30 = rows.filter(r => r.date && r.date <= d30).reduce((s, r) => s + r.open, 0);
    const short = Math.max(0, due30 - cash);
    // first date on which cumulative dues exceed cash in hand
    let run = 0, needBy = "";
    for (const r of rows) { if (!r.date) break; run += r.open; if (run > cash) { needBy = r.date; break; } }
    const sum = (a) => a.reduce((s, r) => s + r.open, 0);
    const sch = openScheduled();
    const schDue30 = sch.filter(x => x.date <= d30).reduce((s, x) => s + Number(x.amount), 0);
    const allDue = [...rows.map(r => ({ date: r.date, open: r.open })), ...sch.map(x => ({ date: x.date, open: Number(x.amount) }))].filter(x => x.date).sort((a, b) => a.date.localeCompare(b.date));
    let run2 = 0, needBy2 = ""; for (const r of allDue) { run2 += r.open; if (run2 > cash) { needBy2 = r.date; break; } }
    const due7 = rows.filter(r => r.date && r.date <= w7).reduce((s, r) => s + r.open, 0);
    const awaitPo = Math.round(db.requests.filter(r => r.status === "Active" && !r.poId).reduce((s, r) => s + estValue(r), 0) * 100) / 100;
    const short2 = Math.max(0, due30 + schDue30 - cash);
    const w = canWrite();
    return `<h1>Due · payments coming up</h1>
    <div class="kpis"><div class="kpi"><div class="l">Cash in hand today</div><div class="v">₹${inr(cash)}</div></div><div class="kpi"><div class="l">Due in next 30 days</div><div class="v">₹${inr(due30)}</div></div><div class="kpi"><div class="l">Due in next 7 days</div><div class="v">₹${inr(due7)}</div></div><div class="kpi"><div class="l">Salaries and other scheduled, 30 days</div><div class="v">₹${inr(schDue30)}</div></div><div class="kpi"><div class="l">New procurement awaiting PO</div><div class="v">₹${inr(awaitPo)}</div></div><div class="kpi"><div class="l">Reimbursements due</div><div class="v">₹${inr(rmbOutstanding())}</div></div></div>
    <h2>Salaries and other scheduled payments ${w ? '<button onclick="editSched(null)">+ Add</button>' : ""}</h2>
    <div class="card"><table><thead><tr><th></th><th>Due date</th><th>Payee</th><th>Category</th><th>Note</th><th class="n">Amount</th></tr></thead><tbody>
    ${sch.length ? "" : '<tr><td colspan="6" class="note">Nothing scheduled</td></tr>'}
    ${sch.map(x => `<tr class="${x.date < t ? "od" : ""}"><td class="actions">${w ? `<button onclick="editSched(${x.id})">Edit</button><button onclick="markPaid(${x.id})">Mark paid</button>` : ""}</td><td>${dmy(x.date)}</td><td>${h(x.payee)}</td><td>${h(x.category)}</td><td>${h(x.note)}</td><td class="n">${inr(x.amount)}</td></tr>`).join("")}
    <tr class="total"><td colspan="5">Total scheduled, unpaid</td><td class="n">${inr(sch.reduce((s, x) => s + Number(x.amount), 0))}</td></tr></tbody></table></div>
    <h2 style="margin-top:26px">PO tranches</h2>
    ${order.map(g => { const rs = rows.filter(r => grp(r) === g); if (!rs.length) return ""; return `<h2>${g} · ₹${inr(sum(rs))}</h2>
    <div class="card"><table><thead><tr><th>Due date</th><th>PO no</th><th>Vendor</th><th>Tranche</th><th class="n">Order value incl GST</th><th class="n">Tranche amount</th><th class="n">Already paid on it</th><th class="n">Still to pay</th></tr></thead><tbody>
    ${rs.map(r => `<tr class="${g === "Overdue" ? "od" : ""}"><td>${dmy(r.date) || '<span class="note">not set</span>'}</td><td>${h(r.po.poNo)}</td><td>${h((vendor(r.po.vendorId) || {}).name)}</td><td>${r.seq} of ${r.po.tranches.length} · ${r.pct}%</td><td class="n">${inr(poValue(r.po))}</td><td class="n">${inr(r.amt)}</td><td class="n">${inr(r.covered)}</td><td class="n">${inr(r.open)}</td></tr>`).join("")}
    </tbody></table></div>`; }).join("") || '<p class="note">Nothing due. Either every PO is paid up or no tranches have been entered on the POs yet (Payments → PO → Edit).</p>'}`;
  };

  window.editSched = (id) => {
    db.scheduled = db.scheduled || [];
    const x = id ? db.scheduled.find(y => y.id === id) : { date: today(), payee: "", amount: "", category: "Salaries and training", note: "" };
    modal(id ? "Edit scheduled payment" : "Schedule a payment", `<div class="grid g2">${lab("Due date", inp("date", x.date, 'type="date" required'))}${lab("Payee", inp("payee", x.payee, "required"))}${lab("Amount", inp("amount", x.amount, 'type="number" step="any" required'))}${lab("Broad category", sel("category", db.categories.map(c => ({ v: c, l: c })), x.category))}${lab("Note", inp("note", x.note), "w2")}</div>
      <p class="note">For salaries: one line per person per month. It clears from Due on its own once Payments has a paid-out row to the same payee, same amount and same category within 45 days of the due date. Mark paid does the same in one click.</p>
      <div class="bar"><button class="primary">Save</button>${id ? `<button type="button" onclick="delSched(${id})">Delete</button>` : ""}<button type="button" onclick="closeModal()">Cancel</button></div>`,
      (fd) => { if (!id) { x.id = nid(); x.paidId = ""; db.scheduled.push(x); } Object.assign(x, { date: fd.get("date"), payee: fd.get("payee").trim(), amount: Number(fd.get("amount")), category: fd.get("category"), note: fd.get("note") }); save(`Scheduled ₹${inr(x.amount)} to ${x.payee}`); route(); });
  };
  window.delSched = (id) => { if (!confirm("Remove this scheduled payment?")) return; db.scheduled = db.scheduled.filter(x => x.id !== id); save("Removed a scheduled payment"); close(); route(); };
  window.markPaid = (id) => {
    const x = db.scheduled.find(y => y.id === id);
    const ref = prompt(`Paid ₹${inr(x.amount)} to ${x.payee}. Bank reference (optional):`, ""); if (ref === null) return;
    const p = { id: nid(), date: today(), paidTo: x.payee, vendorId: "", amount: Number(x.amount), mode: "NEFT", ref, note: x.note, poId: "", category: x.category };
    db.paymentsOut.push(p); x.paidId = p.id; save(`Paid scheduled ₹${inr(x.amount)} to ${x.payee}`); route();
  };
  pages.reports = (q) => `<h1>Reports</h1>
    <div class="bar"><label>From <input type="date" id="r_from"></label><label>To <input type="date" id="r_to"></label><button class="primary" onclick="exportXlsx()">Download Excel</button><button onclick="backup()">Save backup (.json)</button><label class="file">Open backup<input type="file" accept=".json" onchange="restoreFile(this.files[0])"></label></div>
    <h2>Who did what ${isAdmin() ? '<button onclick="clearLog()">Clear log</button>' : ""}</h2>
    <table><thead><tr><th>When</th><th>Who</th><th>What</th>${isAdmin() ? "<th></th>" : ""}</tr></thead><tbody>${db.audit.slice(0, 200).map((a, i) => `<tr><td>${new Date(a.at).toLocaleString("en-GB")}</td><td>${h(a.who)}</td><td>${h(a.what)}</td>${isAdmin() ? `<td class="actions"><button onclick="editLog(${i})">Edit</button><button class="del" title="Delete this line" onclick="delLog(${i})">&#128465;</button></td>` : ""}</tr>`).join("") || `<tr><td colspan="${isAdmin() ? 4 : 3}" class="note">Nothing yet</td></tr>`}</tbody></table>`;
  window.clearLog = async () => { if (!isAdmin() || !confirm("Clear the whole activity log? This cannot be undone.")) return; db.audit = []; await save(); route(); };
  window.editLog = async (i) => { if (!isAdmin()) return; const a = db.audit[i]; if (!a) return; const t = prompt("Edit this line:", a.what); if (t === null || !t.trim()) return; a.what = t.trim(); await save(); route(); };
  window.delLog = async (i) => { if (!isAdmin()) return; db.audit.splice(i, 1); await save(); route(); };
  window.backup = backup; window.restoreFile = restore;
  window.exportXlsx = () => {
    const from = $("#r_from").value, to = $("#r_to").value; const inRange = (d) => (!from || d >= from) && (!to || d <= to);
    const monthIn = (ym) => inRange(ym + "-15");
    const wb = XLSX.utils.book_new();
    const seenPo = new Set();
    const sorted = db.requests.filter(r => monthIn(r.forMonth)).sort((a, b) => a.reqNo.localeCompare(b.reqNo));
    const grouped = []; const gp = {}; sorted.forEach(r => { if (r.poId && gp[r.poId]) gp[r.poId].push(r); else { const g = [r]; if (r.poId) gp[r.poId] = g; grouped.push(g); } });
    const reqs = grouped.flat().map(r => { const c = chosen(r); const p = po(r.poId); const firstPo = p && !seenPo.has(p.id); if (p) seenPo.add(p.id); const o = { "PO no": p && firstPo ? p.poNo : "", "PO date": p && firstPo ? p.date : "", "Order value incl GST": p && firstPo ? poValue(p) : "", "Req no": r.reqNo, Status: r.status, "For month": mlabel(r.forMonth), "Sub-category": r.subcat, "Broad category": cat(r.subcat), Item: r.item, Qty: r.qty, "HSN / SAC": r.hsn || "", "GST %": r.gst === undefined || r.gst === "" ? "" : r.gst, Purpose: r.purpose }; r.quotes.forEach((x, i) => { o[`Vendor ${i + 1}`] = (vendor(x.vendorId) || {}).name || ""; o[`Brand ${i + 1}`] = x.brand; o[`List ${i + 1}`] = x.list; o[`Disc % ${i + 1}`] = x.disc; o[`Net ${i + 1}`] = net(r, x); }); Object.assign(o, { "Chosen vendor": c ? (vendor(c.vendorId) || {}).name : "", "Chosen brand": c ? c.brand : "", "Chosen net": net(r, c), "Why this one": r.why, "Expected on": r.expectedOn || "", "Delivery status": dstat(r), "Qty received": r.qtyRecd ?? "", "Received on": r.receivedOn }); return o; });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(reqs), "Requests");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(db.paymentsIn.filter(p => inRange(p.date)).map(p => ({ Date: p.date, "Received from": p.from, Amount: p.amount, Mode: p.mode, "Bank reference": p.ref, Note: p.note }))), "Funds received");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(db.paymentsOut.filter(p => inRange(p.date)).map(p => ({ Date: p.date, "Paid to": p.paidTo, Amount: p.amount, Mode: p.mode, "Bank reference": p.ref, Note: p.note, "PO no": (po(p.poId) || {}).poNo || "", "Broad category": p.category }))), "Paid out");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(db.pos.filter(p => inRange(p.date)).map(p => ({ "PO no": p.poNo, Vendor: (vendor(p.vendorId) || {}).name, "PO date": p.date, "Order value incl GST": poValue(p), Tranches: (p.tranches || []).map(t => `${t.pct}% by ${t.date}`).join("; "), Paid: paidOnPo(p.id), Balance: poValue(p) - paidOnPo(p.id) }))), "Purchase orders");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(db.credits.filter(c => inRange(c.date)).map(c => ({ Date: c.date, Vendor: (vendor(c.vendorId) || {}).name, "Against PO": (po(c.poId) || {}).poNo, "Paid on this PO": paidOnPo(c.poId), "Kept by vendor": c.kept, Credit: paidOnPo(c.poId) - Number(c.kept || 0), Reason: c.reason, Status: c.status, "Adjusted against": (po(c.adjPoId) || {}).poNo || "", "Adjusted on": c.adjOn }))), "Vendor credits");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet((db.docs || []).map(d => ({ Kind: (DOC_KINDS[d.kind] || {}).label || d.kind, "PO no": d.po ? (po(d.po) || {}).poNo || "" : "", "Req no": d.req ? (db.requests.find(r => r.id === d.req) || {}).reqNo || "" : "", File: d.name, "Size KB": Math.round(d.size / 1024), "Uploaded by": d.by, "Uploaded on": (d.at || "").slice(0, 10) }))), "Documents");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(invRows().map(x => ({ "Entry date": x.date, "PO no": x.poNo, "Req no": x.reqNo, Item: x.item, Brand: x.brand, Vendor: x.vendor, "Qty in": x.qtyIn, Unit: x.unit, Used: x.used, Left: x.left, Status: x.status, "Stored at": x.location, "Last used": x.lastUsed, Note: x.note }))), "Inventory");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(db.reimb.map(x => ({ "Rmb no": x.rmbNo, Date: x.date, "Paid by": x.person, "What it was for": x.purpose, Category: x.category, Amount: Number(x.amount || 0), Paid: paidOnRmb(x.id), Balance: rmbBal(x), Status: rmbStat(x), Note: x.note }))), "Reimbursements");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(dueRows().filter(r => !r.date || inRange(r.date)).map(r => ({ "Due date": r.date, "PO no": r.po.poNo, Vendor: (vendor(r.po.vendorId) || {}).name, Tranche: `${r.seq} of ${r.po.tranches.length}`, "%": r.pct, "Order value incl GST": poValue(r.po), "Tranche amount": r.amt, "Already paid on it": r.covered, "Still to pay": r.open }))), "Due");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet((db.scheduled || []).filter(x => inRange(x.date)).map(x => ({ "Due date": x.date, Payee: x.payee, Amount: x.amount, "Broad category": x.category, Note: x.note, Status: openScheduled().some(o => o.id === x.id) ? "Unpaid" : "Paid" }))), "Scheduled");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(cashRows(from, to)), "Cash Flow");
    XLSX.writeFile(wb, `Aayul-Spend-${from || "all"}-to-${to || today()}.xlsx`);
    save("Downloaded Excel report");
  };

  pages.access = () => {
    if (!isAdmin()) return `<h1>Access</h1><p class="note">Admin only.</p>`;
    return `<h1>Access</h1>
    <div class="bar"><button class="primary" onclick="addUser()">+ Add person</button></div>
    <div id="acc"><p class="note">Loading…</p></div>`;
  };
  const ROLES = ["doctor", "eir", "accountant", "ca", "analyst", "admin", "reader"];
  async function renderAccess() {
    const { data: rows, error } = await sb.from("profiles").select("id,username,full_name,role").order("username");
    const el = $("#acc"); if (!el) return;
    if (error) { el.innerHTML = `<p class="note">${h(error.message)}</p>`; return; }
    el.innerHTML = `<div class="card"><table><thead><tr><th>Username</th><th>Name</th><th>Role</th><th></th></tr></thead><tbody>
      ${rows.map(r => `<tr><td>${h(r.username)}</td><td>${h(r.full_name)}</td>
        <td>${sel("role_" + r.id, ROLES.map(v => ({ v, l: v })), r.role, `onchange="setRole('${r.id}',this.value)" ${r.id === me.id ? "disabled" : ""}`)}</td>
        <td class="actions"><button onclick="editUser('${r.id}','${h(r.username)}','${h(r.full_name)}')">Edit</button><button onclick="resetPw('${r.id}','${h(r.username)}')">Set password</button>${r.id === me.id ? "" : `<button class="del" title="Remove this person" onclick="delUser('${r.id}','${h(r.username)}')">&#128465;</button>`}</td></tr>`).join("")}
    </tbody></table></div>`;
  }
  window.addUser = () => {
    modal("Add person", `<div class="grid g2">${lab("Username (letters, digits, dot)", inp("username", "", 'required placeholder="e.g. priya"'))}${lab("Full name", inp("full_name", "", "required"))}${lab("Role", sel("role", ROLES.map(v => ({ v, l: v })), "reader"))}${lab("Starting password (8+ characters)", inp("password", "", 'required minlength="8"'))}</div>
      <div class="bar"><button class="primary">Add</button><button type="button" onclick="closeModal()">Cancel</button></div>`,
      (fd) => { sb.rpc("admin_create_user", { new_username: fd.get("username"), new_full_name: fd.get("full_name").trim(), new_role: fd.get("role"), new_password: fd.get("password") })
        .then(async ({ error }) => { if (error) return alert("Could not add: " + error.message); await save(`Added user ${fd.get("username").trim().toLowerCase()} (${fd.get("role")})`); route(); }); });
  };
  window.editUser = (id, username, full_name) => {
    modal("Edit person", `<div class="grid g2">${lab("Username", inp("username", username, "required"))}${lab("Full name", inp("full_name", full_name, "required"))}</div>
      <p class="note">Changing the username changes what they type to sign in.</p>
      <div class="bar"><button class="primary">Save</button><button type="button" onclick="closeModal()">Cancel</button></div>`,
      (fd) => { sb.rpc("admin_update_user", { target: id, new_username: fd.get("username"), new_full_name: fd.get("full_name").trim() })
        .then(async ({ error }) => { if (error) return alert("Could not save: " + error.message); if (id === me.id) await loadMe(); await save(`Edited user ${fd.get("username").trim().toLowerCase()}`); route(); }); });
  };
  window.delUser = async (id, username) => {
    if (!confirm(`Remove ${username}? They will no longer be able to sign in. Their past entries stay in the records.`)) return;
    const { error } = await sb.rpc("admin_delete_user", { target: id });
    if (error) return alert("Could not remove: " + error.message);
    await save(`Removed user ${username}`); route();
  };
  window.setRole = async (id, role) => { const { error } = await sb.from("profiles").update({ role }).eq("id", id); if (error) alert(error.message); else await save(`Role changed for user ${id.slice(0, 8)} to ${role}`); };
  window.resetPw = async (id, username) => {
    const p = prompt(`New password for ${username} (at least 8 characters):`); if (p === null) return;
    const { error } = await sb.rpc("admin_set_password", { target: id, new_password: p });
    alert(error ? "Could not set password: " + error.message : `Password set for ${username}.`);
  };
  // ---------- router
  const NAV = [["requests", "Requests"], ["payments", "Payments"], ["due", "Due"], ["reimbursements", "Reimbursements"], ["deliveries", "Deliveries"], ["inventory", "Inventory"], ["docs", "Documents"], ["vendors", "Vendors"], ["cashflow", "Cash Flow"], ["reports", "Reports"], ["access", "Access"]];
  window.go = (page, q = {}) => { const hsh = page + (Object.keys(q).length ? "?" + new URLSearchParams(q) : ""); if (location.hash.slice(1) === hsh) route(); else location.hash = hsh; };
  function route() {
    if (!db) return;
    const [page, qs] = (location.hash.slice(1) || "requests").split("?"); const q = Object.fromEntries(new URLSearchParams(qs || ""));
    $("nav .links").innerHTML = NAV.filter(([k]) => k !== "access" || isAdmin()).map(([k, l]) => `<a href="#${k}" class="${k === page ? "active" : ""}">${l}</a>`).join("");
    $("nav .who").innerHTML = `${h(who())}<br><span class="note">${h(me ? me.role : "")}</span><div class="whobtns"><a href="#" class="pwlink" onclick="changePassword();return false">Password</a><a href="#" class="pwlink" onclick="doLogout();return false">Sign out</a></div>`;
    $("#page").innerHTML = (pages[page] || pages.requests)(q);
    if (page === "access") renderAccess();
    $("main").scrollTo(0, 0);
  }

  /* ---------- DOCUMENTS ----------
     Files live in the Supabase "docs" bucket, private, 15 MB each.
     db.docs holds one record per file: { id, kind, po, req, name, path, size, by, at } */
  const DOC_KINDS = {
    quotation: { label: "Quotation", on: "req", many: true },
    po:        { label: "PO",        on: "po",  many: false },
    proforma:  { label: "Proforma",  on: "po",  many: true },
    receipt:   { label: "Receipt",   on: "po",  many: true },
    invoice:   { label: "Tax invoice", on: "po", many: true },
    challan:   { label: "Challan",   on: "req", many: true }
  };
  const flash = (t) => { const el = $("#saved"); if (el) el.textContent = t; };
  const docsFor = (kind, key, id) => (db.docs || []).filter(d => d.kind === kind && d[key] === id);
  const safeName = (s) => String(s).replace(/[^A-Za-z0-9. _-]/g, "_").slice(-80);

  window.pickDoc = (kind, key, id) => {
    if (!canWrite()) return;
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = ".pdf,.jpg,.jpeg,.png,.webp,.heic,.xlsx,.xls,.docx,.doc";
    if (DOC_KINDS[kind].many) inp.multiple = true;
    inp.onchange = async () => {
      const files = [...inp.files];
      if (!files.length) return;
      for (const f of files) {
        if (f.size > 15 * 1024 * 1024) { alert(`${f.name} is larger than 15 MB. Compress it and try again.`); continue; }
        const path = `${kind}/${id}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${safeName(f.name)}`;
        flash(`Uploading ${f.name}…`);
        const { error } = await sb.storage.from("docs").upload(path, f, { cacheControl: "3600", upsert: false });
        if (error) { alert(`Could not upload ${f.name}: ${error.message}`); continue; }
        db.docs = db.docs || [];
        if (!DOC_KINDS[kind].many) {
          const old = docsFor(kind, key, id);
          for (const o of old) { await sb.storage.from("docs").remove([o.path]); db.docs = db.docs.filter(x => x.id !== o.id); }
        }
        db.docs.push({ id: nid(), kind, [key]: id, name: f.name, path, size: f.size, by: who(), at: new Date().toISOString() });
      }
      await save(`${files.length} ${DOC_KINDS[kind].label.toLowerCase()} file${files.length > 1 ? "s" : ""} uploaded`);
      route();
    };
    inp.click();
  };

  window.openDoc = async (id) => {
    const d = (db.docs || []).find(x => x.id === id);
    if (!d) return;
    const { data, error } = await sb.storage.from("docs").createSignedUrl(d.path, 120);
    if (error) { alert(`Could not open ${d.name}: ${error.message}`); return; }
    window.open(data.signedUrl, "_blank");
  };

  window.delDoc = async (id) => {
    const d = (db.docs || []).find(x => x.id === id);
    if (!d || !canWrite()) return;
    if (!confirm(`Remove ${d.name}? This deletes the file.`)) return;
    await sb.storage.from("docs").remove([d.path]);
    db.docs = db.docs.filter(x => x.id !== id);
    await save(`Removed ${d.name}`);
    route();
  };

  const kb = (n) => n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
  function docCell(kind, key, id) {
    const w = canWrite();
    const list = docsFor(kind, key, id);
    const chips = list.map(d => `<span class="chip" title="${h(d.name)} · ${kb(d.size)} · ${h(d.by)}"><a href="#" onclick="openDoc(${d.id});return false">${h(d.name.length > 18 ? d.name.slice(0, 16) + "…" : d.name)}</a>${w ? `<button class="x" onclick="delDoc(${d.id})" title="Remove">×</button>` : ""}</span>`).join("");
    const add = w && (DOC_KINDS[kind].many || !list.length)
      ? `<button class="addf" onclick="pickDoc('${kind}','${key}',${id})" title="Upload ${DOC_KINDS[kind].label}">+</button>` : "";
    return `<td class="dcell">${chips || (w ? "" : '<span class="note">—</span>')}${add}</td>`;
  }

  pages.docs = () => {
    const w = canWrite();
    const pos = [...db.pos].sort((a, b) => a.poNo.localeCompare(b.poNo));
    const missing = pos.filter(p => !docsFor("invoice", "po", p.id).length).length;
    return `<h1>Documents</h1>
    <div class="kpis"><div class="kpi"><div class="l">Purchase orders</div><div class="v">${pos.length}</div></div><div class="kpi"><div class="l">Files stored</div><div class="v">${(db.docs || []).length}</div></div><div class="kpi${missing ? " warn" : ""}"><div class="l">No tax invoice yet</div><div class="v">${missing}</div></div></div>
    <table><thead><tr><th>PO no</th><th>Vendor</th><th>PO date</th><th class="n">Order value</th>
      <th>PO</th><th>Proforma</th><th>Payment receipts</th><th>Tax invoice</th></tr></thead><tbody>
    ${pos.map(p => `<tr${docsFor("invoice", "po", p.id).length ? "" : ' class="noinv"'}>
      <td><a href="#" class="polink" onclick="printPo(${p.id});return false">${h(p.poNo)}</a></td>
      <td>${h((vendor(p.vendorId) || {}).name)}</td><td>${dmy(p.date)}</td><td class="n">${inr(poValue(p))}</td>
      ${docCell("po", "po", p.id)}${docCell("proforma", "po", p.id)}${docCell("receipt", "po", p.id)}${docCell("invoice", "po", p.id)}
    </tr>`).join("")}
    ${pos.length ? "" : '<tr><td colspan="8" class="note">No purchase orders yet.</td></tr>'}
    </tbody></table>
    <h2 style="margin-top:26px">Quotations and delivery challans</h2>
    <table><thead><tr><th>Req no</th><th>Item</th><th>Vendor</th><th>Quotations</th><th>Delivery challans</th></tr></thead><tbody>
    ${db.requests.filter(r => r.status !== "Cancelled").sort((a, b) => a.reqNo.localeCompare(b.reqNo)).map(r => {
      const c = chosen(r) || {};
      return `<tr><td>${h(r.reqNo)}</td><td>${h(r.item)}</td><td>${h((vendor(c.vendorId) || {}).name || "")}</td>
      ${docCell("quotation", "req", r.id)}${docCell("challan", "req", r.id)}</tr>`;
    }).join("")}
    </tbody></table>`;
  };

  /* ---------- DELIVERIES ---------- */
  const DSTAT = ["Not ordered", "Ordered", "Dispatched", "Part received", "Received"];
  // delivery log: each item can arrive in several lots; r.recd = [{date, qty, note}]
  const recdLog = (r) => r.recd || (Number(r.qtyRecd) > 0 ? [{ date: r.receivedOn || "", qty: Number(r.qtyRecd) }] : []);
  const recdQty = (r) => recdLog(r).reduce((s, x) => s + Number(x.qty || 0), 0);
  const syncRecd = (r) => { const log = r.recd || []; const q = log.reduce((s, x) => s + Number(x.qty || 0), 0); r.qtyRecd = q || ""; r.receivedOn = log.length ? log.map(x => x.date).sort().pop() : ""; if (q >= Number(r.qty || 0) && q > 0) r.delivery = "Received"; else if (q > 0) r.delivery = "Part received"; else if (r.delivery === "Received" || r.delivery === "Part received") r.delivery = ""; };
  const dstat = (r) => { const q = recdQty(r); if (q > 0) return q >= Number(r.qty || 0) ? "Received" : "Part received"; return r.delivery || (r.poId ? "Ordered" : "Not ordered"); };
  const dlate = (r) => { const s = dstat(r); return s !== "Received" && r.expectedOn && r.expectedOn < today(); };

  window.setDelivery = async (id, field, val) => {
    const r = db.requests.find(x => x.id === id); if (!r || !canWrite()) return;
    if (field === "delivery") {
      if (recdQty(r) > 0 && val !== dstat(r)) { alert("This item already has deliveries recorded. Remove them (× next to each lot) to change the status."); route(); return; }
      if (val === "Received") { r.recd = [{ date: today(), qty: Number(r.qty || 0) }]; syncRecd(r); }
      else { r.delivery = val; r.receivedOn = ""; }
    } else r[field] = val;
    await save(`${r.reqNo} delivery ${field === "delivery" ? val : field + " " + val}`);
    route();
  };
  window.addRecd = (id) => {
    const r = db.requests.find(x => x.id === id); if (!r || !canWrite()) return;
    const left = Math.max(0, Number(r.qty || 0) - recdQty(r));
    modal(`${r.reqNo} · ${r.item}`, `<div class="grid g2">${lab("Received on", inp("date", today(), 'type="date" required'))}${lab(`Qty received (${inr(left)} still to come)`, inp("qty", left || "", 'type="number" step="any" min="0" required'))}${lab("Note", inp("note", "", 'placeholder="Challan no, condition, shortfall"'), "w2")}</div><div class="bar"><button class="primary">Save</button><button type="button" onclick="closeModal()">Cancel</button></div>`,
      (fd) => { const qty = Number(fd.get("qty")); if (!(qty > 0)) { alert("Enter the quantity that arrived."); return false; } r.recd = recdLog(r).slice(); r.recd.push({ date: fd.get("date"), qty, note: fd.get("note").trim() }); syncRecd(r); save(`${r.reqNo} received ${inr(qty)} of ${inr(r.qty)}`); route(); });
  };
  window.delRecd = async (id, i) => {
    const r = db.requests.find(x => x.id === id); if (!r || !canWrite()) return;
    r.recd = recdLog(r).slice(); const x = r.recd.splice(i, 1)[0]; if (!x) return; syncRecd(r);
    await save(`${r.reqNo} removed a delivery of ${inr(x.qty)}`); route();
  };

  pages.deliveries = (q = {}) => {
    const w = canWrite();
    const term = (q.s || "").trim().toLowerCase();
    const rows = db.requests.filter(r => r.status !== "Cancelled" && r.poId && (!term || hits(term, r.item, r.reqNo, (po(r.poId) || {}).poNo, (vendor((chosen(r) || {}).vendorId) || {}).name, (chosen(r) || {}).brand)))
      .sort((a, b) => (a.expectedOn || "9999") .localeCompare(b.expectedOn || "9999") || a.reqNo.localeCompare(b.reqNo));
    const open = rows.filter(r => dstat(r) !== "Received");
    const late = rows.filter(dlate);
    const sel2 = (r) => w
      ? `<select onchange="setDelivery(${r.id},'delivery',this.value)">${DSTAT.map(s => `<option${s === dstat(r) ? " selected" : ""}>${s}</option>`).join("")}</select>`
      : h(dstat(r));
    const row = (r) => { const c = chosen(r) || {}; const p = po(r.poId) || {};
      return `<tr class="${dlate(r) ? "od" : ""}">
      <td>${h(r.reqNo)}</td><td>${h(p.poNo || "")}</td><td>${h((vendor(c.vendorId) || {}).name || "")}</td>
      <td>${h(r.item)}<div class="note">${h(c.brand || "")}</div></td>
      <td class="n">${h(r.qty)}</td>
      <td class="n">${inr(recdQty(r))} of ${inr(r.qty)}${w && dstat(r) !== "Received" ? ` <button onclick="addRecd(${r.id})" title="Record a delivery">+</button>` : ""}</td>
      <td>${w ? `<input type="date" value="${h(r.expectedOn || "")}" onchange="setDelivery(${r.id},'expectedOn',this.value)">` : dmy(r.expectedOn)}</td>
      <td>${sel2(r)}</td><td>${recdLog(r).map((x, i) => `<div>${inr(x.qty)} on ${dmy(x.date) || "?"}${x.note ? ` <span class="note">${h(x.note)}</span>` : ""}${w ? ` <a href="#" class="x" onclick="delRecd(${r.id},${i});return false" title="Remove this lot">×</a>` : ""}</div>`).join("")}</td>
      ${docCell("challan", "req", r.id)}</tr>`; };
    return `<h1>Deliveries</h1>
    <div class="bar">${sbox("deliveries", q, "Search PO, item or vendor")}${term ? `<span class="note">${rows.length} matching</span>` : ""}</div>
    <div class="kpis"><div class="kpi"><div class="l">Still to arrive</div><div class="v">${open.length}</div></div><div class="kpi${late.length ? " warn" : ""}"><div class="l">Overdue</div><div class="v">${late.length}</div></div><div class="kpi"><div class="l">Received</div><div class="v">${rows.length - open.length}</div></div></div>
    <table><thead><tr><th>Req no</th><th>PO no</th><th>Vendor</th><th>Item</th><th class="n">Qty</th><th class="n">Received</th><th>Expected</th><th>Status</th><th>Lots received</th><th>Challan</th></tr></thead>
    <tbody>${rows.map(row).join("") || '<tr><td colspan="10" class="note">Nothing ordered yet.</td></tr>'}</tbody></table>`;
  };

  /* ---------- INVENTORY ---------- */
  // Rows come from two places: requests that have deliveries recorded (stock data kept on r.inv), and manual entries in db.inventory
  const invRows = () => {
    const fromReq = db.requests.filter(r => r.status !== "Cancelled" && recdQty(r) > 0).map(r => { const c = chosen(r) || {}; const inv = r.inv || {}; const log = recdLog(r); return { key: "r" + r.id, src: "req", id: r.id, reqNo: r.reqNo, poNo: (po(r.poId) || {}).poNo || "", item: r.item, brand: c.brand || "", vendor: (vendor(c.vendorId) || {}).name || "", qtyIn: recdQty(r), date: log.map(x => x.date).filter(Boolean).sort()[0] || "", uses: inv.uses || [], location: inv.location || "", note: inv.note || "", unit: inv.unit || "" }; });
    const manual = (db.inventory || []).map(x => ({ key: "m" + x.id, src: "man", id: x.id, reqNo: "", poNo: x.poNo || "", item: x.item, brand: x.brand || "", vendor: (vendor(x.vendorId) || {}).name || x.vendorName || "", qtyIn: Number(x.qty || 0), date: x.date || "", uses: x.uses || [], location: x.location || "", note: x.note || "", unit: x.unit || "" }));
    return [...fromReq, ...manual].map(x => { x.used = x.uses.reduce((s, u) => s + Number(u.qty || 0), 0); x.left = Math.round((x.qtyIn - x.used) * 1000) / 1000; x.status = x.left <= 0 ? "Finished" : x.used > 0 ? "In use" : "In stock"; x.lastUsed = x.uses.map(u => u.date).sort().pop() || ""; return x; });
  };
  const invTarget = (key) => key[0] === "r" ? (db.requests.find(r => r.id === Number(key.slice(1))) || {}) : (db.inventory.find(x => x.id === Number(key.slice(1))) || {});
  const invStore = (key) => { const t = invTarget(key); if (key[0] === "r") { t.inv = t.inv || { uses: [] }; return t.inv; } return t; };

  window.useInv = (key) => {
    if (!canWrite()) return; const row = invRows().find(x => x.key === key); if (!row) return;
    modal(`${row.item}`, `<div class="grid g2">${lab("Used on", inp("date", today(), 'type="date" required'))}${lab(`Qty used (${inr(row.left)} left)`, inp("qty", "", 'type="number" step="any" min="0" required'))}${lab("Note", inp("note", "", 'placeholder="Which experiment, who took it"'), "w2")}</div><div class="bar"><button class="primary">Save</button><button type="button" onclick="closeModal()">Cancel</button></div>`,
      (fd) => { const qty = Number(fd.get("qty")); if (!(qty > 0)) { alert("Enter the quantity used."); return false; } const st = invStore(key); st.uses = st.uses || []; st.uses.push({ date: fd.get("date"), qty, note: fd.get("note").trim() }); save(`${row.item}: used ${inr(qty)}`); route(); });
  };
  window.delUse = async (key, i) => { if (!canWrite()) return; const st = invStore(key); const x = (st.uses || []).splice(i, 1)[0]; if (!x) return; await save(`Removed a usage of ${inr(x.qty)}`); route(); };
  window.editInv = (key) => {
    if (!canWrite()) return;
    const isNew = !key, man = isNew || key[0] === "m";
    const x = isNew ? { item: "", brand: "", vendorId: "", poNo: "", qty: "", unit: "", date: today(), location: "", note: "" } : (man ? invTarget(key) : invStore(key));
    const r = !isNew && !man ? invTarget(key) : null;
    modal(isNew ? "Add inventory" : `${man ? x.item : r.item}`, `<div class="grid g2">
      ${man ? lab("Item", inp("item", x.item, 'required placeholder="Name, pack size, grade"'), "w2") + lab("Brand", inp("brand", x.brand)) + lab("Vendor", sel("vendorId", vendorOpts(), x.vendorId)) + lab("PO no (if any)", inp("poNo", x.poNo)) + lab("Qty received", inp("qty", x.qty, 'type="number" step="any" required')) + lab("Received on", inp("date", x.date, 'type="date" required')) : ""}
      ${lab("Unit (bottle, box, kg…)", inp("unit", x.unit))}${lab("Stored at", inp("location", x.location, 'placeholder="Fridge 2, shelf B"'))}
      ${lab("Note", inp("note", x.note), "w2")}</div><div class="bar"><button class="primary">Save</button>${man && !isNew ? `<button type="button" onclick="delInv(${x.id})">Delete</button>` : ""}<button type="button" onclick="closeModal()">Cancel</button></div>`,
      (fd) => { if (man) { if (isNew) { x.id = nid(); x.uses = []; db.inventory.push(x); } Object.assign(x, { item: fd.get("item").trim(), brand: fd.get("brand").trim(), vendorId: fd.get("vendorId") ? Number(fd.get("vendorId")) : "", poNo: fd.get("poNo").trim(), qty: Number(fd.get("qty")), date: fd.get("date") }); }
        Object.assign(x, { unit: fd.get("unit").trim(), location: fd.get("location").trim(), note: fd.get("note").trim() }); save(`Inventory ${isNew ? "added" : "edited"}: ${man ? x.item : r.item}`); route(); });
  };
  window.delInv = async (id) => { if (!canWrite() || !confirm("Remove this inventory entry?")) return; db.inventory = db.inventory.filter(x => x.id !== id); close(); await save("Removed an inventory entry"); route(); };

  pages.inventory = (q = {}) => {
    const w = canWrite();
    const term = (q.s || "").trim().toLowerCase();
    const all = invRows();
    const rows = all.filter(x => !term || hits(term, x.item, x.brand, x.poNo, x.reqNo, x.vendor, x.location, x.status)).sort((a, b) => (a.status === "Finished") - (b.status === "Finished") || (b.date || "").localeCompare(a.date || ""));
    const fin = all.filter(x => x.status === "Finished");
    const row = (x) => `<tr class="${x.status === "Finished" ? "od" : ""}">
      <td class="actions">${w ? `${x.left > 0 ? `<button onclick="useInv('${x.key}')" title="Record usage">Use</button>` : ""}<button onclick="editInv('${x.key}')">Edit</button>` : ""}</td>
      <td>${dmy(x.date)}</td><td>${h(x.poNo)}${x.reqNo ? `<div class="note">${h(x.reqNo)}</div>` : ""}</td>
      <td>${h(x.item)}${x.brand ? `<div class="note">${h(x.brand)}</div>` : ""}</td><td>${h(x.vendor)}</td>
      <td class="n">${inr(x.qtyIn)}${x.unit ? ` <span class="note">${h(x.unit)}</span>` : ""}</td><td class="n">${inr(x.used)}</td><td class="n"><b>${inr(x.left)}</b></td>
      <td><span class="tag ${x.status.replace(" ", "")}">${x.status}</span></td><td>${h(x.location)}</td>
      <td>${x.uses.map((u, i) => `<div>${inr(u.qty)} on ${dmy(u.date) || "?"}${u.note ? ` <span class="note">${h(u.note)}</span>` : ""}${w ? ` <a href="#" class="x" onclick="delUse('${x.key}',${i});return false" title="Remove">×</a>` : ""}</div>`).join("")}</td>
      <td>${h(x.note)}</td></tr>`;
    return `<h1>Inventory</h1>
    <div class="bar">${sbox("inventory", q, "Search item, PO, vendor or location")}${term ? `<span class="note">${rows.length} matching</span>` : ""}${w ? '<button class="primary" onclick="editInv(null)">+ Add inventory</button>' : ""}</div>
    <div class="kpis"><div class="kpi"><div class="l">Items in stock</div><div class="v">${all.length - fin.length}</div></div><div class="kpi${fin.length ? " warn" : ""}"><div class="l">Finished, to reorder</div><div class="v">${fin.length}</div></div><div class="kpi"><div class="l">Added by hand</div><div class="v">${(db.inventory || []).length}</div></div></div>
    <table><thead><tr><th></th><th>Entry date</th><th>PO no</th><th>Item</th><th>Vendor</th><th class="n">Qty in</th><th class="n">Used</th><th class="n">Left</th><th>Status</th><th>Stored at</th><th>Usage</th><th>Note</th></tr></thead>
    <tbody>${rows.map(row).join("") || '<tr><td colspan="12" class="note">Nothing in stock yet. Items appear here once a delivery is recorded on the Deliveries page, or add one by hand.</td></tr>'}</tbody></table>`;
  };

  /* ---------- REIMBURSEMENTS ---------- */
  const reimbOf = (id) => db.reimb.find(x => x.id === Number(id));
  const rmbOpts = () => [{ v: "", l: "none" }, ...db.reimb.map(x => ({ v: x.id, l: `${x.rmbNo} · ${x.person}` }))];
  const paidOnRmb = (id) => db.paymentsOut.filter(x => x.rmbId === id).reduce((s, x) => s + Number(x.amount), 0);
  const rmbBal = (x) => Math.round((Number(x.amount || 0) - paidOnRmb(x.id)) * 100) / 100;
  const rmbOutstanding = () => Math.round(db.reimb.reduce((s, x) => s + Math.max(0, rmbBal(x)), 0) * 100) / 100;
  const rmbStat = (x) => { const q = paidOnRmb(x.id), a = Number(x.amount || 0); return q <= 0 ? "Open" : q + 0.5 >= a ? "Settled" : "Part paid"; };
  const fyLabel = () => { const d = new Date(today() + "T00:00:00"); const y = d.getFullYear(); const a = d.getMonth() >= 3 ? y : y - 1; return `${a}-${String((a + 1) % 100).padStart(2, "0")}`; };
  const nextRmbNo = () => `RMB/${fyLabel()}/${String(db.reimb.reduce((m, x) => Math.max(m, Number(String(x.rmbNo || "").split("/").pop()) || 0), 0) + 1).padStart(3, "0")}`;

  window.editReimb = (id) => {
    if (!canWrite()) return;
    const x = id ? reimbOf(id) : { rmbNo: nextRmbNo(), date: today(), person: "", purpose: "", amount: "", category: "Reimbursements", note: "" };
    modal(id ? "Edit " + x.rmbNo : "New reimbursement", `<div class="grid g2">
      ${lab("Reimbursement no", inp("rmbNo", x.rmbNo, "required"))}${lab("Date of expense", inp("date", x.date, 'type="date" required'))}
      ${lab("Paid by", inp("person", x.person, 'required placeholder="Who spent the money"'))}${lab("Amount", inp("amount", x.amount, 'type="number" step="any" required'))}
      ${lab("What it was for", inp("purpose", x.purpose, 'required placeholder="Conference fee, travel, courier"'), "w2")}
      ${lab("Broad category", sel("category", [{ v: "", l: "pick" }, ...db.categories.map(c => ({ v: c, l: c }))], x.category, "required"))}${lab("Note", inp("note", x.note))}</div>
      <div class="bar"><button class="primary">Save</button>${id ? `<button type="button" onclick="delReimb(${id})">Delete</button>` : ""}<button type="button" onclick="closeModal()">Cancel</button></div>`,
      (fd) => { if (!id) { x.id = nid(); db.reimb.push(x); } Object.assign(x, { rmbNo: fd.get("rmbNo").trim(), date: fd.get("date"), person: fd.get("person").trim(), amount: Number(fd.get("amount")), purpose: fd.get("purpose").trim(), category: fd.get("category"), note: fd.get("note").trim() }); save(`Reimbursement ${x.rmbNo} ${id ? "edited" : "added"} for ${x.person}`); route(); });
  };
  window.delReimb = async (id) => { if (!canWrite() || !confirm("Remove this reimbursement? Payments already recorded against it stay.")) return; const x = reimbOf(id); db.reimb = db.reimb.filter(y => y.id !== id); close(); await save(`Removed reimbursement ${x ? x.rmbNo : ""}`); route(); };

  pages.reimbursements = (q = {}) => {
    const w = canWrite();
    const term = (q.s || "").trim().toLowerCase();
    const rows = db.reimb.filter(x => !term || hits(term, x.rmbNo, x.person, x.purpose, x.category, x.note, rmbStat(x))).sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
    const r2 = (v) => Math.round(v * 100) / 100;
    const claimed = r2(rows.reduce((s, x) => s + Number(x.amount || 0), 0));
    const paid = r2(rows.reduce((s, x) => s + paidOnRmb(x.id), 0));
    const out = r2(rows.reduce((s, x) => s + Math.max(0, rmbBal(x)), 0));
    return `<h1>Reimbursements</h1>
    <div class="bar">${sbox("reimbursements", q, "Search person, purpose or number")}${term ? `<span class="note">${rows.length} matching</span>` : ""}${w ? '<button class="primary" onclick="editReimb(null)">+ Add reimbursement</button>' : ""}</div>
    <div class="kpis"><div class="kpi"><div class="l">Total claimed</div><div class="v">₹${inr(claimed)}</div></div><div class="kpi"><div class="l">Paid back</div><div class="v">₹${inr(paid)}</div></div><div class="kpi${out ? " warn" : ""}"><div class="l">Outstanding</div><div class="v">₹${inr(out)}</div></div></div>
    <table><thead><tr><th></th><th>Rmb no</th><th>Date</th><th>Paid by</th><th>What it was for</th><th>Category</th><th class="n">Amount</th><th class="n">Paid</th><th class="n">Balance</th><th>Status</th><th>Note</th></tr></thead>
    <tbody>${rows.map(x => `<tr><td class="actions">${w ? `<button onclick="editReimb(${x.id})">Edit</button>` : ""}</td><td>${h(x.rmbNo)}</td><td>${dmy(x.date)}</td><td>${h(x.person)}</td><td>${h(x.purpose)}</td><td>${h(x.category)}</td><td class="n">${inr(x.amount)}</td><td class="n">${inr(paidOnRmb(x.id))}</td><td class="n"><b>${inr(rmbBal(x))}</b></td><td><span class="tag ${rmbStat(x).replace(" ", "")}">${rmbStat(x)}</span></td><td>${h(x.note)}</td></tr>`).join("") || `<tr><td colspan="11" class="note">No reimbursements recorded.</td></tr>`}
    <tr class="total"><td colspan="6">Total</td><td class="n">${inr(claimed)}</td><td class="n">${inr(paid)}</td><td class="n">${inr(out)}</td><td colspan="2"></td></tr></tbody></table>`;
  };

  /* ---------- LETTERHEAD ----------
     Carion Biomics letterhead, rebuilt from the Figma PDF.
     To change it, replace PO_LOGO / PO_HEAD / PO_FOOT below. Nothing else changes. */
  const PO_LOGO = "data:image/png;base64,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";
  const PO_HEAD = `<div class="lhead">
    <svg class="lrule" viewBox="0 0 1000 20" preserveAspectRatio="none"><rect x="0" y="16.5" width="1000" height="1.9" fill="#333"/><path d="M796 18.4 L830 3.5 L971 3.5 L1000 18.4 Z" fill="#333"/></svg>
    <div class="lrow">
      <img class="llogo" src="${PO_LOGO}" alt="Aayul">
      <div class="lco">
        <div class="lco1">Carion Biomics Pvt. Ltd.</div>
        <div><b>Registered Office:</b> Kh No 149/1 and 149/2</div>
        <div>Unit B-2, F/F Village Devli, New Delhi-110062</div>
        <div><b>CIN:</b> U72100DC2026PTC468859</div>
      </div>
    </div>
  </div>`;
  const PO_FOOT = `<div class="lfoot">
    <div class="lcorp"><b>Corporate Office:</b> C-10, Second Floor SDA Market, Opposite IIT Campus, New Delhi-110016</div>
    <div class="lbar"><b>Website:</b> www.aayul.com <span class="lsep">|</span> <b>Email:</b> ir@aayul.com <span class="lsep">|</span> <b>Ph. No. :</b> +91 87081 07781</div>
  </div>`;

  const CO_STATE_CODE = "07";
  const CO_STATE_NAME = "Delhi";
  const CO_NAME = "Carion Biomics Pvt. Ltd.";

  const ONES = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
  const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
  const under100 = (n) => n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? "-" + ONES[n % 10] : "");
  const under1000 = (n) => (n >= 100 ? ONES[Math.floor(n / 100)] + " hundred" + (n % 100 ? " and " : "") : "") + (n % 100 ? under100(n % 100) : "");
  function numWords(num) {
    num = Math.round(Number(num) * 100) / 100;
    const paise = Math.round((num - Math.floor(num)) * 100);
    let n = Math.floor(num);
    if (n === 0 && !paise) return "Rupees zero only";
    const parts = [];
    const crore = Math.floor(n / 10000000); n %= 10000000;
    const lakh = Math.floor(n / 100000); n %= 100000;
    const thou = Math.floor(n / 1000); n %= 1000;
    if (crore) parts.push(under1000(crore) + " crore");
    if (lakh) parts.push(under1000(lakh) + " lakh");
    if (thou) parts.push(under1000(thou) + " thousand");
    if (n) parts.push(under1000(n));
    let s = "Rupees " + parts.join(" ").replace(/\s+/g, " ").trim();
    if (paise) s += " and " + under100(paise) + " paise";
    return s.charAt(0).toUpperCase() + s.slice(1) + " only";
  }

  function poDoc(p) {
    const v = vendor(p.vendorId) || {};
    const rate = poRate(p);
    const incl = p.gstIncl !== false;
    const vState = String(v.gstin || "").trim().slice(0, 2);
    const inter = vState && vState !== CO_STATE_CODE;
    const items = db.requests.filter(r => r.poId === p.id && r.status !== "Cancelled");
    const r2 = (n) => Math.round(n * 100) / 100;
    const lines = items.map((r, i) => {
      const q = chosen(r) || {};
      const unit = (q.list === "" || q.list === null || q.list === undefined) ? 0 : Number(q.list) * (1 - Number(q.disc || 0) / 100);
      const g = (r.gst === undefined || r.gst === "") ? rate : Number(r.gst);
      return { n: i + 1, item: r.item, brand: q.brand || "", hsn: r.hsn || "", qty: r.qty, unit: r2(unit), amt: net(r, q), gst: g };
    });
    let taxable, bands;
    if (lines.length) {
      taxable = r2(lines.reduce((s, l) => s + l.amt, 0));
      const by = {};
      lines.forEach(l => { by[l.gst] = r2((by[l.gst] || 0) + l.amt); });
      bands = Object.keys(by).map(Number).sort((a, b) => a - b).map(g => ({ g, base: by[g], tax: r2(by[g] * g / 100) }));
    } else {
      const gross = Number(p.value || 0);
      taxable = incl ? r2(gross / (1 + rate / 100)) : gross;
      bands = [{ g: rate, base: taxable, tax: r2(taxable * rate / 100) }];
    }
    const tax = r2(bands.reduce((s, b) => s + b.tax, 0));
    const total = r2(taxable + tax);
    const on = (b) => bands.length > 1 ? ` <span class="on">on ${inr(b.base)}</span>` : "";
    const row = (l) => `<tr><td class="c">${l.n}</td><td>${h(l.item)}${l.brand ? `<div class="sub">${h(l.brand)}</div>` : ""}</td><td class="c">${h(l.hsn)}</td><td class="c">${h(l.qty)}</td><td class="c">${l.gst}%</td><td class="r">${inr(l.unit)}</td><td class="r">${inr(l.amt)}</td></tr>`;
    const body = lines.length ? lines.map(row).join("") : `<tr><td class="c">1</td><td>As per purchase order</td><td></td><td class="c">1</td><td class="c">${rate}%</td><td class="r">${inr(taxable)}</td><td class="r">${inr(taxable)}</td></tr>`;
    const taxRows = bands.map(b => inter
      ? `<tr><td>IGST @ ${b.g}%${on(b)}</td><td class="r">${inr(b.tax)}</td></tr>`
      : `<tr><td>CGST @ ${b.g / 2}%${on(b)}</td><td class="r">${inr(r2(b.tax / 2))}</td></tr><tr><td>SGST @ ${b.g / 2}%${on(b)}</td><td class="r">${inr(r2(b.tax - r2(b.tax / 2)))}</td></tr>`
    ).join("");
    const mismatch = false;
    const tr = (p.tranches || []).map((t) => `<div>${t.pct}% &nbsp;&middot;&nbsp; ${inr(Math.round(total * t.pct) / 100)} &nbsp;&middot;&nbsp; by ${dmy(t.date) || "date to be agreed"}</div>`).join("");
    return `<!doctype html><html><head><meta charset="utf-8"><title>PO ${h(p.poNo)}</title>
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;700&display=swap" rel="stylesheet">
    <style>@page{size:A4;margin:0}*{box-sizing:border-box}body{font:11.5px/1.5 "DM Sans",Poppins,"Segoe UI",system-ui,sans-serif;color:#15181f;margin:0}.sheet{width:210mm;min-height:297mm;margin:0 auto;position:relative;background:#fff;padding:42mm 14mm 30mm}@media screen{body{background:#e9ebef;padding:26px 10px}.sheet{box-shadow:0 1px 4px rgba(0,0,0,.16)}}.lhead{position:absolute;top:13.6mm;left:14.1mm;right:14.2mm}.lrule{display:block;width:100%;height:3.63mm}.lrow{display:flex;justify-content:space-between;align-items:flex-start;margin-top:5.7mm}.llogo{width:48.4mm;display:block}.lco{text-align:right;font-size:10.2px;line-height:14px;color:#0d0d0d}.lco1{font-size:11.8px;font-weight:700;margin-bottom:1.5px}.lco b{font-weight:700}.lfoot{position:absolute;bottom:5.3mm;left:0;right:0}.lcorp{text-align:center;font-size:10.2px;color:#0d0d0d;margin-bottom:3.7mm}.lcorp b,.lbar b{font-weight:700}.lbar{background:#333;color:#fff;font-size:10.5px;height:10.5mm;display:flex;align-items:center;justify-content:center;gap:9px;-webkit-print-color-adjust:exact;print-color-adjust:exact}.lsep{color:#8d8d8d}h1{font-size:13px;letter-spacing:2.2px;text-transform:uppercase;text-align:center;margin:0 0 14px;font-weight:600}.meta{display:flex;justify-content:space-between;font-size:11.5px;margin-bottom:13px}.two{display:flex;gap:24px;margin-bottom:15px}.two > div{flex:1;border:1px solid #d9dde6;padding:8px 10px}.cap{font-size:9px;letter-spacing:1px;text-transform:uppercase;color:#71798c;margin-bottom:3px}.nm{font-weight:600}table{width:100%;border-collapse:collapse;font-size:11px}th{background:#f1f3f7;text-align:left;padding:6px 8px;border:1px solid #d9dde6;font-weight:600;font-size:9.5px;letter-spacing:.5px;text-transform:uppercase;-webkit-print-color-adjust:exact;print-color-adjust:exact}td{padding:6px 8px;border:1px solid #d9dde6;vertical-align:top}td.c{text-align:center}td.r{text-align:right}.sub{color:#71798c;font-size:10px;margin-top:1px}.on{color:#8b92a3;font-size:9.5px;font-weight:400}.tot{width:262px;margin-left:auto;margin-top:-1px}.tot td{border:none;border-bottom:1px solid #eceef3;padding:5px 8px}.tot tr:last-child td{border-bottom:none;border-top:1.4px solid #15181f;font-weight:600;font-size:12.5px;padding-top:7px}.words{margin-top:11px;font-size:11px}.words b,.sched b{font-weight:600}.sched{margin-top:16px;font-size:11px}.sign{margin-top:40px;text-align:right;font-size:11px}.sigline{display:block;border-top:1px solid #15181f;padding-top:5px;margin:46px 0 0 auto;width:196px;text-align:center}.ctl{position:fixed;top:12px;right:12px;display:flex;gap:8px;z-index:9}.ctl button{font:12px "DM Sans",system-ui;padding:8px 15px;border:1px solid #333;background:#333;color:#fff;border-radius:5px;cursor:pointer}.ctl button.g{background:#fff;color:#333}@media print{.noprint,.ctl{display:none!important}}.warn{background:#FFF8E8;border:1px solid #E8C97A;color:#6B4E0E;padding:8px 11px;border-radius:4px;font-size:11px;margin-bottom:14px}</style></head><body>
    <div class="ctl noprint"><button onclick="window.print()">Save as PDF</button><button class="g" onclick="window.close()">Close</button></div>
    <div class="sheet">
    ${PO_HEAD}
    ${mismatch ? `<div class="warn noprint"><b>Check before sending.</b> The items add up to ${inr(total)}, but the order value in the tracker is ${inr(Number(p.value || 0))}, a difference of ${inr(Math.abs(total - Number(p.value || 0)))}. This note does not print.</div>` : ""}
    <h1>Purchase Order</h1>
    <div class="meta"><div><b>PO no:</b> ${h(p.poNo)}</div><div><b>Date:</b> ${dmy(p.date)}</div></div>
    <div class="two">
      <div><div class="cap">Vendor</div><div class="nm">${h(v.name || "")}</div>${v.gstin ? `<div>GSTIN: ${h(v.gstin)}</div>` : ""}${v.contact ? `<div>${h(v.contact)}</div>` : ""}</div>
      <div><div class="cap">Bill and ship to</div><div class="nm">${CO_NAME}</div><div>Place of supply: ${CO_STATE_NAME} (${CO_STATE_CODE})</div></div>
    </div>
    <table><thead><tr><th style="width:28px">#</th><th>Description</th><th style="width:60px">HSN</th><th style="width:38px">Qty</th><th style="width:42px">GST</th><th style="width:80px">Rate</th><th style="width:92px">Amount</th></tr></thead><tbody>${body}</tbody></table>
    <table class="tot"><tr><td>Taxable value</td><td class="r">${inr(taxable)}</td></tr>${taxRows}<tr><td>Total</td><td class="r">${inr(total)}</td></tr></table>
    <div class="words"><b>Amount in words:</b> ${h(numWords(total))}</div>
    ${tr ? `<div class="sched"><b>Payment schedule</b>${tr}</div>` : ""}
    <div class="sign">For <b>${CO_NAME}</b><div class="sigline">Authorised signatory</div></div>
    ${PO_FOOT}
    </div></body></html>`;
  }

  window.printPo = (id) => {
    const p = po(id);
    if (!p) return;
    const w = window.open("", "_blank");
    if (!w) { alert("Your browser blocked the popup. Allow popups for this site and try again."); return; }
    w.document.write(poDoc(p));
    w.document.close();
  };

  window.toggleSide = () => { const c = $(".shell").classList.toggle("collapsed"); localStorage.setItem("aayul-side", c ? "1" : "0"); };
  if (localStorage.getItem("aayul-side") === "1") $(".shell").classList.add("collapsed");
  window.addEventListener("hashchange", route);
  window.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
  boot();
})();
