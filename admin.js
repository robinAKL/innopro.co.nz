const roles = {
  it: {
    title: "IT Director",
    description: "Connection setup, company knowledge and submitting expenses.",
    permissions: ["Review mail and storage connection status", "Maintain the knowledge library", "Submit reimbursement requests"]
  },
  finance: {
    title: "Finance Director",
    description: "Review reimbursement requests and support commercial follow-up.",
    permissions: ["Review and approve submitted expenses", "Record a sample payment status", "Submit reimbursement requests"]
  }
};

const expenseItems = [
  {
    id: "DEMO-01",
    description: "Travel to client workshop",
    category: "travel",
    amount: 126.4,
    date: "2026-10-21",
    submitter: "You",
    submitter_id: "preview-you",
    receipt: "Receipt attached",
    status: "submitted",
    gst_amount: 16.49,
    events: [{ action: "submitted", at: "2026-10-22T09:10:00Z", actor: "You", note: "Submitted for review" }]
  },
  {
    id: "DEMO-02", description: "Project planning software", category: "software_subscription", amount: 48.3,
    date: "2026-10-19", submitter: "Your partner", submitter_id: "preview-partner", receipt: "Receipt attached", status: "approved",
    gst_amount: 6.30, events: [
      { action: "submitted", at: "2026-10-20T01:30:00Z", actor: "Your partner", note: "Submitted for review" },
      { action: "approved", at: "2026-10-20T03:15:00Z", actor: "You", note: "Approved" }
    ]
  },
  {
    id: "DEMO-03", description: "Client meeting lunch", category: "meals_entertainment", amount: 72.8,
    date: "2026-10-18", submitter: "You", submitter_id: "preview-you", receipt: "No receipt attached", status: "rejected",
    gst_amount: 9.50, rejection_reason: "Please add the attendee names.", events: [
      { action: "submitted", at: "2026-10-19T00:30:00Z", actor: "You", note: "Submitted for review" },
      { action: "rejected", at: "2026-10-19T04:15:00Z", actor: "Your partner", note: "Please add the attendee names." }
    ]
  }
];

const screenNames = {
  overview: "Overview",
  mail: "Mail",
  knowledge: "Knowledge base",
  expenses: "Expenses"
};

// One line under/next to the page name: what the page is for (T-53).
const screenSubtitles = {
  overview: "Connections and the latest activity across the workspace",
  mail: "Your mailbox and the shared hello@ inbox · AI drafts, you decide what to send",
  knowledge: "Company and client documents, turned into searchable, cited knowledge",
  expenses: "Submit receipts, approve your partner’s claims, trace every total"
};

const roleSelect = document.querySelector("#role-select");
const pageTitle = document.querySelector("#page-title");
const roleDescription = document.querySelector("#role-description");
const permissionList = document.querySelector("#permission-list");
const expenseTable = document.querySelector("#expense-table");
const overviewExpense = document.querySelector("#overview-expense");
const roleHint = document.querySelector("#expense-role-hint");
const actionStatus = document.querySelector("#action-status");
const expenseDialog = document.querySelector("#expense-dialog");
const expenseForm = document.querySelector("#expense-form");
const formError = document.querySelector("#expense-form-error");
const expenseState = { live: false, view: "mine", drilldown: false, submitAfterSave: true, version: "", items: [], summary: null, filters: { status: "", category: "", submitter: "", month: "", date_from: "", date_to: "", q: "", page: 1 }, receipt: null, editing: null, checks: [] };
let expenseRefreshTimer = null;
const expenseCategoryLabels = { travel: "Travel", accommodation: "Accommodation", meals_entertainment: "Meals & entertainment", software_subscription: "Software subscription", hardware: "Hardware", office_supplies: "Office supplies", telecom: "Telecom", professional_services: "Professional services", training: "Training", marketing: "Marketing", vehicle_fuel: "Vehicle & fuel", parking: "Parking", other: "Other" };
const expenseStatusLabels = { draft: "Draft", submitted: "Awaiting approval", approved: "Approved", rejected: "Needs changes", paid: "Paid" };

function currentRole() {
  return roleSelect.value === "finance" ? "finance" : "it";
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[character]));
}

function renderRole() {
  const role = roles[currentRole()];
  roleDescription.textContent = role.description;
  permissionList.replaceChildren(...role.permissions.map((permission) => {
    const item = document.createElement("li");
    item.textContent = permission;
    return item;
  }));
  renderExpenses();
}

const expenseOwns = (item) => item?.mine !== undefined ? Boolean(item.mine) : expenseState.live ? item?.submitter_id === expenseState.me?.oid : item?.submitter_id === (currentRole() === "it" ? "preview-you" : "preview-partner");
function expenseCan(item, action) {
  if (expenseState.live) return Boolean(item?.can?.[action]);
  const own = expenseOwns(item), status = expenseStatus(item);
  const preview = {
    edit: own && ["draft", "rejected"].includes(status),
    submit: own && ["draft", "rejected"].includes(status),
    withdraw: own && status === "submitted",
    discard: own && ["draft", "rejected"].includes(status),
    approve: !own && status === "submitted",
    reject: !own && status === "submitted",
    paid: !own && status === "approved",
    attach: own && status !== "discarded"
  };
  return Boolean(preview[action]);
}

const expenseMoney = (value) => new Intl.NumberFormat("en-NZ", { style: "currency", currency: "NZD" }).format(Number(value || 0));
const expenseApi = async (path, options) => {
  const response = await fetch(path, Object.assign({ credentials: "same-origin" }, options || {}));
  if (!response.ok) { let detail = response.status + ""; try { detail = (await response.json()).detail || detail; } catch (e) { /* non-json */ } throw new Error(detail); }
  if (response.status === 204) return null;
  const type = response.headers.get("content-type") || "";
  return type.includes("json") ? response.json() : response;
};

function expenseStatus(item) { return String(item.status || "draft").toLowerCase(); }
function expenseOwner(item) { return item.submitter_name || item.submitter || item.person_name || "Team member"; }
function expenseCategory(item) { const value = item.category || item.suggested_category || "other"; return expenseCategoryLabels[value] || value.replace(/_/g, " "); }
function expenseNormalize(item) { return Object.assign({}, item, { id: item.id || item.ref, date: item.expense_date || item.date || item.issue_date, amount: item.amount_nzd ?? item.amount ?? item.total_amount, merchant_name: item.merchant_name || item.merchant || "", description: item.description || item.merchant || item.merchant_name || "Expense", submitter_id: item.submitter || item.submitter_id, events: item.events || item.history || item.expense_events || [], receipt_name: item.receipt_name || "" }); }
function expenseEntries() { return expenseState.live ? expenseState.items : expenseItems; }
function expenseIsMine(item) { return expenseOwns(item); }

function expenseStatusChip(item) {
  const status = expenseStatus(item);
  return '<span class="status-chip" data-state="' + escapeHtml(status) + '">' + escapeHtml(expenseStatusLabels[status] || status) + '</span>';
}

function expenseEventLabel(event) {
  const action = event.action || event.to_status || event.status || "updated";
  const actor = event.actor_name || event.actor || event.by_name || "Team member";
  const at = event.created_at || event.at || event.occurred_at;
  const when = at && !Number.isNaN(Date.parse(at)) ? new Intl.DateTimeFormat("en-NZ", { dateStyle: "medium", timeStyle: "short" }).format(new Date(at)) : "Recorded";
  return '<li><span><strong>' + escapeHtml(expenseStatusLabels[action] || action.replace(/_/g, " ")) + '</strong><small>' + escapeHtml(actor) + ' · ' + escapeHtml(when) + '</small></span><span class="expense-event-note">' + escapeHtml(event.note || event.reason || "") + '</span></li>';
}

function expenseActionButtons(item, mode) {
  if (mode === "summary") return "";
  const button = (action, label, style) => '<button class="button ' + style + ' button-small" data-expense-action="' + action + '" data-id="' + escapeHtml(item.id) + '" type="button">' + label + '</button>';
  const actions = [];
  if (expenseCan(item, "edit")) actions.push(button("edit", expenseStatus(item) === "rejected" ? "Edit &amp; resubmit" : "Edit draft", "button-secondary"));
  if (expenseCan(item, "submit")) actions.push(button("submit", "Submit for approval", "button-secondary"));
  if (expenseCan(item, "withdraw")) actions.push(button("withdraw", "Withdraw", "button-secondary"));
  if (expenseCan(item, "discard")) actions.push(button("discard", "Discard", "button-danger"));
  if (mode === "approvals" && expenseCan(item, "approve")) actions.push(button("approve", "Approve", "button-secondary"));
  if (mode === "approvals" && expenseCan(item, "reject")) actions.push(button("reject", "Request changes", "button-danger"));
  if (expenseCan(item, "paid")) actions.push(button("paid", "Record paid off-system", "button-secondary"));
  if (expenseCan(item, "attach")) actions.push(button("attach", "Add supporting document", "button-secondary"));
  return actions.length ? '<div class="expense-actions">' + actions.join("") + '</div>' : "";
}

function expenseCard(item, mode) {
  const status = expenseStatus(item);
  const events = item.events || item.history || item.expense_events || [];
  const receipt = item.receipt_name || item.receipt || item.receipt_filename || (item.has_receipt ? "Receipt attached" : "No receipt");
  const receiptLink = item.has_receipt && item.id ? '<a class="expense-receipt-link" href="/api/expenses/' + encodeURIComponent(item.id) + '/receipt" target="_blank" rel="noopener">Open receipt</a>' : '<span>' + escapeHtml(receipt) + '</span>';
  const canSeeReview = mode === "approvals" && !expenseIsMine(item);
  const attachments = item.attachments || [];
  const attachmentsView = attachments.length ? '<details class="expense-attachments"><summary>Supporting documents <span>(' + attachments.length + ')</span></summary><ul>' + attachments.map((attachment) => {
    const uploadedAt = attachment.created_at && !Number.isNaN(Date.parse(attachment.created_at)) ? new Intl.DateTimeFormat("en-NZ", { dateStyle: "medium", timeStyle: "short" }).format(new Date(attachment.created_at)) : "Time unavailable";
    return '<li><a href="/api/expenses/' + encodeURIComponent(item.id) + '/attachments/' + encodeURIComponent(attachment.id) + '" target="_blank" rel="noopener">' + escapeHtml(attachment.file_name) + '</a><small>' + escapeHtml(attachment.uploaded_by_name || "Team member") + ' · ' + escapeHtml(uploadedAt) + '</small></li>';
  }).join("") + '</ul></details>' : "";
  return '<article class="expense-card" data-expense-card="' + escapeHtml(item.id) + '"><div class="expense-card-main"><div class="expense-card-title"><div><h4>' + escapeHtml(item.merchant_name || item.description || "Expense") + '</h4><p>' + escapeHtml(item.description || item.merchant_name || "") + '</p></div>' + expenseStatusChip(item) + '</div><div class="expense-card-meta"><span>' + escapeHtml(expenseCategory(item)) + '</span><span>' + escapeHtml(item.date || item.issue_date || "Date not set") + '</span>' + receiptLink + (mode !== "mine" ? '<span>By ' + escapeHtml(expenseOwner(item)) + '</span>' : "") + '</div></div><div class="expense-card-total"><strong>' + expenseMoney(item.amount ?? item.total_amount) + '</strong>' + (item.gst_amount ? '<small>GST ' + expenseMoney(item.gst_amount) + '</small>' : "") + '</div>' + expenseActionButtons(item, mode) + attachmentsView + (canSeeReview ? '<details class="expense-review-note"><summary>Review details</summary><p>' + escapeHtml(item.review_note || item.description || "Check receipt and category before approving.") + '</p></details>' : "") + '<details class="expense-history"><summary>History <span>(' + events.length + ')</span></summary><ol>' + (events.length ? events.map(expenseEventLabel).join("") : '<li><span><strong>' + escapeHtml(expenseStatusLabels[status] || status) + '</strong><small>History will appear as this expense moves through review.</small></span></li>') + '</ol></details></article>';
}

function expenseFiltered(items) {
  const statuses = expenseState.filters.status ? expenseState.filters.status.split(",").map((value) => value.trim()).filter(Boolean) : [];
  const query = expenseState.filters.q.trim().toLowerCase();
  return items.filter((item) => (!statuses.length || statuses.includes(expenseStatus(item))) && (!expenseState.filters.category || (item.category || item.suggested_category) === expenseState.filters.category) && (!expenseState.filters.submitter || String(item.submitter_id || "") === expenseState.filters.submitter) && (!expenseState.filters.month || String(item.date || item.issue_date || "").startsWith(expenseState.filters.month)) && (!expenseState.filters.date_from || String(item.date || "") >= expenseState.filters.date_from) && (!expenseState.filters.date_to || String(item.date || "") <= expenseState.filters.date_to) && (!query || [item.description, item.merchant_name, expenseOwner(item), item.id].join(" ").toLowerCase().includes(query)));
}

function renderExpenses() {
  const all = expenseEntries();
  const mine = all.filter(expenseIsMine);
  const approvals = all.filter((item) => expenseCan(item, "approve") || expenseCan(item, "reject") || expenseCan(item, "paid"));
  const reviewCount = all.filter((item) => expenseCan(item, "approve") || expenseCan(item, "reject")).length;
  const mineRows = expenseFiltered(expenseState.drilldown ? all : mine);
  const mineList = document.querySelector("#expense-mine-list");
  const approvalList = document.querySelector("#expense-approval-list");
  if (!mineList) return;
  document.querySelector("#expense-mine-heading").textContent = expenseState.drilldown ? "Filtered expense records" : "My expenses";
  document.querySelector("#expense-mine-subtitle").textContent = expenseState.drilldown ? "Summary selection · every row links to its source receipt and history." : "Your submissions, receipts and status history.";
  mineList.innerHTML = mineRows.length ? mineRows.map((item) => expenseCard(item, expenseState.drilldown ? "summary" : "mine")).join("") : '<div class="expense-empty"><strong>No expenses match this view.</strong><span>Upload a receipt or add an expense to start a record.</span></div>';
  approvalList.innerHTML = approvals.length ? approvals.map((item) => expenseCard(item, "approvals")).join("") : '<div class="expense-empty"><strong>Nothing waiting for your review.</strong><span>New submissions from your partner will appear here.</span></div>';
  document.querySelector("#expense-approval-count").textContent = String(reviewCount);
  document.querySelector("#expense-approval-total").textContent = reviewCount + (reviewCount === 1 ? " expense awaiting review" : " expenses awaiting review") + (approvals.length > reviewCount ? " · approved claims below can be marked paid" : "");
  const navCount = document.querySelector("#expense-nav-count"); navCount.textContent = reviewCount; navCount.hidden = !reviewCount;
  const summary = document.querySelector("#expense-summary-content");
  renderExpenseSummary(summary, all);
  const latest = all[all.length - 1];
  if (latest) overviewExpense.innerHTML = '<div class="expense-overview-row"><div class="expense-overview-what"><strong>' + escapeHtml(latest.merchant_name || latest.description) + '</strong><span>' + escapeHtml(expenseOwner(latest)) + ' · ' + escapeHtml(expenseCategory(latest)) + '</span></div><strong class="expense-overview-amount">' + expenseMoney(latest.amount ?? latest.total_amount) + '</strong>' + expenseStatusChip(latest) + '</div>';
}

function renderExpenseSummary(container, items) {
  if (!container) return;
  const from = document.querySelector("#expense-from").value;
  const to = document.querySelector("#expense-to").value;
  const dated = items.filter((item) => { const d = item.date || item.issue_date || ""; return (!from || d >= from) && (!to || d <= to); });
  const total = dated.reduce((sum, item) => sum + Number(item.amount ?? item.total_amount ?? 0), 0);
  const buckets = (keyFn) => { const out = new Map(); dated.forEach((item) => { const key = keyFn(item); const row = out.get(key) || { key, total: 0, count: 0 }; row.total += Number(item.amount ?? item.total_amount ?? 0); row.count++; out.set(key, row); }); return [...out.values()].sort((a, b) => b.total - a.total); };
  const monthRows = buckets((item) => String(item.date || item.issue_date || "Unknown").slice(0, 7));
  const categoryRows = buckets((item) => item.category || item.suggested_category || "other");
  const peopleRows = buckets((item) => item.submitter_id || expenseOwner(item));
  const statusRows = buckets(expenseStatus);
  if (expenseState.live) {
    const params = new URLSearchParams();
    if (from) params.set("date_from", from);
    if (to) params.set("date_to", to);
    expenseApi("/api/expenses/summary?" + params.toString()).then((data) => {
      expenseState.summary = data;
      const mapRows = (rows) => (rows || []).map((row) => ({ key: row.key, total: Number(row.amount_nzd || 0), count: row.count, filter: row.filter }));
      const byMonth = mapRows(data.by_month), byCategory = mapRows(data.by_category), byPerson = mapRows(data.by_person), byStatus = mapRows(data.by_status);
      const metricCard = (label, amount, count, filter) => '<button type="button" class="expense-metric" data-summary-filter="' + escapeHtml(JSON.stringify(filter || {})) + '"><span>' + escapeHtml(label) + '</span><strong>' + expenseMoney(amount) + '</strong><small>' + count + ' records · View details →</small></button>';
      const formatGroup = (title, rows, nameFn) => '<section class="expense-summary-group"><h4>' + title + '</h4><div class="expense-summary-rows">' + rows.map((row) => '<button type="button" class="expense-metric" data-summary-filter="' + escapeHtml(JSON.stringify(row.filter || {})) + '"><span>' + escapeHtml(nameFn(row)) + '</span><strong>' + expenseMoney(row.total) + '</strong><small>' + row.count + ' records · View details →</small></button>').join("") + '</div></section>';
      container.innerHTML = '<div class="expense-metrics">' + metricCard("All recorded expenses", data.total?.amount_nzd || 0, data.total?.count || 0, data.filter) + metricCard("Awaiting approval", byStatus.find((r) => r.key === "submitted")?.total || 0, byStatus.find((r) => r.key === "submitted")?.count || 0, { status: "submitted" }) + metricCard("GST recorded", data.total?.gst || 0, data.total?.count || 0, data.filter) + '</div>' + formatGroup("By month", byMonth, (r) => r.key) + formatGroup("By category", byCategory, (r) => expenseCategoryLabels[r.key] || r.key) + formatGroup("By person", byPerson, (r) => r.name || (expenseState.people || []).find((p) => p.oid === r.key)?.name || "Team member") + formatGroup("By status", byStatus, (r) => expenseStatusLabels[r.key] || r.key);
    }).catch(() => { /* list-derived preview remains visible */ });
  }
  const metric = (label, amount, filter) => '<button type="button" class="expense-metric" data-summary-filter="' + escapeHtml(JSON.stringify(filter)) + '"><span>' + escapeHtml(label) + '</span><strong>' + expenseMoney(amount) + '</strong><small>View matching expenses →</small></button>';
  const group = (title, rows, labelFn, filterName) => '<section class="expense-summary-group"><h4>' + escapeHtml(title) + '</h4><div class="expense-summary-rows">' + (rows.length ? rows.map((row) => metric(labelFn(row), row.total, { [filterName]: row.key })).join("") : '<p class="expense-summary-empty">No records in this range.</p>') + '</div></section>';
  const personLabel = (id) => (expenseState.people || []).find((p) => p.oid === id)?.name || expenseOwner(dated.find((i) => (i.submitter_id || expenseOwner(i)) === id) || {});
  container.innerHTML = '<div class="expense-metrics">' + metric("All recorded expenses", total, {}) + metric("Awaiting approval", statusRows.find((r) => r.key === "submitted")?.total || 0, { status: "submitted" }) + metric("Paid", statusRows.find((r) => r.key === "paid")?.total || 0, { status: "paid" }) + '</div>' + group("By month", monthRows, (r) => r.key, "month") + group("By category", categoryRows, (r) => expenseCategoryLabels[r.key] || r.key, "category") + group("By person", peopleRows, (r) => personLabel(r.key), "submitter") + group("By status", statusRows, (r) => expenseStatusLabels[r.key] || r.key, "status");
}

async function loadExpenses() {
  const status = document.querySelector("#expense-live-status");
  if (!expenseState.live) { status.textContent = "Preview mode · sample expenses only. Connect sign-in and the expenses API for live receipts, approvals and reporting."; renderExpenses(); return; }
  const params = new URLSearchParams({ scope: "all", page: String(expenseState.filters.page), size: "200" });
  if (expenseState.filters.status) params.set("status", expenseState.filters.status);
  if (expenseState.filters.category) params.set("category", expenseState.filters.category);
  if (expenseState.filters.submitter) params.set("submitter", expenseState.filters.submitter);
  if (expenseState.filters.month) params.set("month", expenseState.filters.month);
  if (expenseState.filters.date_from) params.set("date_from", expenseState.filters.date_from);
  if (expenseState.filters.date_to) params.set("date_to", expenseState.filters.date_to);
  if (expenseState.filters.q) params.set("q", expenseState.filters.q);
  try {
    const response = await expenseApi("/api/expenses?" + params.toString());
    expenseState.items = (Array.isArray(response) ? response : (response.items || response.expenses || [])).map(expenseNormalize);
    status.textContent = expenseState.items.length ? "Live expense records · changes are saved to the company workspace." : "Connected · no expense records yet.";
    renderExpenses();
  } catch (error) {
    status.textContent = "Could not load expenses: " + error.message;
    document.querySelector("#expense-mine-list").innerHTML = '<div class="expense-empty"><strong>Expenses could not be loaded.</strong><span>Refresh to try again. No changes were made.</span></div>';
    document.querySelector("#expense-approval-list").innerHTML = '<div class="expense-empty"><strong>Approvals could not be loaded.</strong><span>' + escapeHtml(error.message) + '</span></div>';
  }
}

async function expenseLoadLiveProfile() {
  try {
    const [meta, list, people, version] = await Promise.all([expenseApi("/api/expenses/meta"), expenseApi("/api/expenses?scope=all&page=1&size=200"), expenseApi("/api/people"), expenseApi("/api/expenses/version")]);
    expenseState.live = true;
    expenseState.me = meta.me || {};
    expenseState.people = people || [];
    expenseState.version = version.version || "";
    expenseState.items = (Array.isArray(list) ? list : (list.items || list.expenses || [])).map(expenseNormalize);
    document.body.dataset.expenses = "live";
    document.querySelector("#expense-live-status").textContent = "Live expense workspace · approvals and summary use saved company records.";
    document.querySelector(".preview-badge").textContent = "Signed in";
    const setText = (sel, text) => { const el = document.querySelector(sel); if (el) el.textContent = text; };
    setText("#expense-connection-status", "Connected");
    setText("#expense-connection-copy", "Receipts, approvals and payment records are saved to the company expense ledger.");
    setText("#recent-heading", "Latest reimbursement");
    const recentSub = document.querySelector("#recent-subtitle"); if (recentSub) recentSub.hidden = true;
    const expenseStatusLabel = document.querySelector("#expense-connection-status"); if (expenseStatusLabel) expenseStatusLabel.classList.remove("state-label-demo");
    renderExpenses();
    if (!expenseRefreshTimer) expenseRefreshTimer = window.setInterval(expensePollVersion, 10000);
  } catch (error) {
    expenseState.live = false;
    document.body.dataset.expenses = "preview";
    document.querySelector("#expense-live-status").textContent = "Preview mode · sample expense data only. Sign in and connect the expenses API to save receipts, approvals and reports.";
    renderExpenses();
  }
}

async function expensePollVersion() {
  if (!expenseState.live || document.visibilityState !== "visible") return;
  try {
    const latest = await expenseApi("/api/expenses/version");
    if (latest.version && latest.version !== expenseState.version) {
      expenseState.version = latest.version;
      await loadExpenses();
    }
  } catch (error) {
    document.querySelector("#expense-live-status").textContent = "Live refresh paused temporarily. Your last loaded records remain available.";
  }
}

document.querySelectorAll("[data-expense-view]").forEach((tab) => tab.addEventListener("click", () => {
  if (tab.dataset.expenseView === "mine" && expenseState.drilldown) {
    expenseState.drilldown = false;
    expenseState.filters = { status: "", category: "", submitter: "", month: "", date_from: "", date_to: "", q: "", page: 1 };
    document.querySelector("#expense-from").value = ""; document.querySelector("#expense-to").value = ""; document.querySelector("#expense-mine-status").value = "";
  }
  expenseSetView(tab.dataset.expenseView); if (expenseState.live) loadExpenses();
}));
document.querySelector("#expense-mine-status").addEventListener("change", (event) => {
  expenseState.filters.status = event.target.value;
  if (expenseState.live) loadExpenses(); else renderExpenses();
});
document.querySelectorAll("#expense-from, #expense-to").forEach((input) => input.addEventListener("change", () => { expenseState.filters.date_from = document.querySelector("#expense-from").value; expenseState.filters.date_to = document.querySelector("#expense-to").value; if (expenseState.live) loadExpenses(); else renderExpenses(); }));
document.querySelector("#expense-export").addEventListener("click", async () => {
  if (!expenseState.live) { actionStatus.textContent = "CSV export is available when the live expense service is connected."; return; }
  const params = new URLSearchParams(); ["date_from", "date_to", "month", "category", "submitter", "status", "q"].forEach((key) => { if (expenseState.filters[key]) params.set(key, expenseState.filters[key]); });
  try { const response = await fetch("/api/expenses/export.csv?" + params, { credentials: "same-origin" }); if (!response.ok) throw new Error(response.status + ""); const blob = await response.blob(); const link = document.createElement("a"); link.href = URL.createObjectURL(blob); link.download = "innopro-expenses.csv"; link.click(); URL.revokeObjectURL(link.href); }
  catch (error) { actionStatus.textContent = "CSV could not be exported: " + error.message; }
});

  document.querySelector("#expense-summary-content").addEventListener("click", (event) => {
  const button = event.target.closest("[data-summary-filter]"); if (!button) return;
  const filter = JSON.parse(button.dataset.summaryFilter);
  const query = Object.assign({}, filter);

    expenseState.filters = Object.assign({ status: "", category: "", submitter: "", month: "", date_from: "", date_to: "", q: "", page: 1 }, query);
  expenseState.drilldown = true;
  document.querySelector("#expense-from").value = expenseState.filters.month ? "" : (expenseState.filters.date_from || "");
  document.querySelector("#expense-to").value = expenseState.filters.month ? "" : (expenseState.filters.date_to || "");
  document.querySelector("#expense-mine-status").value = expenseState.filters.status;
  expenseSetView("mine");
  if (expenseState.live) loadExpenses(); else renderExpenses();
});

document.querySelector("#screen-expenses").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-expense-action]"); if (!button) return;
  const item = expenseEntries().find((expense) => String(expense.id) === button.dataset.id); if (!item) return;
  const action = button.dataset.expenseAction;
  if (action === "attach") {
    if (!expenseCan(item, "attach")) return;
    if (!expenseState.live) { actionStatus.textContent = "Supporting documents can be added when the live expense service is connected."; return; }
    const input = document.querySelector("#expense-support-file"); input.dataset.expenseId = item.id; input.value = ""; input.click(); return;
  }
  if (action === "edit") {
    if (!expenseCan(item, "edit")) return;
    expenseState.editing = item.id; expenseState.extraction = null; expenseState.submitAfterSave = expenseStatus(item) === "rejected"; document.querySelector("#expense-dialog-title").textContent = "Update expense"; document.querySelector("#expense-save").textContent = expenseState.submitAfterSave ? "Save and resubmit" : "Save draft"; document.querySelector("#expense-save-draft").hidden = !expenseState.submitAfterSave;
    document.querySelector("#expense-merchant").value = item.merchant || item.merchant_name || ""; document.querySelector("#expense-description").value = item.description || ""; document.querySelector("#expense-amount").value = item.amount ?? item.total_amount ?? ""; document.querySelector("#expense-date").value = item.date || item.issue_date || ""; document.querySelector("#expense-category").value = item.category || item.suggested_category || ""; expenseDialog.showModal(); return;
  }
  if (!expenseCan(item, action)) return;
  if (action === "discard" && !window.confirm("Discard this expense? This cannot be undone.")) return;
  if (action === "paid" && !window.confirm("Confirm the bank transfer was completed outside this app. This only records the paid status.")) return;
  const reason = action === "reject" ? window.prompt("Why does this expense need changes?") : null;
  if (action === "reject" && !reason?.trim()) return;
  const reference = action === "paid" ? window.prompt("Optional payment reference (for example, bank transaction ID)") : null;
  if (!expenseState.live) {
    const next = { submit: "submitted", withdraw: "draft", discard: "discarded", approve: "approved", reject: "rejected", paid: "paid" }[action];
    if (!next) return;
    item.status = next;
    if (action === "reject") item.reject_reason = reason.trim();
    if (action === "paid") item.paid_reference = reference?.trim() || "";
    item.events.push({ action, at: new Date().toISOString(), actor: currentRole() === "it" ? "You" : "Your partner", note: action === "reject" ? reason.trim() : action === "paid" && reference?.trim() ? "Off-system payment · " + reference.trim() : action === "paid" ? "Paid recorded off-system" : action });
    renderExpenses(); actionStatus.textContent = "Preview updated locally. No expense was saved or sent."; return;
  }
  try {
    const payload = action === "reject" ? { reason: reason.trim() } : action === "paid" ? { reference: reference?.trim() || null } : null;
    await expenseApi("/api/expenses/" + item.id + "/" + action, { method: "POST", ...(payload ? { headers: { "content-type": "application/json" }, body: JSON.stringify(payload) } : {}) });
    await loadExpenses(); actionStatus.textContent = action === "paid" ? "Paid status recorded. No money was transferred in this app." : action === "reject" ? "Expense returned for changes." : action === "approve" ? "Expense approved." : action === "withdraw" ? "Expense withdrawn." : action === "discard" ? "Expense discarded." : "Expense submitted.";
  } catch (error) { actionStatus.textContent = "Could not update expense: " + error.message; }
});

document.querySelector("#expense-support-file").addEventListener("change", async (event) => {
  const file = event.target.files?.[0], expenseId = event.target.dataset.expenseId;
  if (!file || !expenseId) return;
  const body = new FormData(); body.append("file", file);
  try {
    await expenseApi("/api/expenses/" + encodeURIComponent(expenseId) + "/attachments", { method: "POST", body });
    await loadExpenses(); actionStatus.textContent = "Supporting document added. The expense amount was not changed.";
  } catch (error) { actionStatus.textContent = "Could not add supporting document: " + error.message; }
  event.target.value = "";
});

expenseForm.addEventListener("submit", async (event) => {
  event.preventDefault(); if (!expenseForm.reportValidity()) return;
  const submitAfterSave = expenseState.submitAfterSave;
  const form = new FormData(expenseForm); const body = { merchant: String(form.get("merchant") || "").trim(), description: String(form.get("description") || "").trim(), amount: Number(form.get("amount")), expense_date: form.get("date"), category: form.get("category") };
  if (!body.description || !Number.isFinite(body.amount) || body.amount <= 0) { formError.textContent = "Enter a description and an amount greater than zero."; return; }
  if (submitAfterSave && !body.merchant) { formError.textContent = "Add or confirm the merchant before submitting this expense."; document.querySelector("#expense-merchant").focus(); return; }
  if (!expenseState.live) {
    if (expenseState.editing) {
      const edited = expenseItems.find((item) => item.id === expenseState.editing);
      if (edited) {
        Object.assign(edited, body);
        if (expenseStatus(edited) === "rejected" && submitAfterSave) {
          edited.status = "submitted";
          edited.events.push({ action: "submitted", at: new Date().toISOString(), actor: "You", note: "Updated and resubmitted for review" });
        }
      }
      expenseState.editing = null; expenseState.submitAfterSave = true; closeDialog(); renderExpenses(); expenseSetView("mine");
      actionStatus.textContent = submitAfterSave ? "Changes saved and the expense was resubmitted for approval in this preview." : "Expense changes saved in this browser preview only.";
      return;
    }
    const existing = expenseItems.find((item) => item.description.toLowerCase() === body.description.toLowerCase() && Number(item.amount) === body.amount && item.date === body.date);
    if (existing) { const warning = document.querySelector("#expense-duplicate-warning"); warning.hidden = false; warning.textContent = "This looks like an existing expense. Check " + existing.id + " before saving another copy."; return; }
    const who = currentRole() === "it" ? { submitter: "You", submitter_id: "preview-you" } : { submitter: "Your partner", submitter_id: "preview-partner" };
    const saved = Object.assign({ id: "DEMO-" + String(expenseItems.length + 1).padStart(2, "0"), receipt: expenseState.receipt?.name || "No receipt attached", status: "draft", events: [], gst_amount: Number((body.amount * 3 / 23).toFixed(2)) }, body, who);
    expenseItems.push(saved);
    if (submitAfterSave) { saved.status = "submitted"; saved.events.push({ action: "submitted", at: new Date().toISOString(), actor: "You", note: "Confirmed and submitted for review" }); }
    expenseState.submitAfterSave = true; expenseState.receipt = null; renderExpenses(); closeDialog(); actionStatus.textContent = submitAfterSave ? "Expense confirmed and submitted for review in this browser preview." : "Draft saved in this browser preview only. Nothing was uploaded or sent."; expenseSetView("mine"); return;
  }
  try {
    const editingId = expenseState.editing;
    const editedItem = editingId && expenseEntries().find((item) => item.id === editingId);
    const shouldSubmit = submitAfterSave && (Boolean(!editingId && !expenseState.extraction) || Boolean(editedItem && expenseStatus(editedItem) === "rejected") || Boolean(expenseState.extraction?.id));
    let saved;
    if (editingId) await expenseApi("/api/expenses/" + editingId, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    else if (expenseState.extraction?.id) await expenseApi("/api/expenses/" + expenseState.extraction.id, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    else saved = await expenseApi("/api/expenses", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const submitId = editingId || expenseState.extraction?.id || saved?.id;
    if (shouldSubmit) {
      if (!submitId) throw new Error("The saved expense did not return an ID, so it could not be submitted.");
      await expenseApi("/api/expenses/" + submitId + "/submit", { method: "POST" });
    }
    expenseState.editing = null; expenseState.extraction = null; expenseState.receipt = null; expenseState.submitAfterSave = true; closeDialog(); await loadExpenses(); expenseSetView("mine"); actionStatus.textContent = shouldSubmit ? (editingId ? "Changes saved and the expense was resubmitted for approval." : "Expense confirmed and submitted for approval.") : "Expense draft saved. Check the fields and submit when ready.";
  } catch (error) { formError.textContent = "Could not save: " + error.message; }
});

expenseSetView("mine");
expenseLoadLiveProfile();

function expenseSetView(view) {
  expenseState.view = view;
  document.querySelectorAll("[data-expense-view]").forEach((tab) => { const active = tab.dataset.expenseView === view; tab.setAttribute("aria-selected", String(active)); tab.tabIndex = active ? 0 : -1; });
  document.querySelectorAll(".expense-view").forEach((panel) => { panel.hidden = panel.id !== "expense-view-" + view; });
}

function showScreen() {
  const requested = window.location.hash.replace("#/", "");
  const active = Object.prototype.hasOwnProperty.call(screenNames, requested) ? requested : "overview";
  document.querySelectorAll(".screen").forEach((screen) => {
    screen.hidden = screen.id !== "screen-" + active;
  });
  document.querySelectorAll(".sidebar-nav a[data-view]").forEach((link) => {
    if (link.dataset.view === active) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  });
  pageTitle.textContent = screenNames[active];
  const pageSubtitle = document.querySelector("#page-subtitle");
  if (pageSubtitle) pageSubtitle.textContent = screenSubtitles[active] || "";
  document.querySelectorAll("[data-screen-action]").forEach((button) => {
    button.hidden = button.dataset.screenAction !== active;
  });
}

roleSelect.addEventListener("change", () => {
  renderRole();
  actionStatus.textContent = "Role preview changed. No account permission was changed.";
  if (!expenseState.live) renderExpenses();
});

window.addEventListener("hashchange", showScreen);

document.querySelectorAll(".sidebar-nav a[data-view]").forEach((link) => {
  link.addEventListener("click", () => {
    actionStatus.textContent = "";
  });
});

document.querySelector("#new-expense").addEventListener("click", () => {
  expenseForm.reset();
  expenseState.editing = null;
  expenseState.extraction = null;
  expenseState.submitAfterSave = true;
  expenseState.receipt = null;
  formError.textContent = "";
  document.querySelector("#expense-dialog-title").textContent = "New expense";
  document.querySelector("#expense-save").textContent = "Confirm and submit";
  document.querySelector("#expense-save-draft").hidden = false;
  document.querySelector("#receipt-selection").textContent = "No receipt selected.";
  document.querySelector("#expense-extraction-checks").hidden = true;
  document.querySelector("#expense-duplicate-warning").hidden = true;
  expenseDialog.showModal();
  document.querySelector("#expense-description").focus();
});

function closeDialog() {
  expenseDialog.close();
}

document.querySelector("#close-dialog").addEventListener("click", closeDialog);
document.querySelector("#cancel-dialog").addEventListener("click", closeDialog);
document.querySelector("#expense-save-draft").addEventListener("click", () => {
  expenseState.submitAfterSave = false;
  expenseForm.requestSubmit();
});

const expenseReceiptInput = document.querySelector("#receipt-file");
const expenseReceiptDrop = document.querySelector("#expense-receipt-drop");
expenseReceiptDrop.addEventListener("click", () => expenseReceiptInput.click());
expenseReceiptDrop.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); expenseReceiptInput.click(); } });
["dragenter", "dragover"].forEach((type) => expenseReceiptDrop.addEventListener(type, (event) => { event.preventDefault(); expenseReceiptDrop.classList.add("is-over"); }));
["dragleave", "drop"].forEach((type) => expenseReceiptDrop.addEventListener(type, (event) => { event.preventDefault(); expenseReceiptDrop.classList.remove("is-over"); }));
expenseReceiptDrop.addEventListener("drop", (event) => { const file = event.dataTransfer.files[0]; if (file) expenseAnalyzeReceipt(file); });
expenseReceiptInput.addEventListener("change", (event) => { if (event.target.files[0]) expenseAnalyzeReceipt(event.target.files[0]); });

async function expenseAnalyzeReceipt(file) {
  expenseState.receipt = file;
  document.querySelector("#receipt-selection").textContent = file.name + " · " + Math.max(1, Math.round(file.size / 1024)) + " KB";
  if (!expenseState.live) {
    document.querySelector("#expense-live-status").textContent = "Preview mode · receipt selected locally; no file was uploaded.";
    return;
  }
  const checks = document.querySelector("#expense-extraction-checks");
  checks.hidden = false; checks.textContent = "Uploading receipt and reading suggested fields…";
  const body = new FormData(); body.append("file", file);
  try {
    const result = await expenseApi("/api/expenses/receipts", { method: "POST", body });
    expenseState.extraction = result;
    const fields = Object.assign({}, result, result.extraction || {}, result.fields || {}, result.expense || {});
    const set = (selector, value) => { if (value !== null && value !== undefined && value !== "") document.querySelector(selector).value = value; };
    set("#expense-merchant", fields.merchant || fields.merchant_name);
    set("#expense-description", fields.description || fields.merchant || fields.merchant_name);
    set("#expense-amount", fields.amount_nzd ?? fields.amount ?? fields.total_amount);
    set("#expense-date", fields.expense_date || fields.issue_date || fields.date);
    set("#expense-category", fields.suggested_category || fields.category);
    const messages = (result.checks || result.validation || []).map((check) => check.message || check).filter(Boolean);
    const duplicate = result.duplicates?.length ? { message: "Possible duplicate: " + result.duplicates.map((d) => d.ref + " (" + d.reason + ")").join(", ") } : (result.duplicate || result.duplicate_warning);
    checks.innerHTML = messages.length ? messages.map((message) => '<p>' + escapeHtml(message) + '</p>').join("") : '<p>Receipt read. Check the suggested fields before saving.</p>';
    const warning = document.querySelector("#expense-duplicate-warning");
    warning.hidden = !duplicate; if (duplicate) warning.textContent = typeof duplicate === "string" ? duplicate : (duplicate.message || "This looks like an existing expense. Review the matching record before saving.");
  } catch (error) { checks.textContent = "Receipt could not be analyzed: " + error.message + ". You can still enter the details manually."; }
}

// ---------------------------------------------------------------- knowledge browser (T-23)
// Space list → compact searchable list (paged on the server) → detail panel with evidence and review.
// Scope mirrors schemas/taxonomy.py: current space + COMPANY (+ LIBRARY), never another client's space.
const kbSpaces = [
  { code: "COMPANY", kind: "company", label: "INNOPRO company", published: 2, candidate: 0 },
  { code: "LIBRARY", kind: "library", label: "Method library", published: 2, candidate: 0 },
  { code: "P-2026-001", kind: "client", label: "P-2026-001 · Example client", name: "Example client", published: 1, candidate: 1 },
  { code: "P-2026-002", kind: "client", label: "P-2026-002 · Another client", name: "Another client", published: 1, candidate: 0, hiddenFromSwitcher: true }
];
const kbTagLabels = {
  expense_reimbursement: "Expenses & reimbursement", tax_gst: "Tax & GST", governance: "Governance & approvals",
  ai_automation: "AI & automation", data_quality: "Data quality", quote_to_order: "Quote to order",
  invoice_to_cash: "Invoice to cash", wholesale_distribution: "Wholesale & distribution",
  pricing_commercial: "Pricing & commercial", finance_lending: "Finance & lending"
};
const kbTypeLabels = {
  fact: "Facts", rule: "Rules", decision: "Decisions", constraint: "Constraints", insight: "Insights",
  lesson: "Lessons", risk: "Risks", assumption: "Assumptions", open_question: "Open questions", pattern: "Patterns"
};
const kbSampleDoc = { id: "sample-doc", title: "Example discovery notes" };
const kbSampleDocs = () => kb.space === "LIBRARY" ? [] : [
  Object.assign({ filename: "discovery-notes.pdf", type: "PDF", mime_type: "application/pdf", viewable: true, status: "parsed",
    uploaded_at: "2026-11-05T10:00:00Z", pages: 6, chunks: 9, published: 2, candidate: 1 }, kbSampleDoc),
  { id: "sample-doc-2", title: "Example proposal", filename: "proposal-v2.docx", type: "DOCX", viewable: false, status: "parsed",
    uploaded_at: "2026-11-04T09:30:00Z", pages: 12, chunks: 14, published: 0, candidate: 4 },
  { id: "sample-doc-3", title: "Example meeting notes", filename: "kickoff-notes.txt", type: "TXT", viewable: true, status: "pending",
    uploaded_at: "2026-11-06T08:15:00Z", pages: null, chunks: 0, published: 0, candidate: 0 }
].sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at));
const kbSampleAllDocs = () => kbSpaces.filter((s) => s.code !== "LIBRARY").slice(0, 3).flatMap((s, i) =>
  [{ id: "sample-all-" + i, title: i ? "Example proposal" : "Example expense policy", filename: i ? "proposal-v2.docx" : "expense-policy.pdf",
    type: i ? "DOCX" : "PDF", viewable: !i, status: "parsed", uploaded_at: "2026-11-0" + (6 - i) + "T09:00:00Z", pages: 4 + i, chunks: 6,
    published: 3, candidate: i, space: s.code, space_name: s.kind === "client" ? s.name : null, space_archived: false }]);
const kbSampleUnits = [
  { id: "s1", space: "COMPANY", type: "rule", status: "published", confidence: 0.95, tags: ["expense_reimbursement", "tax_gst"],
    statement: "Expense claims over NZ$1,000 need a tax invoice that shows INNOPRO's name and address." },
  { id: "s2", space: "COMPANY", type: "rule", status: "published", confidence: 0.93, tags: ["expense_reimbursement", "governance"],
    statement: "A finance reviewer cannot approve their own reimbursement request." },
  { id: "s3", space: "LIBRARY", type: "pattern", status: "published", confidence: 0.9, tags: ["ai_automation", "data_quality"],
    statement: "AI labels, code computes: let the model classify documents and keep every total in tested code." },
  { id: "s4", space: "LIBRARY", type: "lesson", status: "published", confidence: 0.88, tags: ["quote_to_order", "invoice_to_cash"],
    statement: "Freeze pricing rules before invoicing; changing them after an invoice is sent causes rework." },
  { id: "s5", space: "P-2026-001", type: "fact", status: "published", confidence: 0.92, tags: ["wholesale_distribution", "quote_to_order"],
    statement: "Example client quotes are currently built from a spreadsheet maintained by two staff members.", doc: true },
  { id: "s6", space: "P-2026-001", type: "open_question", status: "candidate", confidence: 0.7, tags: ["quote_to_order", "pricing_commercial"],
    statement: "Which price list applies to repeat trade customers?", doc: true },
  { id: "s7", space: "P-2026-002", type: "fact", status: "published", confidence: 0.9, tags: ["finance_lending"],
    statement: "Another client's confidential detail. This must never appear outside P-2026-002." }
];
const KB_PAGE = 20;
const kb = { live: false, space: "P-2026-001", tab: "all", q: "", doc: "", items: [], total: 0, counts: [],
  documents: [], docs: [], docsScope: "space", selected: null, request: 0, page: 1, askMessages: [], askHistory: [], askBusy: false, askRequest: 0 };
let kbPoll = null;

const kbEl = (id) => document.getElementById(id);
const kbBrowser = kbEl("kb-browser");
const kbIncludeLibrary = () => kbEl("kb-include-library").checked;
const kbFacetLabel = (code) => kbTagLabels[code] || code.replace(/_/g, " ");
const kbTypeName = (type) => (kbTypeLabels[type] || type).replace(/s$/, "").replace(/_/g, " ");
const kbSpaceOf = (code) => kbSpaces.find((s) => s.code === code);

function kbScopeCodes() {
  return kbSpaces.filter((s) => s.code === kb.space || s.kind === "company" || (kbIncludeLibrary() && s.kind === "library"))
    .map((s) => s.code);
}

function kbQuery() {
  const review = kb.tab === "review";
  return { status: review ? "candidate" : "all", type: review || kb.tab === "all" ? "" : kb.tab };
}

async function kbApi(path, options) {
  const response = await fetch(path, Object.assign({ credentials: "same-origin" }, options || {}));
  if (!response.ok) {
    let detail = response.status + "";
    try { detail = (await response.json()).detail || detail; } catch (e) { /* not json */ }
    throw new Error(detail);
  }
  return response.json();
}

// Same response shape as GET /api/knowledge/browse, computed from the sample data.
function kbSampleBrowse(offset) {
  const scope = kbScopeCodes();
  const { status, type } = kbQuery();
  const q = kb.q.toLowerCase();
  const base = kbSampleUnits.filter((u) => scope.includes(u.space) && (u.status === "published" || u.status === "candidate") &&
    (!q || u.statement.toLowerCase().includes(q)) && (!kb.doc || u.doc));
  const counts = {};
  base.forEach((u) => { const k = u.type + "|" + u.status; counts[k] = (counts[k] || 0) + 1; });
  const typed = base.filter((u) => (status === "all" || u.status === status) && (!type || u.type === type));
  return {
    total: typed.length,
    counts: Object.entries(counts).map(([k, n]) => ({ type: k.split("|")[0], status: k.split("|")[1], n })),
    items: typed.slice(offset, offset + KB_PAGE).map((u) => Object.assign({ locator: u.doc ? "p2" : null, citations: u.doc ? 1 : 0 }, u)),
    documents: kbSampleUnits.some((u) => u.doc && scope.includes(u.space)) ? [Object.assign({ units: 2, space: kb.space }, kbSampleDoc)] : []
  };
}

function kbSampleDetail(id) {
  const u = kbSampleUnits.find((x) => x.id === id);
  return Object.assign({}, u, {
    space_name: (kbSpaceOf(u.space) || {}).label || u.space, created_at: "2026-11-05T10:00:00Z", reviewed: u.status === "published",
    citations: u.doc ? [{ locator: "p2", quote: "Sample quote from the source document.", document: kbSampleDoc.title }] : [],
    facets: u.tags.map((t) => ({ facet: "topic", code: t, label: kbFacetLabel(t) })),
    history: [{ action: "create", at: "2026-11-05T10:00:00Z", note: "sample data" }]
  });
}

// ---------------------------------------------------------------- cited knowledge chat
function kbAskScopeText() {
  const labels = kbScopeCodes().map((code) => kbSpaceOf(code)?.label || kbSpaceOf(code)?.name || code);
  kbEl("kb-ask-scope").textContent = "Sources in scope: " + labels.join(" · ");
}

function kbAskSetAvailability() {
  const question = kbEl("kb-ask-question");
  const send = kbEl("kb-ask-send");
  if (!question || !send) return;
  question.disabled = !kb.live || kb.askBusy;
  send.disabled = !kb.live || kb.askBusy || !question.value.trim();
  if (!kb.live && !kbEl("kb-ask-status").textContent) {
    kbEl("kb-ask-status").textContent = "Sign in to ask the live knowledge base. This preview uses sample data only.";
  }
}

function kbAskAnswerHtml(value, citations, turnIndex) {
  const valid = new Set(citations.map((cite, i) => Number(cite.n ?? cite.number ?? cite.index ?? i + 1)));
  return String(value || "").split(/(\[\d+\])/g).map((part) => {
    const match = part.match(/^\[(\d+)\]$/);
    if (match && valid.has(Number(match[1]))) {
      return '<button class="kb-ask-ref" type="button" data-ask-turn="' + turnIndex + '" data-ask-citation="' + Number(match[1]) + '" aria-label="Jump to source ' + Number(match[1]) + '">' + part + '</button>';
    }
    return escapeHtml(part).replace(/\n/g, "<br>");
  }).join("");
}

function kbAskRender() {
  const transcript = kbEl("kb-ask-transcript");
  const messages = kb.askMessages;
  if (!messages.length) {
    transcript.innerHTML = '<p class="kb-ask-empty">Choose a space below, then ask a question about its published documents and knowledge.</p>';
    kbAskSetAvailability();
    return;
  }
  transcript.innerHTML = messages.map((message, turnIndex) => {
    const assistant = message.role === "assistant";
    const citations = Array.isArray(message.citations) ? message.citations : [];
    const closestSources = Array.isArray(message.closestSources) ? message.closestSources : [];
    const numberOf = (cite, i) => Number(cite.n ?? cite.number ?? cite.index ?? i + 1);
    const noEvidence = message.no_evidence ? '<span class="kb-ask-no-evidence">No supporting evidence found</span>' : "";
    const body = assistant ? kbAskAnswerHtml(message.content, citations, turnIndex) : escapeHtml(message.content).replace(/\n/g, "<br>");
    const cards = citations.length ? '<ol class="kb-ask-citations">' + citations.map((cite, i) => {
      const number = numberOf(cite, i);
      const title = cite.title || cite.document || cite.source_title || cite.statement || cite.text || "Knowledge source";
      const locator = cite.locator || cite.page || cite.section || "Source location unavailable";
      const quote = cite.quote || cite.excerpt || cite.statement || cite.text || "";
      return '<li class="kb-ask-citation" id="kb-ask-source-' + turnIndex + '-' + number + '" tabindex="-1"><span class="kb-ask-citation-number">[' + number + ']</span><div><strong>' + escapeHtml(title) + '</strong><small>' + escapeHtml(locator) + '</small>' + (quote ? '<blockquote>' + escapeHtml(quote) + '</blockquote>' : "") + '</div></li>';
    }).join("") + '</ol>' : "";
    const related = closestSources.length ? '<section class="kb-ask-related"><strong>Closest sources (not cited as evidence)</strong><ul>' + closestSources.map((cite) =>
      '<li><strong>' + escapeHtml(cite.title || cite.document || cite.source_title || cite.text || "Knowledge source") + '</strong><small>' + escapeHtml(cite.locator || cite.page || cite.section || "Source location unavailable") + '</small>' + (cite.quote || cite.excerpt || cite.statement || cite.text ? '<blockquote>' + escapeHtml(cite.quote || cite.excerpt || cite.statement || cite.text) + '</blockquote>' : "") + '</li>').join("") + '</ul></section>' : "";
    return '<article class="kb-ask-message" data-role="' + (assistant ? "assistant" : "user") + '"><p class="kb-ask-role">' + (assistant ? "Knowledge assistant" : "You") + noEvidence + '</p><div class="kb-ask-copy">' + body + '</div>' + cards + related + '</article>';
  }).join("");
  transcript.scrollTop = transcript.scrollHeight;
  kbAskSetAvailability();
}

function kbAskClear() {
  kb.askRequest += 1;
  kb.askMessages = [];
  kb.askHistory = [];
  kb.askBusy = false;
  kbEl("kb-ask-question").value = "";
  kbEl("kb-ask-status").textContent = "";
  kbAskScopeText();
  kbAskRender();
}

function kbAskNavigateCitation(turnIndex, citationNumber) {
  const target = kbEl("kb-ask-source-" + Number(turnIndex) + "-" + Number(citationNumber));
  if (!target) return false;
  target.scrollIntoView({ behavior: "smooth", block: "center" });
  target.focus({ preventScroll: true });
  return true;
}

async function kbAskSubmit(event) {
  event.preventDefault();
  const question = kbEl("kb-ask-question").value.trim();
  if (!question || !kb.live || kb.askBusy) return;
  const request = ++kb.askRequest;
  const history = kb.askHistory.slice(-12).map((turn) => ({ role: turn.role, content: turn.content }));
  kb.askMessages.push({ role: "user", content: question });
  kb.askBusy = true;
  kbEl("kb-ask-question").value = "";
  kbEl("kb-ask-status").textContent = "Searching published knowledge and documents…";
  kbAskRender();
  try {
    const result = await kbApi("/api/knowledge/ask", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ space: kb.space, include_library: kbIncludeLibrary(), question, history }) });
    if (request !== kb.askRequest) return;
    const citations = Array.isArray(result.citations) ? result.citations : Array.isArray(result.sources) ? result.sources : [];
    const closestSources = Array.isArray(result.closest) ? result.closest : Array.isArray(result.closest_sources) ? result.closest_sources : [];
    const noEvidence = result.grounded === false || Boolean(result.no_evidence) || citations.length === 0;
    const content = noEvidence ? (result.answer || "The knowledge base did not find evidence to answer that question.") : (result.answer || "No answer was returned.");
    kb.askMessages.push({ role: "assistant", content, no_evidence: noEvidence, citations, closestSources });
    kb.askHistory.push({ role: "user", content: question }, { role: "assistant", content });
    kbEl("kb-ask-status").textContent = noEvidence ? "No supporting evidence was found." : "Answer grounded in the sources below.";
  } catch (error) {
    if (request !== kb.askRequest) return;
    kb.askMessages.push({ role: "assistant", content: "I could not query the knowledge base: " + error.message, error: true });
    kbEl("kb-ask-status").textContent = "The question was not answered.";
  } finally {
    if (request === kb.askRequest) {
      kb.askBusy = false;
      kbAskRender();
    }
  }
}

// ---------------------------------------------------------------- spaces
function kbSpaceLabel(s) {
  return s.kind === "client" ? (s.name || s.label) : s.label;
}

function renderKbSpaces() {
  const filter = kbEl("kb-space-filter").value.trim().toLowerCase();
  const visible = kbSpaces.filter((s) => !s.hiddenFromSwitcher);
  kbEl("kb-space-filter").hidden = visible.length <= 6;
  const match = (s) => !filter || (s.code + " " + s.label).toLowerCase().includes(filter);
  const item = (s) => {
    const total = (s.published || 0) + (s.candidate || 0);
    return '<button type="button" class="kb-space-item" data-space="' + escapeHtml(s.code) + '"' +
      (s.code === kb.space ? ' aria-current="true"' : "") + '><span class="kb-space-name">' + escapeHtml(kbSpaceLabel(s)) + "</span>" +
      (s.kind === "client" ? '<span class="kb-space-code">' + escapeHtml(s.code) + "</span>" : "") +
      '<span class="kb-space-counts"><span class="kb-count-pill" title="' + total + ' knowledge items">' + total + "</span>" +
      (s.candidate ? '<span class="kb-count-pill kb-count-review" title="' + s.candidate + ' to review">' + s.candidate + "</span>" : "") +
      "</span></button>";
  };
  const shared = visible.filter((s) => s.kind !== "client" && match(s));
  const clientsList = visible.filter((s) => s.kind === "client" && match(s)).sort((a, b) => b.code.localeCompare(a.code));
  kbEl("kb-space-list").innerHTML =
    (shared.length ? '<p class="kb-space-group">Shared</p>' + shared.map(item).join("") : "") +
    '<p class="kb-space-group">Client projects · ' + visible.filter((s) => s.kind === "client").length + "</p>" +
    (clientsList.length ? clientsList.map(item).join("") : '<p class="kb-space-none">No project matches “' + escapeHtml(filter) + "”.</p>");
  kbEl("kb-space-select").innerHTML = visible.map((s) => '<option value="' + escapeHtml(s.code) + '"' +
    (s.code === kb.space ? " selected" : "") + ">" + escapeHtml(s.kind === "client" ? s.code + " · " + kbSpaceLabel(s) : s.label) +
    " (" + ((s.published || 0) + (s.candidate || 0)) + ")</option>").join("");
}

function kbSelectSpace(code) {
  if (code === kb.space) return;
  kbAskClear();
  kb.space = code;
  kb.doc = "";
  kb.tab = "all";
  kbCloseDetail();
  kbAskScopeText();
  renderKbSpaces();
  kbLoad(true);
  if (kb.docsScope === "all") return;          // the all-spaces list does not depend on the selected space
  kbEl("kb-docs-q").value = "";
  kbLoadDocs().catch((error) => { kbEl("kb-docs").innerHTML = '<li class="kb-empty">Could not load documents: ' + escapeHtml(error.message) + "</li>"; });
}

async function kbReloadSpaces() {
  const spaces = await kbApi("/api/spaces");
  kbSpaces.length = 0;
  spaces.filter((s) => s.status === "active").forEach((s) => kbSpaces.push({ code: s.code, kind: s.kind, name: s.name,
    label: s.kind === "client" ? s.code + " · " + s.name : s.name, published: s.published || 0, candidate: s.candidate || 0 }));
}

// ---------------------------------------------------------------- list
function kbHighlight(text) {
  const safe = escapeHtml(text);
  const q = kb.q.trim();
  if (!q) return safe;
  const needle = escapeHtml(q).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return safe.replace(new RegExp(needle, "gi"), (m) => "<mark>" + m + "</mark>");
}

function renderKbTabs() {
  const sum = (pred) => kb.counts.filter(pred).reduce((n, c) => n + c.n, 0);
  const byType = {};
  kb.counts.forEach((c) => { byType[c.type] = (byType[c.type] || 0) + c.n; });
  const tabs = [["all", "All", sum(() => true)], ["review", "To review", sum((c) => c.status === "candidate")]]
    .concat(Object.keys(byType).sort((a, b) => byType[b] - byType[a]).map((t) => [t, kbTypeLabels[t] || t, byType[t]]));
  if (!tabs.some(([key]) => key === kb.tab)) tabs.push([kb.tab, kbTypeLabels[kb.tab] || kb.tab, 0]);
  kbEl("kb-tabs").innerHTML = tabs.filter(([key, , n]) => key !== "review" || n > 0 || kb.tab === "review").map(([key, label, n]) =>
    '<button type="button" role="tab" class="kb-tab' + (key === "review" ? " kb-tab-review" : "") + '" data-tab="' + escapeHtml(key) +
    '" aria-selected="' + (key === kb.tab) + '">' + escapeHtml(label) + ' <span class="kb-tab-count">' + n + "</span></button>").join("");
}

function kbRow(u) {
  const other = u.space !== kb.space;
  return '<li><button type="button" class="kb-row" data-unit="' + escapeHtml(u.id) + '" aria-pressed="' + (u.id === kb.selected) + '">' +
    '<span class="kb-type" data-type="' + escapeHtml(u.type) + '">' + escapeHtml(kbTypeName(u.type)) + "</span>" +
    '<span class="kb-row-text">' + kbHighlight(u.statement) + "</span>" +
    '<span class="kb-row-meta">' + (u.status === "candidate" ? '<span class="kb-flag">To review</span>' : "") +
    (other ? '<span class="kb-space">' + escapeHtml(u.space === "COMPANY" ? "Company" : u.space === "LIBRARY" ? "Library" : u.space) + "</span>" : "") +
    (u.locator ? '<span class="kb-locator">' + escapeHtml(u.locator) + "</span>" : "") + "</span></button></li>";
}

function renderKbList() {
  const scope = kbScopeCodes();
  kbAskScopeText();
  kbEl("kb-scope").textContent = "Searching " + scope.join(" + ") + " · other clients excluded";
  renderKbTabs();
  const docSelect = kbEl("kb-doc-filter");
  docSelect.innerHTML = '<option value="">All documents</option>' + kb.documents.map((d) =>
    '<option value="' + escapeHtml(d.id) + '"' + (d.id === kb.doc ? " selected" : "") + ">" + escapeHtml(d.title) +
    " (" + d.units + ")</option>").join("");
  docSelect.hidden = kb.documents.length === 0;
  const filtered = kb.q || kb.doc || kb.tab !== "all";
  kbEl("kb-results").innerHTML = kb.items.length ? kb.items.map(kbRow).join("") :
    '<li class="kb-empty">' + (filtered ? "Nothing matches these filters. <button type=\"button\" class=\"text-link kb-clear\">Clear filters</button>" :
      kb.live ? "No knowledge in this space yet. Add a document above to get started." : "No sample knowledge in this space.") + "</li>";
  const pages = Math.max(1, Math.ceil(kb.total / KB_PAGE));
  const first = kb.total ? (kb.page - 1) * KB_PAGE + 1 : 0;
  kbEl("kb-count").textContent = kb.total ? first + "–" + (first + kb.items.length - 1) + " of " + kb.total + " items" : "";
  kbEl("kb-pager").hidden = pages <= 1;
  kbEl("kb-page-label").textContent = "Page " + kb.page + " of " + pages;
  kbEl("kb-prev").disabled = kb.page <= 1;
  kbEl("kb-next").disabled = kb.page >= pages;
}

// reset=true goes back to page 1 (new search, filter or space); otherwise `page` picks the page to show.
async function kbLoad(reset, page) {
  const request = ++kb.request;
  if (reset) kb.page = 1;
  else if (page) kb.page = Math.max(1, page);
  const offset = (kb.page - 1) * KB_PAGE;
  const { status, type } = kbQuery();
  let result;
  try {
    if (kb.live) {
      const params = new URLSearchParams({ space: kb.space, include_library: kbIncludeLibrary(), status, type, q: kb.q.trim(),
        limit: KB_PAGE, offset });
      if (kb.doc) params.set("document", kb.doc);
      result = await kbApi("/api/knowledge/browse?" + params);
    } else {
      result = kbSampleBrowse(offset);
    }
  } catch (error) {
    if (request === kb.request) kbEl("kb-count").textContent = "Could not load knowledge: " + error.message;
    return;
  }
  if (request !== kb.request) return;          // a newer search or filter has already been sent
  const lastPage = Math.max(1, Math.ceil(result.total / KB_PAGE));
  if (kb.page > lastPage) return kbLoad(false, lastPage);   // the list shrank (e.g. after a review) — show the last real page
  kb.items = result.items;
  kb.total = result.total;
  kb.counts = result.counts;
  if (result.documents) kb.documents = result.documents;
  kbBrowser.dataset.state = "ready";
  renderKbList();
}

function kbGoPage(delta) {
  kbLoad(false, kb.page + delta).then(() => {
    const list = kbEl("kb-results");
    if (list.getBoundingClientRect().top < 0) list.scrollIntoView({ block: "start" });
  });
}

const kbDocStatus = { parsed: ["Ready", "Approved"], pending: ["Processing", ""], failed: ["Failed", "Rejected"] };

function kbDocRow(d) {
  const [label, state] = kbDocStatus[d.status] || [d.status, ""];
  const items = (d.published || 0) + (d.candidate || 0);
  const meta = [d.filename, new Date(d.uploaded_at).toLocaleDateString("en-NZ", { dateStyle: "medium" })];
  if (d.pages) meta.push(d.pages + (d.pages === 1 ? " page" : " pages"));
  if (d.status === "parsed") meta.push(items + (items === 1 ? " knowledge item" : " knowledge items") +
    (d.candidate ? " (" + d.candidate + " to review)" : ""));
  const space = d.space || kb.space;
  const url = "/api/knowledge/documents/" + encodeURIComponent(d.id) + "/file?space=" + encodeURIComponent(space);
  const where = kb.docsScope === "all" ? '<span class="kb-space kb-doc-space">' +
    escapeHtml(space === "COMPANY" ? "Company" : space === "LIBRARY" ? "Library" : space + (d.space_name ? " · " + d.space_name : "")) +
    (d.space_archived ? " · Archived" : "") + "</span>" : "";
  const action = (text, href, attrs) => kb.live
    ? '<a class="button button-secondary button-small" href="' + escapeHtml(href) + '" ' + attrs + ">" + text + "</a>"
    : '<button class="button button-secondary button-small" type="button" disabled title="Sign in to open files">' + text + "</button>";
  return '<li class="kb-doc">' +
    '<span class="kb-doc-type">' + escapeHtml(d.type || "FILE") + "</span>" +
    '<span class="kb-doc-main">' + where + '<strong class="kb-doc-title">' + escapeHtml(d.title) + "</strong>" +
    '<span class="kb-doc-meta">' + escapeHtml(meta.join(" · ")) + "</span></span>" +
    '<span class="status-chip" data-state="' + state + '">' + escapeHtml(label) + "</span>" +
    '<span class="kb-doc-actions">' +
    (d.viewable ? action("View", url, 'target="_blank" rel="noopener" aria-label="View ' + escapeHtml(d.title) + '"') : "") +
    action("Download", url + "&download=1", 'download aria-label="Download ' + escapeHtml(d.title) + '"') +
    "</span></li>";
}

function renderKbDocs() {
  const all = kb.docsScope === "all";
  const q = kbEl("kb-docs-q").value.trim().toLowerCase();
  const text = (d) => [d.title, d.filename, d.space, d.space_name].filter(Boolean).join(" ").toLowerCase();
  const shown = q ? kb.docs.filter((d) => text(d).includes(q)) : kb.docs;
  kbEl("kb-docs-heading-text").textContent = all ? "Documents in all spaces" : "Documents in this space";
  kbEl("kb-docs-scope").querySelectorAll("[data-scope]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.scope === kb.docsScope)));
  kbEl("kb-docs-count").textContent = q ? shown.length + " of " + kb.docs.length : String(kb.docs.length);
  kbEl("kb-docs-q").hidden = kb.docs.length === 0;
  kbEl("kb-docs").innerHTML = shown.length ? shown.map(kbDocRow).join("") :
    '<li class="kb-empty">' + (q ? "No document matches “" + escapeHtml(q) + "”." :
      (kb.live ? "No documents " : "No sample documents ") + (all ? "yet." : "in this space yet.")) + "</li>";
}

async function kbLoadDocs() {
  const all = kb.docsScope === "all";
  kb.docs = kb.live ? await kbApi(all ? "/api/knowledge/documents/all" : "/api/knowledge/documents?space=" + encodeURIComponent(kb.space))
    : all ? kbSampleAllDocs() : kbSampleDocs();
  renderKbDocs();
  return kb.docs.some((d) => d.status === "pending");
}

function kbSetDocsScope(scope) {
  if (scope === kb.docsScope) return;
  kb.docsScope = scope;
  kbEl("kb-docs-q").value = "";
  kbLoadDocs().catch((error) => { kbEl("kb-docs").innerHTML = '<li class="kb-empty">Could not load documents: ' + escapeHtml(error.message) + "</li>"; });
}

async function kbRefreshLive() {
  try {
    await kbReloadSpaces();
    renderKbSpaces();
    await kbLoad(false, kb.page);              // background refresh: keep the page the reader is on
    const pending = await kbLoadDocs();
    clearTimeout(kbPoll);
    if (pending) kbPoll = setTimeout(kbRefreshLive, 8000);
  } catch (error) {
    kbEl("kb-count").textContent = "Could not load: " + error.message;
  }
}

// ---------------------------------------------------------------- detail panel
const kbOverlay = () => window.matchMedia("(max-width: 90rem)").matches;

function kbDetailHtml(d) {
  const review = d.status === "candidate";
  const cites = d.citations.length ? '<ul class="kb-cites">' + d.citations.map((c) =>
    "<li><blockquote>" + escapeHtml(c.quote) + "</blockquote><p class=\"kb-cite-src\">" + escapeHtml(c.document) +
    (c.locator ? " · " + escapeHtml(c.locator) : "") + "</p></li>").join("") + "</ul>" :
    '<p class="helper-text">No source quote recorded.</p>';
  const tags = d.facets.length ? '<div class="kb-card-tags">' + d.facets.map((f) =>
    '<span class="kb-space">' + escapeHtml(f.label) + "</span>").join("") + "</div>" : '<p class="helper-text">No tags.</p>';
  const history = d.history.length ? '<ul class="kb-history">' + d.history.map((h) =>
    "<li><span>" + escapeHtml(h.action) + "</span> " + escapeHtml(new Date(h.at).toLocaleString("en-NZ", { dateStyle: "medium", timeStyle: "short" })) +
    (h.note ? '<p>' + escapeHtml(h.note) + "</p>" : "") + "</li>").join("") + "</ul>" : "";
  return '<p class="kb-detail-tags"><span class="kb-type" data-type="' + escapeHtml(d.type) + '">' + escapeHtml(kbTypeName(d.type)) + "</span>" +
    (review ? '<span class="kb-flag">To review</span>' : '<span class="status-chip" data-state="Approved">Published</span>') +
    '<span class="kb-space">' + escapeHtml(d.space) + "</span></p>" +
    '<p class="kb-detail-statement">' + escapeHtml(d.statement) + "</p>" +
    '<dl class="kb-facts"><div><dt>Confidence</dt><dd>' + Math.round((d.confidence || 0) * 100) + "%</dd></div>" +
    "<div><dt>Added</dt><dd>" + escapeHtml(new Date(d.created_at).toLocaleDateString("en-NZ", { dateStyle: "medium" })) + "</dd></div>" +
    "<div><dt>Space</dt><dd>" + escapeHtml(d.space_name || d.space) + "</dd></div></dl>" +
    (review ? '<div class="kb-review-box"><p>Check the evidence below, then publish it to the knowledge base or reject it.</p>' +
      '<label class="visually-hidden" for="kb-review-note">Review note</label>' +
      '<input class="kb-input" id="kb-review-note" maxlength="500" placeholder="Optional note">' +
      '<div class="kb-card-actions"><button class="button button-primary button-small" type="button" data-review="publish">Publish</button>' +
      '<button class="button button-danger button-small" type="button" data-review="reject">Reject</button></div>' +
      '<p class="helper-text" id="kb-review-status" aria-live="polite"></p></div>' : "") +
    '<h5 class="kb-detail-h">Evidence</h5>' + cites + '<h5 class="kb-detail-h">Tags</h5>' + tags +
    (history ? '<h5 class="kb-detail-h">History</h5>' + history : "");
}

async function kbOpenDetail(id, focusPanel) {
  kb.selected = id;
  document.querySelectorAll(".kb-row").forEach((r) => r.setAttribute("aria-pressed", String(r.dataset.unit === id)));
  const panel = kbEl("kb-detail");
  const body = kbEl("kb-detail-body");
  panel.hidden = false;
  kbBrowser.classList.add("has-detail");
  kbEl("kb-detail-backdrop").hidden = !kbOverlay();
  body.innerHTML = '<p class="helper-text">Loading…</p>';
  if (focusPanel && kbOverlay()) kbEl("kb-detail-close").focus();
  try {
    const d = kb.live ? await kbApi("/api/knowledge/units/" + encodeURIComponent(id) + "?" +
      new URLSearchParams({ space: kb.space, include_library: kbIncludeLibrary() })) : kbSampleDetail(id);
    if (kb.selected === id) body.innerHTML = kbDetailHtml(d);
  } catch (error) {
    body.innerHTML = '<p class="form-error">Could not load this item: ' + escapeHtml(error.message) + "</p>";
  }
}

function kbCloseDetail() {
  const wasOpen = !kbEl("kb-detail").hidden;
  const previous = kb.selected;
  kb.selected = null;
  kbEl("kb-detail").hidden = true;
  kbEl("kb-detail-backdrop").hidden = true;
  kbBrowser.classList.remove("has-detail");
  document.querySelectorAll(".kb-row[aria-pressed='true']").forEach((r) => r.setAttribute("aria-pressed", "false"));
  if (wasOpen && previous) {
    const row = document.querySelector('.kb-row[data-unit="' + CSS.escape(previous) + '"]');
    if (row) row.focus();
  }
}

async function kbReview(action) {
  const id = kb.selected;
  const status = kbEl("kb-review-status");
  document.querySelectorAll("[data-review]").forEach((b) => { b.disabled = true; });
  try {
    if (kb.live) {
      await kbApi("/api/knowledge/units/" + encodeURIComponent(id) + "/review", { method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, space: kb.space, include_library: kbIncludeLibrary(), note: kbEl("kb-review-note").value || null }) });
      await kbReloadSpaces();
      renderKbSpaces();
    } else {
      const u = kbSampleUnits.find((x) => x.id === id);
      u.status = action === "publish" ? "published" : "rejected";
    }
    actionStatus.textContent = action === "publish" ? "Published. It now appears in search and answers." : "Rejected. It is hidden from the knowledge base.";
    await kbLoad(false, kb.page);
    if (action === "reject" || kb.tab === "review") kbCloseDetail(); else kbOpenDetail(id);
  } catch (error) {
    status.textContent = "Could not save: " + error.message;
    document.querySelectorAll("[data-review]").forEach((b) => { b.disabled = false; });
  }
}

// ---------------------------------------------------------------- events
let kbSearchTimer = null;
kbEl("kb-q").addEventListener("input", () => {
  clearTimeout(kbSearchTimer);
  kbSearchTimer = setTimeout(() => { kb.q = kbEl("kb-q").value; kbLoad(true); }, 250);
});
kbEl("kb-doc-filter").addEventListener("change", (e) => { kb.doc = e.target.value; kbLoad(true); });
kbEl("kb-include-library").addEventListener("change", () => { kbAskClear(); kbLoad(true); });
kbEl("kb-ask-form").addEventListener("submit", kbAskSubmit);
kbEl("kb-ask-question").addEventListener("input", kbAskSetAvailability);
kbEl("kb-ask-question").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    kbEl("kb-ask-form").requestSubmit();
  }
});
kbEl("kb-ask-clear").addEventListener("click", kbAskClear);
kbEl("kb-ask-transcript").addEventListener("click", (event) => {
  const ref = event.target.closest("[data-ask-citation]");
  if (!ref) return;
  kbAskNavigateCitation(ref.dataset.askTurn, ref.dataset.askCitation);
});
kbEl("kb-space-filter").addEventListener("input", renderKbSpaces);
kbEl("kb-docs-q").addEventListener("input", renderKbDocs);
kbEl("kb-docs-scope").addEventListener("click", (e) => {
  const b = e.target.closest("[data-scope]");
  if (b) kbSetDocsScope(b.dataset.scope);
});
kbEl("kb-space-select").addEventListener("change", (e) => kbSelectSpace(e.target.value));
kbEl("kb-space-list").addEventListener("click", (e) => {
  const b = e.target.closest("[data-space]");
  if (b) kbSelectSpace(b.dataset.space);
});
kbEl("kb-tabs").addEventListener("click", (e) => {
  const tab = e.target.closest("[data-tab]");
  if (!tab || tab.dataset.tab === kb.tab) return;
  kb.tab = tab.dataset.tab;
  kbLoad(true);
});
kbEl("kb-prev").addEventListener("click", () => kbGoPage(-1));
kbEl("kb-next").addEventListener("click", () => kbGoPage(1));
kbEl("kb-results").addEventListener("click", (e) => {
  if (e.target.closest(".kb-clear")) {
    kb.q = ""; kb.doc = ""; kb.tab = "all"; kbEl("kb-q").value = "";
    kbLoad(true);
    return;
  }
  const row = e.target.closest("[data-unit]");
  if (row) kbOpenDetail(row.dataset.unit, true);
});
kbEl("kb-results").addEventListener("keydown", (e) => {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const rows = [...document.querySelectorAll(".kb-row")];
  const i = rows.indexOf(document.activeElement);
  if (i < 0) return;
  e.preventDefault();
  const next = rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
  next.focus();
  if (!kbEl("kb-detail").hidden && !kbOverlay()) kbOpenDetail(next.dataset.unit);
});
kbEl("kb-detail-close").addEventListener("click", kbCloseDetail);
kbEl("kb-detail-backdrop").addEventListener("click", kbCloseDetail);
kbEl("kb-detail").addEventListener("click", (e) => {
  const b = e.target.closest("[data-review]");
  if (b) kbReview(b.dataset.review);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !kbEl("kb-detail").hidden) kbCloseDetail();
});

// ---------------------------------------------------------------- live mode (same-origin API, signed-in staff)
// The screen stays in its loading state until /api/me answers, so it is drawn once: live or sample.
function kbEnterPreviewMode() {
  document.body.dataset.auth = "preview";
  kbEl("kb-data-label").textContent = "Sample data";
  kbAskScopeText();
  kbAskSetAvailability();
  renderKbSpaces();
  kbLoad(true);
  kbLoadDocs();
}

async function kbEnterLiveMode() {
  let me;
  try {
    me = await kbApi("/api/me");
  } catch (error) {
    kbEnterPreviewMode();                     // not signed in through the container: sample data
    return;
  }
  try {
    await kbReloadSpaces();
  } catch (error) {
    kbEnterPreviewMode();
    kbEl("kb-count").textContent = "Signed in, but the knowledge base could not be reached: " + error.message;
    return;
  }
  kb.live = true;
  document.body.dataset.auth = "live";
  const badge = document.querySelector(".preview-badge");
  const identity = document.querySelector("#signed-in-identity");
  const name = document.querySelector("#signed-in-name");
  const email = document.querySelector("#signed-in-email");
  const signOut = document.querySelector("#sign-out-link");
  if (badge) badge.hidden = true;
  if (identity && name && email) {
    name.textContent = me.display_name || me.name || "Signed in";
    email.textContent = me.email || "";
    email.hidden = !me.email;
    identity.hidden = false;
  }
  if (signOut && typeof me.sign_out_url === "string" && me.sign_out_url.startsWith("/")) {
    signOut.href = me.sign_out_url;
    signOut.hidden = false;
  }
  kbAskScopeText();
  kbAskSetAvailability();
  if (!kbSpaces.some((s) => s.code === kb.space)) {
    const firstClient = kbSpaces.filter((s) => s.kind === "client").sort((a, b) => b.code.localeCompare(a.code))[0];
    kb.space = firstClient ? firstClient.code : "COMPANY";
  }
  kbEl("kb-upload-box").hidden = false;
  kbEl("kb-mode-note").hidden = true;
  kbEl("kb-conn-label").textContent = "Connected";
  kbEl("kb-data-label").textContent = "Live data";
  document.querySelectorAll(".role-box").forEach((el) => { el.hidden = true; });
  const notice = document.querySelector(".demo-notice");
  if (notice) notice.hidden = true;                       // signed in: the name in the top bar says it
  const knowledgeStatus = document.querySelector("#knowledge-connection-status");
  if (knowledgeStatus) knowledgeStatus.textContent = "Connected";
  const knowledgeCopy = document.querySelector("#knowledge-connection-copy");
  if (knowledgeCopy) knowledgeCopy.textContent = "Documents are stored privately and indexed into searchable, cited knowledge.";
  const permissionPanel = document.querySelector("#permission-panel");
  if (permissionPanel) permissionPanel.hidden = true;            // the role selector is a preview-only control
  const emailStatus = document.querySelector("#email-connection-status");
  if (emailStatus) emailStatus.textContent = "Connected";
  const emailCopy = document.querySelector("#email-connection-copy");
  if (emailCopy) emailCopy.textContent = "Your mailbox and the shared hello@ inbox are available through Microsoft 365.";
  const emailLink = document.querySelector("#email-connection-link");
  if (emailLink) emailLink.textContent = "Open mail";
  renderKbSpaces();
  await kbRefreshLive();
}

// ---------------------------------------------------------------- smart intake: drop -> proposal card -> confirm (T-15, T-20)
const kbDrop = kbEl("kb-drop");
const kbFiles = kbEl("kb-intake-files");
const KB_STAGES = { queued: "Waiting to start", reading: "Reading the file", embedding: "Indexing sections",
  extracting: "Extracting knowledge", saving: "Saving and de-duplicating" };
const KB_STAGE_ORDER = ["reading", "embedding", "extracting", "saving"];

function kbProgressHtml() {
  return '<div class="kb-progress" data-role="progress" hidden><p class="kb-progress-label"></p>' +
    '<progress max="100"></progress><p class="kb-progress-note"></p></div>';
}

function kbSetProgress(box, label, percent, note) {
  box.hidden = false;
  box.querySelector(".kb-progress-label").textContent = label;
  const bar = box.querySelector("progress");
  if (percent == null) bar.removeAttribute("value"); else bar.value = percent;
  bar.hidden = percent === false;
  box.querySelector(".kb-progress-note").textContent = note || "";
}

function kbDuration(seconds) {
  const s = Math.max(0, Math.round(seconds));
  return s < 60 ? s + "s" : Math.floor(s / 60) + "m " + String(s % 60).padStart(2, "0") + "s";
}

function kbEta(range) {
  if (!range) return "";
  const [lo, hi] = range;
  if (hi < 60) return "less than a minute left";
  const a = Math.max(1, Math.round(lo / 60));
  const b = Math.max(a, Math.ceil(hi / 60));
  return a === b ? "about " + a + " min left" : "about " + a + "–" + b + " min left";
}

function kbMb(bytes) {
  return (bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0) + " MB";
}

function kbCard(item) {
  if (item.error) {
    return '<article class="kb-card kb-card-error"><strong>' + escapeHtml(item.filename) + "</strong><p>" + escapeHtml(item.error) + "</p></article>";
  }
  const p = item.proposal;
  const tags = [].concat(p.facets.industry, p.facets.process, p.facets.topic).map((t) =>
    '<span class="kb-space">' + escapeHtml(kbFacetLabel(t)) + "</span>").join("");
  let dup = "";
  if (p.duplicate.kind === "identical") {
    dup = '<p class="kb-dup">Already in the knowledge base as "' + escapeHtml(p.duplicate.title) + '" (' + escapeHtml(p.duplicate.space) + ").</p>";
  } else if (p.duplicate.kind === "similar") {
    dup = '<p class="kb-dup">Looks like a new version of "' + escapeHtml(p.duplicate.title) + '" (' + Math.round(p.duplicate.similarity * 100) +
      "% similar). Repeated knowledge will be merged, not duplicated.</p>";
  }
  const spaceOptions = kbSpaces.map((s) => '<option value="' + escapeHtml(s.code) + '"' + (s.code === p.space.code ? " selected" : "") + ">" +
    escapeHtml(s.label) + "</option>").join("") +
    (p.space.new ? '<option value="' + escapeHtml(p.space.code) + '" selected>New: ' + escapeHtml(p.space.code + " · " + p.space.name) + "</option>" : "");
  const actions = p.duplicate.kind === "identical"
    ? '<button class="button button-secondary" type="button" data-act="discard">Remove</button>'
    : '<button class="button button-primary" type="button" data-act="confirm">Confirm</button>' +
      '<button class="button button-secondary" type="button" data-act="edit">Edit</button>' +
      '<button class="button button-secondary" type="button" data-act="discard">Discard</button>';
  return '<article class="kb-card" data-intake="' + escapeHtml(item.id) + '">' +
    '<div class="kb-card-head"><strong>' + escapeHtml(p.title) + '</strong><span class="kb-type">' + escapeHtml(p.doc_kind.replace("_", " ")) + "</span></div>" +
    (p.space.uncertain ? '<p class="kb-dup">Client not identified in the document. Enter the client / project name below, or choose an existing space.</p>'
      : '<p class="kb-card-space">' + (p.space.new ? "New client project " : "Goes to ") + "<strong>" + escapeHtml(p.space.code + " · " + p.space.name) + "</strong></p>") +
    (p.summary ? '<p class="kb-card-summary">' + escapeHtml(p.summary) + "</p>" : "") +
    '<div class="kb-card-tags">' + tags + "</div>" + dup +
    '<div class="kb-card-edit"' + (p.space.uncertain ? "" : " hidden") + '><label>Space <select data-field="space_code">' + spaceOptions + "</select></label>" +
    '<label>New space name <input data-field="new_space_name" value="' + escapeHtml(p.space.new ? p.space.name : "") + '"></label>' +
    '<label>Title <input data-field="title" value="' + escapeHtml(p.title) + '"></label></div>' +
    '<div class="kb-card-actions">' + actions + "</div>" + kbProgressHtml() + "</article>";
}

function kbUpload(form, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/intake/analyze");
    xhr.withCredentials = true;
    xhr.responseType = "json";
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded, e.total); };
    xhr.upload.onload = () => onProgress(null, null);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.response);
      else reject(new Error((xhr.response && xhr.response.detail) || String(xhr.status)));
    };
    xhr.onerror = () => reject(new Error("network error"));
    xhr.send(form);
  });
}

async function kbAnalyze(fileList) {
  const files = [...fileList].slice(0, 10);
  if (!files.length) return;
  const box = kbEl("kb-upload-progress");
  const status = kbEl("kb-upload-status");
  const count = files.length + " file" + (files.length === 1 ? "" : "s");
  const size = files.reduce((n, f) => n + f.size, 0);
  status.textContent = "";
  kbSetProgress(box, "Uploading " + count + " · 0 of " + kbMb(size), 0);
  const form = new FormData();
  files.forEach((f) => form.append("files", f));
  let analysing = null;
  try {
    const items = await kbUpload(form, (loaded, total) => {
      if (loaded != null) {
        kbSetProgress(box, "Uploading " + count + " · " + kbMb(loaded) + " of " + kbMb(total), Math.round(100 * loaded / total));
        return;
      }
      if (analysing) return;
      const started = Date.now();
      const tick = () => kbSetProgress(box, "Reading and classifying " + count + " · " + kbDuration((Date.now() - started) / 1000), null,
        "The assistant reads the opening pages of each file. Upload finished; this step has no measurable progress.");
      tick();
      analysing = setInterval(tick, 1000);
    });
    kbEl("kb-cards").insertAdjacentHTML("beforeend", items.map(kbCard).join(""));
    status.textContent = "Check each card and press Confirm.";
  } catch (error) {
    status.textContent = "Could not read the files: " + error.message + ". Nothing was filed; try again.";
  } finally {
    clearInterval(analysing);
    box.hidden = true;
  }
}

async function kbWatch(card, id) {
  const box = card.querySelector('[data-role="progress"]');
  const started = Date.now();
  kbSetProgress(box, KB_STAGES.queued, null);
  while (Date.now() - started < 30 * 60 * 1000) {
    let st;
    try {
      st = await kbApi("/api/intake/" + id);
    } catch (error) {
      kbSetProgress(box, "Connection lost, retrying… (" + error.message + ")", null);
      await new Promise((r) => setTimeout(r, 10000));
      continue;
    }
    if (st.status === "done") {
      const r = st.result || {};
      const kinds = Object.entries(r.units || {}).map(([k, n]) => n + " " + k.replace("_", " ")).join(", ") || "no new items";
      kbSetProgress(box, "Done in " + kbDuration((Date.now() - started) / 1000) + ": " + kinds + ".", false,
        "Published " + (r.published || 0) + ", to review " + (r.candidate || 0) + ", merged duplicates " + (r.merged_duplicates || 0) + ".");
      card.classList.add("kb-card-done");
      kbRefreshLive();
      return;
    }
    if (st.status === "failed") {
      kbSetProgress(box, "Processing failed. The file is stored; please try again or contact IT.", false);
      card.classList.add("kb-card-error");
      return;
    }
    const pg = st.progress || { stage: "queued" };
    const step = KB_STAGE_ORDER.indexOf(pg.stage);
    let label = (step >= 0 ? "Step " + (step + 1) + " of 4 · " : "") + (KB_STAGES[pg.stage] || pg.stage);
    if (pg.stage === "extracting" && pg.chunks_total) label += ": " + pg.chunks_done + " of " + pg.chunks_total + " sections (" + pg.percent + "%)";
    const note = [kbDuration((Date.now() - started) / 1000) + " elapsed",
      pg.units_found ? pg.units_found + " items found so far" : "",
      pg.stage === "extracting" ? (kbEta(pg.eta_seconds) || "estimating time left…") : ""].filter(Boolean).join(" · ");
    kbSetProgress(box, label, pg.stage === "extracting" ? pg.percent : null, note);
    await new Promise((r) => setTimeout(r, Date.now() - started < 5 * 60 * 1000 ? 3000 : 10000));
  }
  kbSetProgress(box, "Still processing after 30 minutes. Refresh the page later to see the result.", false);
}

kbEl("kb-cards").addEventListener("click", async (event) => {
  const btn = event.target.closest("[data-act]");
  if (!btn) return;
  const card = btn.closest("[data-intake]");
  const id = card.dataset.intake;
  if (btn.dataset.act === "edit") { card.querySelector(".kb-card-edit").hidden = false; return; }
  if (btn.dataset.act === "discard") {
    try { await kbApi("/api/intake/" + id + "/discard", { method: "POST" }); } catch (e) { /* already gone */ }
    card.remove();
    return;
  }
  const edit = card.querySelector(".kb-card-edit");
  const body = {};
  if (!edit.hidden) edit.querySelectorAll("[data-field]").forEach((el) => { if (el.value) body[el.dataset.field] = el.value; });
  card.querySelectorAll("[data-act]").forEach((b) => { b.disabled = true; });
  try {
    const res = await kbApi("/api/intake/" + id + "/confirm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!kbSpaces.some((s) => s.code === res.space_code)) await kbReloadSpaces();
    kbSelectSpace(res.space_code);
    kbWatch(card, id);
  } catch (error) {
    kbSetProgress(card.querySelector('[data-role="progress"]'), "Could not confirm: " + error.message, false);
    card.querySelectorAll("[data-act]").forEach((b) => { b.disabled = false; });
  }
});

kbDrop.addEventListener("click", () => kbFiles.click());
kbDrop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); kbFiles.click(); } });
kbFiles.addEventListener("change", () => { kbAnalyze(kbFiles.files); kbFiles.value = ""; });
["dragenter", "dragover"].forEach((t) => kbDrop.addEventListener(t, (e) => { e.preventDefault(); kbDrop.classList.add("is-over"); }));
["dragleave", "drop"].forEach((t) => kbDrop.addEventListener(t, (e) => { e.preventDefault(); kbDrop.classList.remove("is-over"); }));
kbDrop.addEventListener("drop", (e) => kbAnalyze(e.dataTransfer.files));

kbEnterLiveMode();

renderRole();
showScreen();
