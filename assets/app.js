import {STATUSES, parseLegacyContacts, normalizeLogs, legacyLogKey, reportBounds, csvCell} from './migration.js';
import {buildLastCalls, rememberCall, matchesCallFilter, compareLastCall, callDay, callDayLabel} from './call-home.js?v=20261217';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fold = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replaceAll('đ', 'd').replaceAll('Đ', 'D').toLowerCase();
const formatTime = value => value ? new Date(value).toLocaleString('vi-VN', {timeZone: 'Asia/Ho_Chi_Minh', hour12: false}) : 'Chưa có';
const dateVN = value => new Date(new Date(value).getTime() + 7 * 3600000).toISOString().slice(0, 10);

const STATUS_CONFIG = {
  "Chưa gọi": { label: "Chưa gọi", color: "bg-slate-100 text-slate-700 border-slate-300", badgeColor: "bg-slate-500" },
  "1. Không nghe máy": { label: "1. Không nghe máy", color: "bg-amber-50 text-amber-800 border-amber-300", badgeColor: "bg-amber-500" },
  "2. Thuê bao / Bận máy": { label: "2. Thuê bao / Bận", color: "bg-orange-50 text-orange-800 border-orange-300", badgeColor: "bg-orange-500" },
  "3. Hẹn gọi lại": { label: "3. Hẹn gọi lại", color: "bg-yellow-50 text-yellow-900 border-yellow-300", badgeColor: "bg-yellow-500" },
  "4. Nhầm người / Chuyển người khác": { label: "4. Chuyển người khác", color: "bg-blue-50 text-blue-800 border-blue-300", badgeColor: "bg-blue-500" },
  "5. Đã kết nối Zalo / Gửi tài liệu": { label: "5. Gửi Zalo/Catalog", color: "bg-cyan-50 text-cyan-800 border-cyan-300", badgeColor: "bg-cyan-500" },
  "6. Khách quan tâm / Tiềm năng": { label: "6. Tiềm năng cao", color: "bg-emerald-50 text-emerald-800 border-emerald-300", badgeColor: "bg-emerald-500" },
  "7. Hẹn gặp nhà máy / Đã chốt dự án": { label: "7. Hẹn gặp / Chốt DA", color: "bg-teal-50 text-teal-900 border-teal-300", badgeColor: "bg-teal-600" },
  "8. Sai số / Nghỉ việc": { label: "8. Sai số / Nghỉ việc", color: "bg-rose-50 text-rose-800 border-rose-300", badgeColor: "bg-rose-500" },
  "9. Từ chối / Không có nhu cầu": { label: "9. Từ chối", color: "bg-gray-100 text-gray-700 border-gray-300", badgeColor: "bg-gray-500" }
};

const state = {
  profile: null,
  customers: [],
  lastCalls: new Map(),
  callHistoryReady: false,
  profiles: [],
  selected: new Set(),
  page: 0,
  pageSize: 20,
  activeProvince: 'ALL',
  activeArea: 'ALL',
  activeFilter: 'CALLED',
  activeSearchQuery: '',
  activeSort: 'call_desc',
  activeAssigneeFilter: '',
  generation: 0,
  refreshing: false,
  noteDrafts: new Map(),
  noteSaves: new Map(),
  noteMutationVersion: 0,
  currentRecordingContactId: null,
  historyCustomerId: null,
  historyRequest: 0,
  historyActivities: new Map(),
  deletingAttachments: new Set(),
  callLaunching: false,
  micTesting: false,
  recordingStarting: false,
  recordingSaving: false,
  recordingVersion: 0,
  latestRecordings: new Map(),
  quickAudioRequest: 0,
  quickAudioCustomerId: null,
  quickAudioActivityId: null,
  activeRecorder: null,
  activeRecordingStream: null,
  recordingTimerInterval: null,
  recordingStartTime: 0,
  recordedChunks: []
};

let client;
let toastTimer;
const config = window.TELESALES_CONFIG || {};
const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(config.supabaseUrl || '') && (/^sb_publishable_/.test(config.publishableKey || '') || /^eyJ/.test(config.publishableKey || ''));

const admin = () => state.profile?.role === 'admin';

function toast(message, type = 'info') {
  const box = $('#toast');
  if (!box) return;
  box.textContent = message;
  box.className = `fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-2xl shadow-xl text-xs font-semibold text-white backdrop-blur-sm transition-all transform duration-200 show ${
    type === 'error' ? 'bg-rose-900/95 border border-rose-700' :
    type === 'success' ? 'bg-emerald-900/95 border border-emerald-700' :
    'bg-slate-900/95 border border-slate-700'
  }`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    box.className = box.className.replace('show', '') + ' translate-y-10 opacity-0 pointer-events-none';
  }, 4000);
}

function errorText(err) {
  if (/Invalid login credentials/i.test(err?.message || '')) return 'Email hoặc mật khẩu không đúng.';
  if (/fetch|network|Failed to send/i.test(err?.message || '')) return 'Không kết nối được hệ thống. Kiểm tra mạng và thử lại.';
  if (err?.code === '42501') return 'Tài khoản không có quyền thực hiện thao tác này.';
  if (err?.code === '23505') return 'Dữ liệu này đã tồn tại trên hệ thống.';
  return err?.message || 'Không thể hoàn tất thao tác.';
}

function copyToClipboard(text) {
  navigator.clipboard.writeText(text).then(() => {
    toast(`Đã sao chép SĐT: ${text}`, 'success');
  }).catch(() => {
    toast('Không thể sao chép SĐT', 'error');
  });
}

// ========================================================
// AUTHENTICATION & BOOTSTRAP
// ========================================================
async function logout(message = 'Đã đăng xuất khỏi hệ thống.') {
  cleanupRecordingUI();
  closeQuickAudio();
  state.latestRecordings.clear();
  state.noteDrafts.clear();
  state.noteSaves.clear();
  state.noteMutationVersion++;
  state.callLaunching = false;
  state.micTesting = false;
  if ($('#testMicBtn')) $('#testMicBtn').disabled = false;
  $('#microphoneStatus')?.classList.add('hidden');
  state.generation++;
  state.profile = null;
  state.customers = [];
  state.lastCalls.clear();
  state.callHistoryReady = false;
  state.activeFilter = 'CALLED';
  state.activeSort = 'call_desc';
  if ($('#sortBySelect')) $('#sortBySelect').value = state.activeSort;
  syncFilterPills();
  state.profiles = [];
  state.historyCustomerId = null;
  state.historyRequest++;
  state.historyActivities.clear();
  state.deletingAttachments.clear();
  if ($('#historyModal')?.open) $('#historyModal').close();
  state.selected.clear();
  try { await client.auth.signOut({scope: 'local'}); } catch {}
  sessionStorage.removeItem('telesales-team-auth');
  $('#mainApp')?.classList.add('hidden');
  $('#loginScreen')?.classList.remove('hidden');
  if (message && $('#loginErrorText')) {
    $('#loginErrorText').textContent = message;
    $('#loginError')?.classList.remove('hidden');
  }
}

async function allRows(table, columns = '*', filter = q => q) {
  const output = [];
  for (let start = 0;; start += 1000) {
    const {data, error} = await filter(client.from(table).select(columns)).order('id').range(start, start + 999);
    if (error) throw error;
    output.push(...data);
    if (data.length < 1000) return output;
  }
}

async function bootstrap(session) {
  if (!session) {
    $('#mainApp')?.classList.add('hidden');
    $('#loginScreen')?.classList.remove('hidden');
    return;
  }
  if (state.profile?.id === session.user.id) return;
  state.generation++;
  const gen = state.generation;

  try {
    const {data: profile, error} = await client.from('ts_profiles').select('*').eq('id', session.user.id).single();
    if (gen !== state.generation) return;
    if (error?.code === 'PGRST116') return logout('Tài khoản chưa được cấp quyền Telesales. Vui lòng liên hệ quản trị viên.');
    if (error) throw error;
    if (!profile.active) return logout('Tài khoản chưa được kích hoạt hoặc đã bị tạm khóa.');

    state.profile = profile;
    $('#loginError')?.classList.add('hidden');
    $('#loginForm')?.reset();
    if ($('#accountName')) $('#accountName').textContent = profile.full_name || session.user.email;
    if ($('#accountRole')) $('#accountRole').textContent = admin() ? 'QUẢN TRỊ' : 'NHÂN VIÊN';
    $$('.admin-only').forEach(e => e.classList.toggle('hidden', !admin()));

    $('#loginScreen')?.classList.add('hidden');
    $('#mainApp')?.classList.remove('hidden');

    await refresh();
  } catch (err) {
    if (gen === state.generation) {
      if ($('#loginErrorText')) $('#loginErrorText').textContent = errorText(err);
      $('#loginError')?.classList.remove('hidden');
    }
  }
}

async function refresh() {
  // Do not interrupt a note editor or replace optimistic note data while saving.
  if (!state.profile || state.refreshing || focusedContactNote() || state.noteSaves.size) return;
  state.refreshing = true;
  const gen = state.generation;
  const noteVersion = state.noteMutationVersion;

  try {
    const [customers, profiles, history, audio] = await Promise.all([
      allRows('ts_customers'),
      admin() ? allRows('ts_profiles', 'id,full_name,role,active') : Promise.resolve([]),
      allRows('ts_activities', 'id,customer_id,created_at,event_type', q => q.eq('event_type', 'call'))
        .then(rows => ({rows})).catch(error => ({error})),
      allRows('ts_activities', 'id,customer_id,created_at,attachment_path', q => q.not('attachment_path','is',null))
        .then(rows => ({rows})).catch(error => ({error}))
    ]);

    // An editor/save may have started while the network requests were in flight.
    if (gen !== state.generation || focusedContactNote() || state.noteSaves.size ||
        noteVersion !== state.noteMutationVersion) return;

    state.customers = customers;
    state.profiles = profiles;
    if (!audio.error) {
      state.latestRecordings = indexLatestRecordings(audio.rows);
      // Stop the active player if the underlying recording is no longer visible.
      if (state.quickAudioActivityId && !audio.rows.some(a => a.id === state.quickAudioActivityId)) closeQuickAudio();
    }
    if (state.quickAudioCustomerId && !customers.some(c => c.id === state.quickAudioCustomerId)) closeQuickAudio();
    if (!history.error) {
      state.lastCalls = buildLastCalls(history.rows);
      state.callHistoryReady = true;
    }
    const warning = $('#callHistoryWarning');
    if (warning) warning.classList.toggle('hidden', !history.error);
    // In case the history query fails on initial load, keep the directory usable.
    if (history.error && !state.callHistoryReady && ['CALLED','TODAY'].includes(state.activeFilter)) {
      state.activeFilter = 'ALL';
      syncFilterPills();
    }

    updateAdminStaffDropdowns();
    updateStatusCounts();
    buildAreaTree();
    renderContactCards();
    if (admin()) renderStaffList();
  } catch (err) {
    toast(errorText(err), 'error');
  } finally {
    state.refreshing = false;
  }
}

// ========================================================
// AREA HIERARCHY TREE
// ========================================================
function buildAreaTree() {
  const container = $('#areaTreeContainer');
  if (!container) return;
  container.innerHTML = '';

  const tree = {};
  state.customers.forEach(c => {
    const prov = c.province || 'Khác';
    const ar = c.area || 'Khác';
    if (!tree[prov]) tree[prov] = { total: 0, areas: {} };
    tree[prov].total++;
    tree[prov].areas[ar] = (tree[prov].areas[ar] || 0) + 1;
  });

  const sortedProvinces = Object.entries(tree).sort((a, b) => b[1].total - a[1].total);

  for (const [prov, pData] of sortedProvinces) {
    const provEl = document.createElement('div');
    provEl.className = 'rounded-xl border border-slate-100 overflow-hidden bg-slate-50/50 mb-1';

    const isProvActive = (state.activeProvince === prov && state.activeArea === 'ALL');

    provEl.innerHTML = `
      <button 
        data-prov="${escape(prov)}" 
        class="w-full px-3 py-2 text-left font-bold flex items-center justify-between transition ${isProvActive ? 'bg-blue-600 text-white' : 'text-slate-800 hover:bg-slate-100'}"
      >
        <div class="flex items-center gap-1.5 truncate text-xs">
          <i class="fa-solid fa-chevron-right text-[10px] ${isProvActive ? 'text-white' : 'text-slate-400'}"></i>
          <span class="truncate">${escape(prov)}</span>
        </div>
        <span class="text-[10.5px] px-2 py-0.5 rounded-full font-semibold ${isProvActive ? 'bg-blue-700 text-white' : 'bg-slate-200/80 text-slate-700'}">
          ${pData.total}
        </span>
      </button>
      
      <div class="p-1 space-y-0.5 border-t border-slate-100 bg-white">
        ${Object.entries(pData.areas).sort((a,b) => b[1] - a[1]).map(([ar, count]) => {
          const isArActive = (state.activeProvince === prov && state.activeArea === ar);
          return `
            <button 
              data-prov="${escape(prov)}" data-area="${escape(ar)}" 
              class="w-full px-2.5 py-1.5 rounded-lg text-left text-[11.5px] flex items-center justify-between transition ${isArActive ? 'bg-blue-50 text-blue-700 font-bold border border-blue-200' : 'text-slate-600 hover:bg-slate-50'}"
            >
              <span class="truncate pr-1">${escape(ar)}</span>
              <span class="text-[10px] text-slate-400 font-medium">${count}</span>
            </button>
          `;
        }).join('')}
      </div>
    `;

    container.appendChild(provEl);
  }
}

function resetAreaFilter() {
  state.activeProvince = 'ALL';
  state.activeArea = 'ALL';
  state.page = 0;
  if ($('#activeAreaLabel')) $('#activeAreaLabel').textContent = 'Tất cả khu vực';
  buildAreaTree();
  renderContactCards();
}

// ========================================================
// STATUS COUNTS & PROGRESS
// ========================================================
function syncFilterPills() {
  $$('[data-status-filter]').forEach(b => {
    const active = b.dataset.statusFilter === state.activeFilter;
    b.className = active
      ? 'px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap bg-blue-600 text-white shadow-sm transition'
      : 'px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap bg-slate-800 hover:bg-slate-700 text-slate-300 transition';
    b.setAttribute('aria-pressed', String(active));
  });
}
function updateStatusCounts() {
  const counts = {
    ALL: state.customers.length,
    'Chưa gọi': 0,
    'Hẹn gọi lại': 0,
    'Tiềm năng': 0,
    'Đã gặp': 0,
    'Sai số': 0
  };

  let totalCalled = 0;

  state.customers.forEach(c => {
    const st = c.status || 'Chưa gọi';
    if (st === 'Chưa gọi') {
      counts['Chưa gọi']++;
    } else {
      totalCalled++;
      if (st.includes('Hẹn gọi lại')) counts['Hẹn gọi lại']++;
      else if (st.includes('Tiềm năng') || st.includes('Zalo')) counts['Tiềm năng']++;
      else if (st.includes('Đã gặp') || st.includes('chốt')) counts['Đã gặp']++;
      else if (st.includes('Sai số') || st.includes('Nghỉ việc')) counts['Sai số']++;
    }
  });

  const setText = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };

  const today = callDay(new Date());
  const withCalls = state.customers.filter(c => matchesCallFilter(c, state.lastCalls, 'CALLED', today));
  const calledToday = withCalls.filter(c => matchesCallFilter(c, state.lastCalls, 'TODAY', today));
  setText('count-called', state.callHistoryReady ? withCalls.length : '—');
  setText('count-today', state.callHistoryReady ? calledToday.length : '—');
  setText('count-all', counts.ALL);
  setText('count-chua-goi', counts['Chưa gọi']);
  setText('count-hen-goi-lai', counts['Hẹn gọi lại']);
  setText('count-tiem-nang', counts['Tiềm năng']);
  setText('count-da-gap', counts['Đã gặp']);
  setText('count-sai-so', counts['Sai số']);

  setText('totalContactsBadge', state.customers.length);
  const pct = state.customers.length ? Math.round((totalCalled / state.customers.length) * 100) : 0;
  setText('calledProgressBadge', `Đã gọi: ${totalCalled}/${state.customers.length} (${pct}%)`);
}

function updateAdminStaffDropdowns() {
  if (!admin()) return;
  const staffOptions = state.profiles.filter(p => p.role === 'staff');
  
  const filterHtml = '<option value="">Tất cả nhân viên</option><option value="unassigned">-- Chưa phân công --</option>' +
    staffOptions.map(s => `<option value="${escape(s.id)}">${escape(s.full_name || 'Nhân viên')} ${s.active ? '' : '(Khóa)'}</option>`).join('');
  $('#filterAssignee').innerHTML = filterHtml;
  $('#filterAssignee').value = state.activeAssigneeFilter;

  const bulkHtml = '<option value="">-- Giao cho nhân viên --</option><option value="unassign">-- Thu hồi phân công --</option>' +
    staffOptions.filter(s => s.active).map(s => `<option value="${escape(s.id)}">${escape(s.full_name || 'Nhân viên')}</option>`).join('');
  $('#bulkAssigneeSelect').innerHTML = bulkHtml;
}

// ========================================================
// FILTER & RENDER CONTACT CARDS
// ========================================================
function filteredCustomers() {
  const today = callDay(new Date());
  return state.customers.filter(c => {
    if (!matchesCallFilter(c, state.lastCalls, state.activeFilter, today)) return false;
    // 1. Area filter
    if (state.activeProvince !== 'ALL' && (c.province || 'Khác') !== state.activeProvince) return false;
    if (state.activeArea !== 'ALL' && (c.area || 'Khác') !== state.activeArea) return false;

    // 2. Status category filter
    if (state.activeFilter === 'Chưa gọi' && c.status !== 'Chưa gọi') return false;
    if (state.activeFilter === 'Hẹn gọi lại' && !c.status.includes('Hẹn gọi lại')) return false;
    if (state.activeFilter === 'Tiềm năng' && !(c.status.includes('Tiềm năng') || c.status.includes('Zalo'))) return false;
    if (state.activeFilter === 'Đã gặp' && !(c.status.includes('Đã gặp') || c.status.includes('chốt'))) return false;
    if (state.activeFilter === 'Sai số' && !(c.status.includes('Sai số') || c.status.includes('Nghỉ việc'))) return false;

    // 3. Assignee filter (Admin)
    if (admin() && state.activeAssigneeFilter) {
      if (state.activeAssigneeFilter === 'unassigned') {
        if (c.assigned_to) return false;
      } else if (c.assigned_to !== state.activeAssigneeFilter) {
        return false;
      }
    }

    // 4. Search query
    if (state.activeSearchQuery) {
      const q = fold(state.activeSearchQuery);
      const corpus = fold(`${c.customer} ${c.contact} ${c.position} ${c.phone} ${c.email} ${c.address} ${c.area} ${c.province} ${c.legacy_sales_person} ${c.original_note} ${c.call_note} ${c.legacy_id}`);
      if (!corpus.includes(q)) return false;
    }

    return true;
  });
}

function sortedCustomers() {
  return filteredCustomers().sort((a, b) => {
    if (state.activeSort === 'call_desc') return compareLastCall(a, b, state.lastCalls);
    if (state.activeSort === 'call_asc') return compareLastCall(a, b, state.lastCalls, true);
    if (state.activeSort === 'id_asc') return (parseInt(a.legacy_id) || 0) - (parseInt(b.legacy_id) || 0);
    if (state.activeSort === 'company_asc') return (a.customer || '').localeCompare(b.customer || '', 'vi');
    if (state.activeSort === 'contact_asc') return (a.contact || '').localeCompare(b.contact || '', 'vi');
    if (state.activeSort === 'status_asc') return (a.status || '').localeCompare(b.status || '', 'vi');
    if (state.activeSort === 'updated_desc') return new Date(b.updated_at || 0) - new Date(a.updated_at || 0);
    return 0;
  });
}

function renderContactCards() {
  // Replacing the DOM would drop the caret and can discard uncommitted text.
  // All background and explicit renders share this guard.
  if (focusedContactNote()) return;
  const container = $('#contactsContainer');
  const emptyEl = $('#emptyState');
  const countLabel = $('#renderedCountLabel');
  const paginationBar = $('#paginationBar');
  const filtered = sortedCustomers();
  const historyMode = ['CALLED','TODAY'].includes(state.activeFilter);
  const emptyTitle = $('#emptyTitle');
  if (emptyTitle) emptyTitle.textContent = historyMode
    ? (state.activeFilter === 'TODAY' ? 'Chưa tìm thấy cuộc gọi hôm nay' : 'Chưa tìm thấy liên hệ đã gọi')
    : 'Không tìm thấy liên hệ phù hợp';
  if ($('#selectAllCheckbox')) $('#selectAllCheckbox').checked = false;

  if (countLabel) countLabel.textContent = `Hiển thị ${filtered.length} liên hệ`;

  if (filtered.length === 0) {
    if (container) container.innerHTML = '';
    emptyEl?.classList.remove('hidden');
    paginationBar?.classList.add('hidden');
    return;
  }

  emptyEl?.classList.add('hidden');
  paginationBar?.classList.remove('hidden');

  // Pagination slice
  const totalPages = Math.ceil(filtered.length / state.pageSize) || 1;
  if (state.page >= totalPages) state.page = totalPages - 1;
  if (state.page < 0) state.page = 0;

  if ($('#pageLabel')) $('#pageLabel').textContent = `Trang ${state.page + 1} / ${totalPages}`;
  if ($('#prevPageBtn')) $('#prevPageBtn').disabled = state.page === 0;
  if ($('#nextPageBtn')) $('#nextPageBtn').disabled = state.page >= totalPages - 1;

  const currentSlice = filtered.slice(state.page * state.pageSize, (state.page + 1) * state.pageSize);

  // Profile lookup
  const profileMap = new Map(state.profiles.map(p => [p.id, p.full_name]));

  // Group by Vietnam calendar day when sorting by the latest call.
  const grouped = state.callHistoryReady && ['call_desc','call_asc'].includes(state.activeSort);
  const today = callDay(new Date());
  let previousDay = null;
  if ($('#selectAllCheckbox')) $('#selectAllCheckbox').checked = currentSlice.length > 0 && currentSlice.every(c => state.selected.has(c.id));
  // Build Cards HTML
  container.innerHTML = currentSlice.map(c => {
    const lastCall = state.lastCalls.get(c.id);
    const day = callDay(lastCall);
    const dayHeader = grouped && day !== previousDay
      ? `<div class="col-span-full flex items-center gap-2 py-1.5"><h2 class="text-xs font-bold ${day === today ? 'text-emerald-700' : 'text-slate-700'}">${escape(callDayLabel(day, today))}</h2><span class="flex-1 border-t border-slate-200"></span></div>`
      : '';
    previousDay = day;
    const statusCfg = STATUS_CONFIG[c.status] || STATUS_CONFIG["Chưa gọi"];
    const hasAudio = !!c.call_note?.includes('audio:') || false;
    const cleanPhone = (c.phone || '').replace(/[^0-9+]/g, '');
    const isChecked = state.selected.has(c.id);

    const assigneeName = c.assigned_to ? (profileMap.get(c.assigned_to) || 'Nhân viên') : (c.legacy_sales_person ? `Cũ: ${c.legacy_sales_person}` : 'Chưa giao');

    return `
      ${dayHeader}
      <div class="bg-white rounded-2xl p-4 shadow-sm border border-slate-200 hover:border-blue-400 hover:shadow-md transition flex flex-col justify-between gap-3 relative">
        
        <!-- Card Header: Company & Badges -->
        <div>
          <div class="flex items-start justify-between gap-2">
            <div class="flex-1">
              <div class="flex items-center gap-1.5 flex-wrap">
                ${admin() ? `
                  <input type="checkbox" data-select-card="${escape(c.id)}" ${isChecked ? 'checked' : ''} class="rounded border-slate-300 text-blue-600 focus:ring-0 mr-0.5">
                ` : ''}
                <span class="text-[10px] font-bold px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200">
                  #${escape(c.legacy_id || c.id.slice(0,6))}
                </span>
                ${admin() ? `
                  <select data-assign-single="${escape(c.id)}" class="text-[10px] font-semibold bg-slate-100 hover:bg-white border border-slate-300 rounded-md px-1.5 py-0.5 text-slate-700 focus:outline-none focus:ring-1 focus:ring-blue-500">
                    <option value="">-- Chưa giao --</option>
                    ${state.profiles.filter(p => p.role === 'staff' && p.active).map(s => `
                      <option value="${escape(s.id)}" ${c.assigned_to === s.id ? 'selected' : ''}>${escape(s.full_name || 'Nhân viên')}</option>
                    `).join('')}
                  </select>
                ` : `
                  <span class="text-[10px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-200">
                    <i class="fa-solid fa-user-tag text-[9px] text-slate-400"></i> ${escape(assigneeName)}
                  </span>
                `}
                ${c.origin ? `<span class="text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200">${escape(c.origin)}</span>` : ''}
              </div>
              <h3 class="font-bold text-slate-900 text-sm mt-1.5 leading-snug tracking-tight">
                ${escape(c.customer)}
              </h3>
            </div>
          </div>

          <!-- Contact Person Box (PROMINENT) -->
          <div class="mt-2.5 p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <div class="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center text-xs flex-shrink-0 font-bold shadow-sm">
                <i class="fa-solid fa-user-tie"></i>
              </div>
              <div class="truncate">
                <div class="text-xs font-bold text-slate-900 truncate flex items-center gap-1.5">
                  <span>${escape(c.contact || 'Người liên hệ')}</span>
                  ${c.position ? `<span class="text-[10px] font-semibold text-blue-600 bg-blue-50 px-1.5 py-0.2 rounded border border-blue-200/60">${escape(c.position)}</span>` : ''}
                </div>
                <div class="text-[11px] font-bold text-slate-700 font-mono flex items-center gap-1 mt-0.5">
                  <i class="fa-solid fa-phone text-[9px] text-slate-400"></i>
                  <span>${escape(c.phone || 'Chưa có SĐT')}</span>
                </div>
              </div>
            </div>

            ${c.phone ? `
              <button 
                data-copy-phone="${escape(c.phone)}" 
                title="Sao chép SĐT"
                class="p-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-500 border border-slate-200 text-xs transition"
              >
                <i class="fa-solid fa-copy"></i>
              </button>
            ` : ''}
          </div>

          ${lastCall ? `<div class="mt-2 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold ${day === today ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-blue-50 text-blue-700 border border-blue-100'}"><i class="fa-solid fa-phone text-[10px]"></i> Lần gọi gần nhất: ${escape(formatTime(lastCall))}</div>` : ''}
          <!-- Address & KCN -->
          <div class="mt-2 text-slate-500 text-[11px] flex items-start gap-1.5 leading-relaxed">
            <i class="fa-solid fa-location-dot text-rose-500 mt-0.5 text-[10px] flex-shrink-0"></i>
            <span class="text-slate-600 font-medium">${escape(c.address || c.area || c.province || 'Chưa có địa chỉ')}</span>
          </div>

          ${c.original_note ? `
            <div class="mt-1.5 text-[10.5px] text-slate-500 bg-amber-50/60 border border-amber-200/60 rounded-lg p-2 leading-relaxed">
              <b class="text-amber-800 font-semibold">Ghi chú gốc:</b> ${escape(c.original_note)}
            </div>
          ` : ''}
        </div>

        <!-- Card Bottom: Action Buttons & Status Tracking -->
        <div class="pt-2.5 border-t border-slate-100 space-y-2.5">
          
          <!-- 1-Touch Action Buttons: Dial & Zalo -->
          <div class="grid grid-cols-2 gap-2">
            <button 
              type="button"
              data-quick-call="${escape(c.id)}" 
              data-phone="${escape(cleanPhone)}"
              class="py-2.5 px-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-xs shadow-md shadow-emerald-500/20 flex items-center justify-center gap-2 transition active:scale-[0.98] cursor-pointer"
            >
              <i class="fa-solid fa-phone-volume text-xs animate-pulse"></i>
              <span>Gọi Ngay</span>
            </button>

            <a 
              href="https://zalo.me/${escape(cleanPhone)}" 
              target="_blank"
              rel="noopener noreferrer"
              data-quick-zalo="${escape(c.id)}" 
              class="py-2.5 px-3 rounded-xl bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-500 hover:to-cyan-500 text-white font-bold text-xs shadow-md shadow-blue-500/20 flex items-center justify-center gap-2 transition active:scale-[0.98] cursor-pointer"
            >
              <i class="fa-solid fa-comment-dots text-xs"></i>
              <span>Nhắn Zalo</span>
            </a>
          </div>

          <!-- Status Dropdown Selector -->
          <div>
            <label class="block text-[10.5px] font-bold text-slate-500 mb-1">Trạng thái cuộc gọi:</label>
            <select 
              data-status-select="${escape(c.id)}" 
              class="w-full text-xs font-semibold rounded-xl p-2 border ${statusCfg.color} focus:outline-none focus:ring-2 focus:ring-blue-500 transition"
            >
              ${STATUSES.map(stKey => `
                <option value="${escape(stKey)}" ${c.status === stKey ? 'selected' : ''}>${escape(stKey)}</option>
              `).join('')}
            </select>
          </div>

          <!-- Call Log & Note Textarea -->
          <div>
            <textarea 
              placeholder="Ghi chú kết quả cuộc gọi, lịch hẹn, nhu cầu khách..." 
              data-note-blur="${escape(c.id)}"
              class="w-full text-xs p-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 transition resize-none custom-scrollbar"
              rows="2"
            >${escape(state.noteDrafts.get(c.id)?.value ?? c.call_note ?? '')}</textarea>
            <span data-note-save-status="${escape(c.id)}" class="text-[10px] font-medium text-amber-700 ${noteSaveStatus(c.id) ? '' : 'hidden'}" role="status">${escape(noteSaveStatus(c.id))}</span>
            
            <div class="flex items-center justify-between flex-wrap gap-x-2 gap-y-1 text-[10px] text-slate-400 mt-1">
              <span>${c.updated_at ? `Cập nhật: ${formatTime(c.updated_at)}` : 'Chưa có cập nhật'}</span>
              
              <div class="flex flex-wrap items-center gap-1.5">
                ${state.latestRecordings.has(c.id) ? `
                <button type="button" data-play-latest-audio="${escape(c.id)}" title="Nghe file ghi âm gần nhất" class="text-emerald-700 hover:bg-emerald-100 font-bold flex items-center gap-1 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200 whitespace-nowrap">
                  <i class="fa-solid fa-headphones text-[10px]"></i> Nghe ghi âm
                </button>` : ''}
                <button data-history-customer="${escape(c.id)}" class="text-blue-600 hover:underline font-semibold flex items-center gap-1">
                  <i class="fa-solid fa-clock-rotate-left text-[9px]"></i> Lịch sử
                </button>
                <button data-upload-audio="${escape(c.id)}" class="text-slate-500 hover:text-slate-800 flex items-center gap-1 bg-slate-100 px-2 py-0.5 rounded-md border border-slate-200">
                  <i class="fa-solid fa-microphone text-[9px] text-rose-500"></i>
                  <span>Ghi âm</span>
                </button>
              </div>
            </div>
          </div>

        </div>

      </div>
    `;
  }).join('');
}

// ========================================================
// QUICK AUDIO PLAYER — one persistent player, independent of card re-rendering.
// ========================================================
function indexLatestRecordings(rows) {
  const index = new Map();
  for (const a of rows || []) {
    if (!a?.id || !a.customer_id || !a.attachment_path) continue;
    const previous = index.get(a.customer_id);
    if (!previous || new Date(a.created_at) > new Date(previous.created_at) ||
        (a.created_at === previous.created_at && String(a.id) > String(previous.id))) {
      index.set(a.customer_id, a);
    }
  }
  return index;
}
async function latestRecording(cId) {
  // Re-read through the signed-in user's existing RLS permissions at click time.
  const {data,error} = await client.from('ts_activities')
    .select('id,customer_id,created_at,attachment_path')
    .eq('customer_id',cId).not('attachment_path','is',null)
    .order('created_at',{ascending:false}).order('id',{ascending:false}).limit(1).maybeSingle();
  if (error) throw error;
  return data;
}
function setQuickAudioStatus(message) {
  if ($('#quickAudioStatus')) $('#quickAudioStatus').textContent = message;
}
function closeQuickAudio() {
  state.quickAudioRequest++;
  state.quickAudioCustomerId = null;
  state.quickAudioActivityId = null;
  const audio = $('#audioPlayer');
  if (audio) {
    audio.pause?.();
    audio.removeAttribute?.('src');
    audio.load?.();
    audio.classList.add('hidden');
  }
  $('#quickAudioPanel')?.classList.add('hidden');
  setQuickAudioStatus('');
}
async function refreshLatestRecording(cId) {
  const generation = state.generation;
  try {
    const row = await latestRecording(cId);
    if (generation !== state.generation || !state.profile) return;
    if (row?.attachment_path) state.latestRecordings.set(cId,row);
    else state.latestRecordings.delete(cId);
    renderContactCards();
  } catch { /* The next periodic refresh will retry. */ }
}
async function playLatestRecording(cId) {
  const customer = state.customers.find(c => c.id === cId);
  if (!state.profile || !customer) return;
  if (state.recordingStarting || state.recordingSaving || state.callLaunching ||
      state.micTesting || state.activeRecorder?.state === 'recording') {
    toast('Hãy lưu hoặc hủy ghi âm trước khi nghe lại.', 'info');
    return;
  }
  closeQuickAudio();
  const request = state.quickAudioRequest;
  const generation = state.generation;
  const current = () => request === state.quickAudioRequest && generation === state.generation && !!state.profile;
  state.quickAudioCustomerId = cId;
  $('#quickAudioPanel')?.classList.remove('hidden');
  if ($('#quickAudioCustomer')) $('#quickAudioCustomer').textContent = customer.contact
    ? customer.contact + ' · ' + (customer.customer || '') : (customer.customer || 'Khách hàng');
  setQuickAudioStatus('Đang tải ghi âm gần nhất…');
  try {
    const act = await latestRecording(cId);
    if (!current()) return;
    if (!act?.attachment_path) {
      state.latestRecordings.delete(cId);
      renderContactCards();
      setQuickAudioStatus('Khách hàng chưa có file ghi âm.');
      return;
    }
    state.latestRecordings.set(cId,act);
    state.quickAudioActivityId = act.id;
    const {data,error} = await client.storage.from('telesales-audio').createSignedUrl(act.attachment_path,3600);
    if (!current()) return;
    if (error || !data?.signedUrl) throw error || new Error('Không tạo được đường dẫn nghe ghi âm.');
    const audio = $('#audioPlayer');
    if (!audio) return;
    const date = formatTime(act.created_at);
    setQuickAudioStatus('Ghi âm gần nhất · ' + date);
    audio.src = data.signedUrl;
    audio.classList.remove('hidden');
    try {
      await audio.play();
    } catch {
      // Mobile browsers may require a second tap on the native Play control.
      if (current()) setQuickAudioStatus('Ghi âm gần nhất · ' + date + ' · Bấm nút Play để nghe.');
    }
  } catch (err) {
    if (current()) setQuickAudioStatus('Không mở được file ghi âm: ' + errorText(err));
  }
}

// ========================================================
// CARD NOTES — protect editing, retain drafts until the write succeeds.
// ========================================================
function focusedContactNote() {
  const element = document.activeElement;
  return element?.matches?.('textarea[data-note-blur]') ? element : null;
}

function noteSaveStatus(cId) {
  if (state.noteSaves.has(cId)) return 'Đang lưu ghi chú…';
  const draft = state.noteDrafts.get(cId);
  return draft?.failed ? 'Chưa lưu được. Bấm vào ghi chú rồi rời ô để thử lại.' :
    draft ? 'Chưa lưu ghi chú' : '';
}

function updateNoteSaveStatus(cId) {
  const label = $$('[data-note-save-status]').find(el => el.dataset.noteSaveStatus === cId);
  if (!label) return;
  const message = noteSaveStatus(cId);
  label.textContent = message;
  label.classList.toggle('hidden', !message);
}

function rememberNoteDraft(txt) {
  const cId = txt.dataset.noteBlur;
  if (!state.profile || !cId || !state.customers.some(c => c.id === cId)) return;
  state.noteDrafts.set(cId, {value: txt.value, failed: false});
  updateNoteSaveStatus(cId);
}

async function saveContactNoteDraft(cId) {
  const existing = state.noteSaves.get(cId);
  if (existing) {
    // A second blur while saving queues the latest text, never a concurrent write.
    existing.resave = true;
    return;
  }
  const draft = state.noteDrafts.get(cId);
  if (!draft || !state.profile || !state.customers.some(c => c.id === cId)) return;
  const job = {resave: false};
  const generation = state.generation;
  state.noteSaves.set(cId, job);
  state.noteMutationVersion++;
  updateNoteSaveStatus(cId);
  try {
    await persistContactUpdate(cId, undefined, draft.value.trim(), false, true);
    if (generation === state.generation && state.noteDrafts.get(cId) === draft) {
      draft.failed = false;
      state.noteDrafts.delete(cId);
    }
  } catch {
    // Keep the exact draft, including later edits, so a failed request never
    // overwrites the textarea with the previous server value.
    if (generation === state.generation && state.noteDrafts.get(cId) === draft) draft.failed = true;
  } finally {
    if (generation === state.generation && state.noteSaves.get(cId) === job) {
      state.noteSaves.delete(cId);
      state.noteMutationVersion++;
      updateNoteSaveStatus(cId);
      if (job.resave && state.noteDrafts.has(cId) && focusedContactNote()?.dataset.noteBlur !== cId) {
        // Only an actual further blur requests another attempt.
        void saveContactNoteDraft(cId);
      }
    }
  }
}

// ========================================================
// PERSIST UPDATE TO SUPABASE
// ========================================================
async function persistContactUpdate(cId, status, callNote, forceCall = false, quietNote = false) {
  const c = state.customers.find(item => item.id === cId);
  if (!c) return;

  const noteChanged = (callNote !== undefined && callNote !== c.call_note);
  const statusChanged = (status !== undefined && status !== c.status);
  if (!noteChanged && !statusChanged && !forceCall) return;

  const oldStatus = c.status;
  const oldNote = c.call_note;
  const oldUpdatedAt = c.updated_at;
  const oldAssignedTo = c.assigned_to;

  const newStatus = status !== undefined ? status : c.status;
  const newNote = callNote !== undefined ? callNote : (c.call_note || '');

  // Optimistic update in memory
  c.status = newStatus;
  c.call_note = newNote;
  c.updated_at = new Date().toISOString();
  const optimisticUpdatedAt = c.updated_at;
  if (!c.assigned_to && state.profile?.id) {
    c.assigned_to = state.profile.id;
  }

  updateStatusCounts();
  // A focusout handler must not remove the button the user is about to click.
  if (!quietNote) renderContactCards();

  try {
    // 1. Log activity in ts_activities
    const eventType = (forceCall || statusChanged) ? 'call' : 'note';
    const noteText = quietNote ? newNote : (newNote || (statusChanged ? `Chuyển trạng thái sang: ${newStatus}` : (forceCall ? 'Thực hiện cuộc gọi' : '(Không có ghi chú)')));
    const activityId = crypto.randomUUID();
    const activityGeneration = state.generation;
    const { error } = await client.rpc('ts_log_activity', {
      p_id: activityId,
      p_customer_id: cId,
      p_event_type: eventType,
      p_result: quietNote ? null : newStatus,
      p_note: noteText
    });
    if (error) throw error;

    if (eventType === 'call') {
      try {
        // Use the timestamp generated by Supabase, never the note update time.
        const {data: savedCall, error: readError} = await client.from('ts_activities')
          .select('customer_id,created_at,event_type').eq('id', activityId).single();
        if (activityGeneration === state.generation && !readError && savedCall) {
          rememberCall(state.lastCalls, savedCall);
          updateStatusCounts();
          renderContactCards();
        }
      } catch (historyError) {
        console.warn('Lịch sử cuộc gọi sẽ được đồng bộ trong lần làm mới kế tiếp.', historyError);
      }
    }
    toast('Đã lưu kết quả lên hệ thống', 'success');
  } catch (err) {
    // Revert optimistic update
    if (quietNote) {
      if (c.call_note === newNote) c.call_note = oldNote;
      // The draft stays in the textarea; don't undo a concurrent status change.
      if (c.status === newStatus && c.updated_at === optimisticUpdatedAt) {
        c.updated_at = oldUpdatedAt;
        c.assigned_to = oldAssignedTo;
      }
    } else {
      c.status = oldStatus;
      c.call_note = oldNote;
      c.updated_at = oldUpdatedAt;
      c.assigned_to = oldAssignedTo;
    }
    updateStatusCounts();
    if (!quietNote) renderContactCards();

    toast((quietNote ? 'Lỗi lưu ghi chú: ' : 'Lỗi lưu cuộc gọi: ') + errorText(err), 'error');
    console.error('Lỗi persistContactUpdate:', err);
    if (!quietNote) await refresh();
    throw err;
  }
}

// ========================================================
// ACTIONS: CALL, ZALO, EXCEL, AUDIO
// ========================================================
// Microphone status is independent of short-lived notifications.
function showMicrophoneStatus(message, ok = false) {
  const status = $('#microphoneStatus');
  if (!status) return;
  status.textContent = message;
  status.className = 'rounded-lg px-3 py-2 text-xs font-medium ' +
    (ok ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900');
}
function microphoneError(err) {
  switch (err?.name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'Microphone chưa được cho phép. Bấm biểu tượng cài đặt trang bên trái địa chỉ website, chọn Microphone → Cho phép, rồi thử lại.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'Không tìm thấy microphone. Hãy kiểm tra thiết bị đầu vào âm thanh.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'Không mở được microphone. Kiểm tra quyền Microphone của Windows và ứng dụng khác đang sử dụng mic.';
    default:
      return 'Không thể khởi động microphone (' + (err?.name || 'lỗi không xác định') + '). Hãy thử Kiểm tra mic.';
  }
}
function requestMicrophone() {
  if (!navigator.mediaDevices?.getUserMedia) {
    const error = new Error('Microphone không được hỗ trợ');
    error.name = 'NotSupportedError';
    return Promise.reject(error);
  }
  return navigator.mediaDevices.getUserMedia({
    audio: {echoCancellation: true, noiseSuppression: true, autoGainControl: true}
  });
}
async function testMicrophone() {
  if (!state.profile || state.micTesting || state.callLaunching || state.recordingStarting || state.recordingSaving || state.activeRecorder?.state === 'recording') {
    toast('Hãy hoàn tất ghi âm hiện tại trước khi kiểm tra mic.', 'info');
    return;
  }
  state.micTesting = true;
  const generation = state.generation;
  if ($('#testMicBtn')) $('#testMicBtn').disabled = true;
  let stream;
  try {
    stream = await requestMicrophone();
    if (generation !== state.generation) return;
    if (!stream.getAudioTracks().some(track => track.readyState === 'live')) {
      const error = new Error('Không có luồng âm thanh hoạt động');
      error.name = 'NotReadableError';
      throw error;
    }
    showMicrophoneStatus('Microphone đã sẵn sàng. Bây giờ có thể bấm Gọi ngay.', true);
    toast('Microphone hoạt động.', 'success');
  } catch (err) {
    if (generation === state.generation) {
      console.warn('Microphone test:', err);
      showMicrophoneStatus(microphoneError(err));
      toast('Không mở được microphone. Xem hướng dẫn bên trên.', 'error');
    }
  } finally {
    // Test opens the microphone only briefly; never records or uploads.
    stream?.getTracks().forEach(track => track.stop());
    if (generation === state.generation) {
      state.micTesting = false;
      if ($('#testMicBtn')) $('#testMicBtn').disabled = false;
    }
  }
}
async function handleQuickCallClick(cId, phone) {
  const c = state.customers.find(item => item.id === cId);
  if (!c || !state.profile) return;
  if (!phone) { toast('Khách hàng chưa có số điện thoại.', 'info'); return; }
  if (state.callLaunching || state.micTesting || state.recordingStarting || state.recordingSaving ||
      (state.activeRecorder?.state === 'recording' && state.currentRecordingContactId !== cId)) {
    toast('Vui lòng hoàn tất ghi âm hoặc thao tác hiện tại trước khi gọi khách khác.', 'info');
    return;
  }
  const generation = state.generation;
  state.callLaunching = true;
  let recording;
  try {
    // Begin the permission request inside the user's click, before any network
    // requests or tel: navigation can dismiss the browser's permission prompt.
    recording = await startVoiceRecording(cId);
    if (generation !== state.generation || recording?.cancelled) return;
    if (!recording?.ok && !window.confirm('Microphone chưa sẵn sàng. Tiếp tục gọi điện mà không ghi âm?')) return;
    const nextStatus = (c.status === 'Chưa gọi') ? '3. Hẹn gọi lại' : c.status;
    await persistContactUpdate(cId, nextStatus, c.call_note, true);
    if (generation !== state.generation || !state.profile) return;
    window.location.href = 'tel:' + phone;
  } catch (err) {
    // If logging fails, do not keep an accidental newly started recording.
    if (generation === state.generation && recording?.started && state.currentRecordingContactId === cId) {
      cleanupRecordingUI();
    }
  } finally {
    if (generation === state.generation) state.callLaunching = false;
  }
}

// ========================================================
// IN-BROWSER AUDIO RECORDING ENGINE (Web MediaRecorder API)
// ========================================================
async function startVoiceRecording(customerId) {
  const c = state.customers.find(item => item.id === customerId);
  if (!c || !state.profile) return {ok:false,cancelled:true};

  if (state.micTesting || state.recordingStarting || state.recordingSaving) {
    toast('Đang xử lý ghi âm. Vui lòng chờ.', 'info');
    return {ok:false,cancelled:true};
  }
  // If already recording for this customer, do nothing
  if (state.activeRecorder && state.activeRecorder.state === 'recording') {
    if (state.currentRecordingContactId === customerId) {
      toast('Đang ghi âm cho cuộc gọi này!', 'info');
      return {ok:true,started:false};
    }
    toast('Đang có một cuộc gọi khác đang ghi âm. Vui lòng bấm "Lưu ghi âm" trước.', 'info');
    return {ok:false,cancelled:true};
  }

  // Check browser support
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
    showMicrophoneStatus('Trình duyệt không hỗ trợ ghi âm trực tiếp. Hãy sử dụng Chrome hoặc Edge có microphone.');
    return {ok:false};
  }

  closeQuickAudio();
  const recordingVersion = ++state.recordingVersion;
  state.recordingStarting = true;
  try {
    const stream = await requestMicrophone();

    if (recordingVersion !== state.recordingVersion || !state.profile) {
      stream.getTracks().forEach(t => t.stop());
      return {ok:false,cancelled:true};
    }
    state.activeRecordingStream = stream;
    state.recordedChunks = [];
    state.currentRecordingContactId = customerId;

    // Pick best supported MIME type
    const mimeTypes = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/ogg;codecs=opus',
      'audio/wav'
    ];
    const selectedMime = mimeTypes.find(m => window.MediaRecorder.isTypeSupported(m)) || '';

    const recorder = selectedMime ?
      new MediaRecorder(stream, { mimeType: selectedMime }) :
      new MediaRecorder(stream);

    recorder.ondataavailable = e => {
      if (recordingVersion === state.recordingVersion && e.data && e.data.size > 0) {
        state.recordedChunks.push(e.data);
      }
    };

    recorder.start(1000); // 1-second timeslices
    state.activeRecorder = recorder;
    state.recordingStartTime = Date.now();

    // Show floating recording bar
    const bar = $('#callRecordingBar');
    if (bar) {
      if ($('#recordingCustomerName')) $('#recordingCustomerName').textContent = c.customer || c.phone;
      if ($('#recordingTimer')) $('#recordingTimer').textContent = '00:00';
      bar.classList.remove('hidden');
    }

    if (state.recordingTimerInterval) clearInterval(state.recordingTimerInterval);
    state.recordingTimerInterval = setInterval(() => {
      const elapsedSec = Math.floor((Date.now() - state.recordingStartTime) / 1000);
      const m = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
      const s = String(elapsedSec % 60).padStart(2, '0');
      if ($('#recordingTimer')) $('#recordingTimer').textContent = `${m}:${s}`;
    }, 1000);

    $('#microphoneStatus')?.classList.add('hidden');
    toast(`Đang ghi âm cuộc gọi: ${c.customer}`, 'info');
    return {ok:true,started:true};
  } catch (err) {
    if (recordingVersion === state.recordingVersion) {
      cleanupRecordingUI();
      console.warn('Microphone permission or error:', err);
      showMicrophoneStatus(microphoneError(err));
      toast('Không mở được microphone. Xem hướng dẫn bên trên.', 'error');
      return {ok:false};
    }
    return {ok:false,cancelled:true};
  } finally {
    if (recordingVersion === state.recordingVersion) state.recordingStarting = false;
  }
}

async function stopAndSaveVoiceRecording() {
  if (state.recordingSaving || state.recordingStarting) return;
  if (!state.activeRecorder || state.activeRecorder.state === 'inactive') {
    cleanupRecordingUI();
    return;
  }

  const customerId = state.currentRecordingContactId;
  const recordingVersion = state.recordingVersion;
  const actorId = state.profile?.id;
  if (!customerId || !actorId) { cleanupRecordingUI(); return; }
  state.recordingSaving = true;
  if ($('#btnStopAndSaveRecord')) $('#btnStopAndSaveRecord').disabled = true;
  if ($('#btnCancelRecord')) $('#btnCancelRecord').disabled = true;
  const elapsedSec = Math.floor((Date.now() - state.recordingStartTime) / 1000);
  const m = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const s = String(elapsedSec % 60).padStart(2, '0');
  const durationText = `${m}:${s}`;

  toast('Đang nén và lưu file ghi âm lên Supabase...', 'info');

  return new Promise((resolve) => {
    state.activeRecorder.onstop = async () => {
      try {
        if (recordingVersion !== state.recordingVersion || state.profile?.id !== actorId) return;
        const mime = state.activeRecorder?.mimeType || 'audio/webm';
        const ext = mime.includes('mp4') ? 'mp4' : mime.includes('ogg') ? 'ogg' : mime.includes('wav') ? 'wav' : 'webm';
        const blob = new Blob(state.recordedChunks, { type: mime });

        // Stop all audio tracks
        if (state.activeRecordingStream) {
          state.activeRecordingStream.getTracks().forEach(t => t.stop());
          state.activeRecordingStream = null;
        }

        if (!blob.size) throw new Error('Bản ghi âm trống. Không có file để lưu.');
        const fileName = `call_${crypto.randomUUID()}.${ext}`;
        const storagePath = `${customerId}/${actorId}/${fileName}`;

        // 1. Upload to Supabase Storage
        const { error: upErr } = await client.storage.from('telesales-audio').upload(storagePath, blob, {
          contentType: mime,
          upsert: false
        });
        if (upErr) throw upErr;

        // 2. Log activity
        if (recordingVersion !== state.recordingVersion || state.profile?.id !== actorId) return;
        const c = state.customers.find(item => item.id === customerId);
        const currentStatus = c ? c.status : '3. Hẹn gọi lại';
        const { error: rpcErr } = await client.rpc('ts_log_activity', {
          p_id: crypto.randomUUID(),
          p_customer_id: customerId,
          p_event_type: 'call',
          p_result: currentStatus,
          p_note: `Ghi âm cuộc gọi (${durationText})`,
          p_attachment_path: storagePath
        });
        if (rpcErr) throw rpcErr;

        toast(`Đã lưu bản ghi âm cuộc gọi (${durationText}) thành công!`, 'success');
        await refreshLatestRecording(customerId);
        await refresh();
      } catch (err) {
        toast('Lỗi lưu file ghi âm: ' + errorText(err), 'error');
        console.error('Lỗi upload ghi âm:', err);
      } finally {
        if (recordingVersion === state.recordingVersion) cleanupRecordingUI();
        resolve();
      }
    };

    state.activeRecorder.stop();
  });
}

function cancelVoiceRecording() {
  if (state.recordingSaving) return;
  if (state.activeRecorder && state.activeRecorder.state !== 'inactive') {
    state.activeRecorder.onstop = null;
    state.activeRecorder.stop();
  }
  if (state.activeRecordingStream) {
    state.activeRecordingStream.getTracks().forEach(t => t.stop());
    state.activeRecordingStream = null;
  }
  cleanupRecordingUI();
  toast('Đã hủy ghi âm cuộc gọi.', 'info');
}

function cleanupRecordingUI() {
  state.recordingVersion++;
  state.recordingStarting = false;
  state.recordingSaving = false;
  const recorder = state.activeRecorder;
  if (recorder && recorder.state !== 'inactive') {
    recorder.onstop = null;
    recorder.ondataavailable = null;
    recorder.stop();
  }
  if (state.activeRecordingStream) {
    state.activeRecordingStream.getTracks().forEach(t => t.stop());
    state.activeRecordingStream = null;
  }
  if ($('#btnStopAndSaveRecord')) $('#btnStopAndSaveRecord').disabled = false;
  if ($('#btnCancelRecord')) $('#btnCancelRecord').disabled = false;
  state.activeRecorder = null;
  state.recordedChunks = [];
  state.currentRecordingContactId = null;
  if (state.recordingTimerInterval) {
    clearInterval(state.recordingTimerInterval);
    state.recordingTimerInterval = null;
  }
  $('#callRecordingBar')?.classList.add('hidden');
}

async function handleZaloClick(cId) {
  const c = state.customers.find(item => item.id === cId);
  if (c && c.status === "Chưa gọi") {
    try {
      await persistContactUpdate(cId, "5. Đã kết nối Zalo / Gửi tài liệu", c.call_note);
    } catch {}
  }
}

function exportToExcel() {
  const headers = ["ID", "Tên Công Ty", "Người Liên Hệ", "Chức Vụ", "SĐT", "Email", "Địa Chỉ", "Khu Vực / KCN", "Tỉnh / Thành", "Origin", "Sales Phụ Trách", "Trạng Thái Cuộc Gọi", "Ghi Chú Cuộc Gọi", "Thời Gian Cập Nhật", "Ghi Chú Gốc"];
  
  const profileMap = new Map(state.profiles.map(p => [p.id, p.full_name]));

  const rows = state.customers.map(c => [
    csvCell(c.legacy_id || c.id),
    csvCell(c.customer),
    csvCell(c.contact),
    csvCell(c.position),
    csvCell(c.phone),
    csvCell(c.email),
    csvCell(c.address),
    csvCell(c.area),
    csvCell(c.province),
    csvCell(c.origin),
    csvCell(c.assigned_to ? (profileMap.get(c.assigned_to) || '') : c.legacy_sales_person),
    csvCell(c.status),
    csvCell(c.call_note),
    csvCell(formatTime(c.updated_at)),
    csvCell(c.original_note)
  ]);

  const csvContent = "\uFEFF" + [headers.join(","), ...rows.map(r => r.join(","))].join("\r\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `TELESALES_KCN_BAO_CAO_${new Date().toISOString().slice(0,10)}.csv`;
  link.click();
  toast("Đã xuất báo cáo CSV/Excel thành công!", "success");
}

// ========================================================
// STATS MODAL
// ========================================================
function openStatsModal() {
  const container = $('#statsContent');
  if (!container) return;

  const statusCounts = {};
  let calledTotal = 0;

  state.customers.forEach(c => {
    const st = c.status || 'Chưa gọi';
    statusCounts[st] = (statusCounts[st] || 0) + 1;
    if (st !== 'Chưa gọi') calledTotal++;
  });

  const total = state.customers.length;
  const pct = total ? Math.round((calledTotal / total) * 100) : 0;

  container.innerHTML = `
    <!-- Overall Progress -->
    <div class="p-4 rounded-2xl bg-blue-50/80 border border-blue-200">
      <div class="flex items-center justify-between mb-2">
        <span class="font-bold text-slate-700">Tiến độ cuộc gọi toàn bộ:</span>
        <span class="font-bold text-blue-700">${calledTotal} / ${total} (${pct}%)</span>
      </div>
      <div class="w-full bg-blue-200/60 rounded-full h-3 overflow-hidden">
        <div class="bg-blue-600 h-3 rounded-full transition-all" style="width: ${pct}%"></div>
      </div>
    </div>

    <!-- Status Breakdown -->
    <div class="space-y-2">
      <h4 class="font-bold text-slate-700 text-xs uppercase tracking-wider">Chi tiết theo trạng thái</h4>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
        ${STATUSES.map(st => {
          const cfg = STATUS_CONFIG[st] || STATUS_CONFIG["Chưa gọi"];
          const count = statusCounts[st] || 0;
          const p = total ? Math.round((count / total) * 100) : 0;
          return `
            <div class="p-2.5 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between">
              <span class="font-semibold text-slate-700 truncate pr-1">${escape(st)}</span>
              <span class="font-bold px-2 py-0.5 rounded-md text-[11px] ${cfg.color}">
                ${count} (${p}%)
              </span>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;

  $('#statsModal').showModal();
}

// ========================================================
// HISTORY TIMELINE MODAL
// ========================================================
async function openHistoryModal(cId) {
  const c = state.customers.find(item => item.id === cId);
  if (!c) return;

  closeQuickAudio();
  state.historyCustomerId = cId;
  const request = ++state.historyRequest;
  state.historyActivities.clear();
  if ($('#historyActionStatus')) $('#historyActionStatus').textContent = '';
  if ($('#historyCustomerName')) $('#historyCustomerName').textContent = c.customer;
  const container = $('#historyTimeline');
  container.innerHTML = '<p class="text-slate-400 py-4 text-center">Đang tải lịch sử chăm sóc...</p>';
  if (!$('#historyModal').open) $('#historyModal').showModal();

  try {
    const {data, error} = await client.from('ts_activities').select('*').eq('customer_id', cId).order('created_at', {ascending: false});
    if (error) throw error;

    if (request !== state.historyRequest || state.historyCustomerId !== cId) return;
    if (!data || data.length === 0) {
      container.innerHTML = '<p class="text-slate-400 py-4 text-center">Chưa có lịch sử chăm sóc nào cho khách hàng này.</p>';
      return;
    }

    // Generate signed URLs for activities with audio recordings
    const audioUrlMap = new Map();
    await Promise.all(data.map(async act => {
      if (act.attachment_path) {
        try {
          const { data: signData, error: signErr } = await client.storage.from('telesales-audio').createSignedUrl(act.attachment_path, 3600);
          if (!signErr && signData?.signedUrl) {
            audioUrlMap.set(act.id, signData.signedUrl);
          }
        } catch (e) {
          console.warn('Error signing audio URL:', e);
        }
      }
    }));

    if (request !== state.historyRequest || state.historyCustomerId !== cId) return;
    state.historyActivities = new Map(data.map(act => [String(act.id), act]));
    container.innerHTML = data.map(act => {
      const typeLabel = act.event_type === 'call' ? 'Cuộc gọi' :
        act.event_type === 'note' ? 'Ghi chú' :
        act.event_type === 'assignment' ? 'Phân công' : 'Dữ liệu cũ';
      const audioUrl = audioUrlMap.get(act.id);
      const canDelete = !!act.attachment_path && state.profile?.active !== false && (admin() || (state.profile?.role === 'staff' && act.actor_id === state.profile?.id));

      return `
        <div class="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-1.5">
          <div class="flex items-center justify-between text-[11px]">
            <span class="font-bold text-blue-700 flex items-center gap-1.5">
              <i class="fa-solid ${act.event_type === 'call' ? 'fa-phone' : 'fa-comment'} text-[10px]"></i>
              ${escape(typeLabel)} • ${escape(act.actor_name || 'Nhân viên')}
            </span>
            <span class="text-slate-400">${formatTime(act.created_at)}</span>
          </div>
          ${act.result ? `<div class="font-semibold text-slate-800 text-[11.5px]">Kết quả: <span class="text-blue-600">${escape(act.result)}</span></div>` : ''}
          <p class="text-slate-600 text-xs whitespace-pre-wrap">${escape(act.note || '')}</p>
          ${act.attachment_path ? `
            <div class="mt-2 p-2 bg-white rounded-xl border border-rose-200/80 shadow-xs flex flex-col gap-2">
              <div class="flex items-center justify-between flex-wrap gap-2 text-[11px] font-semibold text-rose-600">
                <span class="flex items-center gap-1.5">
                  <i class="fa-solid fa-microphone-lines text-xs"></i> File ghi âm cuộc gọi
                </span>
                <div class="flex items-center gap-2">
                  ${audioUrl ? `<a href="${escape(audioUrl)}" target="_blank" rel="noopener noreferrer" download="ghi_am_${escape(act.id.slice(0,8))}" class="text-blue-600 hover:text-blue-800 flex items-center gap-1 text-[10.5px]">
                    <i class="fa-solid fa-download"></i> Tải về
                  </a>` : ''}
                  ${canDelete ? `<button type="button" data-delete-audio="${escape(act.id)}" ${state.deletingAttachments.has(String(act.id)) ? 'disabled' : ''} class="px-2 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 font-bold disabled:opacity-50" title="Xóa file ghi âm, giữ nguyên lịch sử cuộc gọi"><i class="fa-solid fa-trash"></i> Xóa ghi âm</button>` : ''}
                </div>
              </div>
              ${audioUrl ? `<audio controls preload="metadata" class="w-full h-8" src="${escape(audioUrl)}"></audio>` : '<p class="text-slate-500">Không mở được file ghi âm.</p>'}
            </div>
          ` : act.attachment_deleted_at ? `<p class="text-slate-500 text-[11px]"><i class="fa-solid fa-trash"></i> Đã xóa ghi âm · ${escape(formatTime(act.attachment_deleted_at))}</p>` : ''}
        </div>
      `;
    }).join('');
  } catch (err) {
    if (request === state.historyRequest && state.historyCustomerId === cId) {
      container.innerHTML = `<p class="text-rose-500 py-4 text-center">${escape(errorText(err))}</p>`;
    }
  }
}

function historyStatus(message, ok = false) {
  const el = $('#historyActionStatus');
  if (!el) return;
  el.textContent = message;
  el.className = ok ? 'text-emerald-700 text-xs my-2' : 'text-rose-700 text-xs my-2';
}

async function deleteAudioAttachment(activityId, button) {
  const id = String(activityId);
  const act = state.historyActivities.get(id);
  if (!act?.attachment_path || state.deletingAttachments.has(id)) return;
  if (!state.profile || state.profile.active === false || (!admin() && (state.profile.role !== 'staff' || act.actor_id !== state.profile.id))) return;
  if (!window.confirm('Xóa vĩnh viễn file ghi âm này? Lịch sử cuộc gọi và ghi chú vẫn được giữ nguyên.')) return;
  const path = act.attachment_path;
  const customerId = act.customer_id;
  const generation = state.generation;
  state.deletingAttachments.add(id);
  if (button) button.disabled = true;
  historyStatus('Đang xóa file ghi âm...');
  try {
    // Delete actual bytes through Storage API, never by deleting storage.objects in SQL.
    const {error: storageError} = await client.storage.from('telesales-audio').remove([path]);
    if (generation !== state.generation) return;
    // Finalization verifies authorization, exact path and the file no longer exists.
    // It is safe to retry when file removal succeeded but the first metadata update failed.
    const {data, error} = await client.rpc('ts_finalize_audio_delete', {
      p_activity_id: act.id, p_attachment_path: path
    });
    if (error) throw storageError || error;
    if (data !== true) throw new Error('Chưa xác nhận được xóa ghi âm.');
    if (generation !== state.generation) return;
    if (state.quickAudioActivityId === id) closeQuickAudio();
    if (state.latestRecordings.get(customerId)?.id === id) state.latestRecordings.delete(customerId);
    await refreshLatestRecording(customerId);
    if (generation !== state.generation) return;
    if (state.historyCustomerId === customerId && $('#historyModal')?.open) {
      await openHistoryModal(customerId);
      if (state.historyCustomerId === customerId && $('#historyModal')?.open) {
        historyStatus('Đã xóa ghi âm. Lịch sử cuộc gọi và ghi chú vẫn được giữ nguyên.', true);
      }
    }
    toast('Đã xóa file ghi âm.', 'success');
  } catch (err) {
    if (generation === state.generation) {
      const message = 'Chưa hoàn tất xóa ghi âm: ' + errorText(err) + '. Có thể thử lại.';
      if (state.historyCustomerId === customerId) historyStatus(message);
      toast(message, 'error');
    }
  } finally {
    state.deletingAttachments.delete(id);
    if (button) button.disabled = false;
  }
}

// ========================================================
// STAFF MANAGEMENT MODAL (ADMIN)
// ========================================================
function renderStaffList() {
  const container = $('#staffListContainer');
  if (!container) return;

  const staff = state.profiles.filter(p => p.role === 'staff');
  if (staff.length === 0) {
    container.innerHTML = '<p class="text-slate-400 text-xs py-2">Chưa có nhân viên nào.</p>';
    return;
  }

  container.innerHTML = staff.map(s => `
    <div class="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between">
      <div>
        <div class="font-bold text-slate-800">${escape(s.full_name || 'Nhân viên')}</div>
        <div class="text-[11px] text-slate-500">${s.active ? '<span class="text-emerald-600 font-semibold">Đang hoạt động</span>' : '<span class="text-rose-500 font-semibold">Tạm khóa</span>'}</div>
      </div>
      <button 
        data-toggle-staff="${escape(s.id)}" 
        class="px-3 py-1 rounded-lg text-xs font-semibold border ${s.active ? 'bg-rose-50 text-rose-600 border-rose-200 hover:bg-rose-100' : 'bg-emerald-50 text-emerald-600 border-emerald-200 hover:bg-emerald-100'} transition"
      >
        ${s.active ? 'Tạm khóa' : 'Kích hoạt'}
      </button>
    </div>
  `).join('');
}

// ========================================================
// ATTACH EVENT LISTENERS
// ========================================================
function setupListeners() {
  // Password toggle
  $('#togglePasswordBtn')?.addEventListener('click', () => {
    const input = $('#loginPassword');
    const icon = $('#eyeIcon');
    if (input.type === 'password') {
      input.type = 'text';
      icon.className = 'fa-solid fa-eye text-xs';
    } else {
      input.type = 'password';
      icon.className = 'fa-solid fa-eye-slash text-xs';
    }
  });

  // Login Form
  $('#loginForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    $('#loginError').classList.add('hidden');
    const submitBtn = $('#loginSubmitBtn');
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin text-xs"></i> <span>Đang đăng nhập...</span>';

    try {
      const email = $('#loginEmail').value.trim();
      const password = $('#loginPassword').value;
      const {error} = await client.auth.signInWithPassword({email, password});
      if (error) throw error;
    } catch (err) {
      $('#loginErrorText').textContent = errorText(err);
      $('#loginError').classList.remove('hidden');
    } finally {
      submitBtn.disabled = false;
      submitBtn.innerHTML = '<i class="fa-solid fa-right-to-bracket text-xs"></i> <span>Đăng Nhập Vào Hệ Thống</span>';
    }
  });

  // Logout
  $('#logoutBtn')?.addEventListener('click', () => logout());

  // Refresh
  $('#refreshBtn')?.addEventListener('click', () => refresh());
  $('#testMicBtn')?.addEventListener('click', testMicrophone);
  $('#closeQuickAudioBtn')?.addEventListener('click', closeQuickAudio);
  $('#audioPlayer')?.addEventListener('error', () => {
    if (state.quickAudioActivityId) setQuickAudioStatus('Không phát được ghi âm. Bấm Nghe ghi âm để thử lại.');
  });

  // Search input
  $('#searchInput')?.addEventListener('input', e => {
    state.activeSearchQuery = e.target.value;
    $('#clearSearchBtn').classList.toggle('hidden', !state.activeSearchQuery);
    state.page = 0;
    renderContactCards();
  });

  $('#clearSearchBtn')?.addEventListener('click', () => {
    $('#searchInput').value = '';
    state.activeSearchQuery = '';
    $('#clearSearchBtn').classList.add('hidden');
    state.page = 0;
    renderContactCards();
  });

  // Sort change
  $('#sortBySelect')?.addEventListener('change', e => {
    state.activeSort = e.target.value;
    state.page = 0;
    renderContactCards();
  });

  // Staff filter (Admin)
  $('#filterAssignee')?.addEventListener('change', e => {
    state.activeAssigneeFilter = e.target.value;
    state.page = 0;
    renderContactCards();
  });

  // Status Filter Pills
  $$('[data-status-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.activeFilter = btn.dataset.statusFilter;
      if (['CALLED','TODAY'].includes(state.activeFilter)) {
        state.activeSort = 'call_desc';
        if ($('#sortBySelect')) $('#sortBySelect').value = state.activeSort;
      }
      syncFilterPills();
      state.page = 0;
      renderContactCards();
    });
  });

  // Area tree click delegation
  $('#areaTreeContainer')?.addEventListener('click', e => {
    const provBtn = e.target.closest('[data-prov]');
    if (!provBtn) return;
    const prov = provBtn.dataset.prov;
    const area = provBtn.dataset.area || 'ALL';

    state.activeProvince = prov;
    state.activeArea = area;
    state.page = 0;

    if ($('#activeAreaLabel')) $('#activeAreaLabel').textContent = area === 'ALL' ? prov : `${prov} > ${area}`;
    buildAreaTree();
    renderContactCards();
  });

  $('#resetAreaFilterBtn')?.addEventListener('click', resetAreaFilter);
  $('#resetFiltersBtn')?.addEventListener('click', () => {
    resetAreaFilter();
    $('#searchInput').value = '';
    state.activeSearchQuery = '';
    $('#clearSearchBtn').classList.add('hidden');
    state.activeFilter = 'ALL';
    state.activeAssigneeFilter = '';
    if ($('#filterAssignee')) $('#filterAssignee').value = '';
    syncFilterPills();
    renderContactCards();
  });

  // Card Grid Delegations
  $('#contactsContainer')?.addEventListener('click', async e => {
    // Copy phone
    const copyBtn = e.target.closest('[data-copy-phone]');
    if (copyBtn) {
      copyToClipboard(copyBtn.dataset.copyPhone);
      return;
    }

    // Quick call
    const callBtn = e.target.closest('[data-quick-call]');
    if (callBtn) {
      e.preventDefault();
      await handleQuickCallClick(callBtn.dataset.quickCall, callBtn.dataset.phone);
      return;
    }

    // Quick Zalo
    const zaloBtn = e.target.closest('[data-quick-zalo]');
    if (zaloBtn) {
      handleZaloClick(zaloBtn.dataset.quickZalo);
      return;
    }

    // Play the newest recording directly from the card.
    const playBtn = e.target.closest('[data-play-latest-audio]');
    if (playBtn) {
      await playLatestRecording(playBtn.dataset.playLatestAudio);
      return;
    }

    // History modal
    const histBtn = e.target.closest('[data-history-customer]');
    if (histBtn) {
      openHistoryModal(histBtn.dataset.historyCustomer);
      return;
    }

    // In-browser Audio recording button on card
    const audioBtn = e.target.closest('[data-upload-audio]');
    if (audioBtn) {
      const cId = audioBtn.dataset.uploadAudio;
      if (state.activeRecorder && state.activeRecorder.state === 'recording') {
        if (state.currentRecordingContactId === cId) {
          stopAndSaveVoiceRecording();
        } else {
          toast('Đang ghi âm cho khách hàng khác. Vui lòng bấm "Lưu ghi âm" trước.', 'info');
        }
      } else {
        startVoiceRecording(cId);
      }
      return;
    }
  });

  // Card select checkbox
  $('#contactsContainer')?.addEventListener('change', async e => {
    const chk = e.target.closest('[data-select-card]');
    if (chk) {
      const id = chk.dataset.selectCard;
      chk.checked ? state.selected.add(id) : state.selected.delete(id);
      if ($('#selectedCountBadge')) $('#selectedCountBadge').textContent = `${state.selected.size} khách đã chọn`;
    }

    // Status select change
    const stSelect = e.target.closest('[data-status-select]');
    if (stSelect) {
      persistContactUpdate(stSelect.dataset.statusSelect, stSelect.value);
    }

    // Single assign dropdown change (Admin)
    const assignSelect = e.target.closest('[data-assign-single]');
    if (assignSelect) {
      const cId = assignSelect.dataset.assignSingle;
      const staffId = assignSelect.value || null;
      try {
        const {error} = await client.from('ts_customers').update({assigned_to: staffId}).eq('id', cId);
        if (error) throw error;
        toast('Đã cập nhật người phụ trách!', 'success');
        await refresh();
      } catch (err) {
        toast(errorText(err), 'error');
      }
    }
  });

  // Preserve input immediately (including Vietnamese IME input), then save on
  // leaving the field without replacing its DOM or interrupting the next click.
  $('#contactsContainer')?.addEventListener('input', e => {
    const txt = e.target.closest('[data-note-blur]');
    if (txt) rememberNoteDraft(txt);
  });
  $('#contactsContainer')?.addEventListener('focusout', e => {
    const txt = e.target.closest('[data-note-blur]');
    if (!txt) return;
    const draft = state.noteDrafts.get(txt.dataset.noteBlur);
    if (!draft && txt.value !== txt.defaultValue) rememberNoteDraft(txt);
    else if (draft && txt.value !== draft.value) rememberNoteDraft(txt);
    void saveContactNoteDraft(txt.dataset.noteBlur);
  });
  // Keep drafts in this signed-in page only; warn before an unsaved note is lost.
  window.addEventListener?.('beforeunload', e => {
    if (state.noteDrafts.size || state.noteSaves.size) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // Select all checkbox
  $('#selectAllCheckbox')?.addEventListener('change', e => {
    const currentSlice = sortedCustomers().slice(state.page * state.pageSize, (state.page + 1) * state.pageSize);
    currentSlice.forEach(c => {
      e.target.checked ? state.selected.add(c.id) : state.selected.delete(c.id);
    });
    if ($('#selectedCountBadge')) $('#selectedCountBadge').textContent = `${state.selected.size} khách đã chọn`;
    renderContactCards();
  });

  // Bulk assign button
  $('#bulkAssignBtn')?.addEventListener('click', async () => {
    if (state.selected.size === 0) {
      toast('Vui lòng chọn ít nhất một khách hàng.', 'error');
      return;
    }
    const staffId = $('#bulkAssigneeSelect').value;
    if (!staffId) {
      toast('Vui lòng chọn nhân viên để giao khách.', 'error');
      return;
    }

    const assignedTo = staffId === 'unassign' ? null : staffId;
    const ids = [...state.selected];

    try {
      const {error} = await client.from('ts_customers').update({assigned_to: assignedTo}).in('id', ids);
      if (error) throw error;
      state.selected.clear();
      if ($('#selectedCountBadge')) $('#selectedCountBadge').textContent = '0 khách đã chọn';
      if ($('#selectAllCheckbox')) $('#selectAllCheckbox').checked = false;
      toast(`Đã cập nhật phụ trách cho ${ids.length} khách hàng!`, 'success');
      await refresh();
    } catch (err) {
      toast(errorText(err), 'error');
    }
  });

  // Pagination buttons
  $('#prevPageBtn')?.addEventListener('click', () => {
    state.page--;
    renderContactCards();
    window.scrollTo({top: 0, behavior: 'smooth'});
  });

  $('#nextPageBtn')?.addEventListener('click', () => {
    state.page++;
    renderContactCards();
    window.scrollTo({top: 0, behavior: 'smooth'});
  });

  // Header modal open buttons
  $('#exportExcelBtn')?.addEventListener('click', exportToExcel);
  $('#openStatsModalBtn')?.addEventListener('click', openStatsModal);
  $('#openMigrationModalBtn')?.addEventListener('click', () => $('#migrationModal').showModal());
  $('#openStaffModalBtn')?.addEventListener('click', () => { renderStaffList(); $('#staffModal').showModal(); });
  $('#openNewCustomerModalBtn')?.addEventListener('click', () => $('#newCustomerModal').showModal());
  $('#openReportsModalBtn')?.addEventListener('click', () => {
    const today = dateVN(new Date());
    $('#reportStartDate').value = today.slice(0, 7) + '-01';
    $('#reportEndDate').value = today;
    loadEmployeeReports();
    $('#reportsModal').showModal();
  });

  // Modal close buttons
  $$('[data-close-modal]').forEach(b => {
    b.addEventListener('click', () => $('#' + b.dataset.closeModal)?.close());
  });

  // Floating Recording Bar Buttons
  $('#btnStopAndSaveRecord')?.addEventListener('click', () => {
    stopAndSaveVoiceRecording();
  });

  $('#btnCancelRecord')?.addEventListener('click', () => {
    cancelVoiceRecording();
  });

  $('#historyTimeline')?.addEventListener('click', e => {
    const btn = e.target.closest('[data-delete-audio]');
    if (btn) deleteAudioAttachment(btn.dataset.deleteAudio, btn);
  });
  $('#historyModal')?.addEventListener('close', () => {
    state.historyCustomerId = null;
    state.historyRequest++;
    state.historyActivities.clear();
  });

  // Upload button in history modal
  $('#btnUploadAudioHistory')?.addEventListener('click', () => {
    $('#nativeAudioFileInput').click();
  });

  // Native audio file upload
  $('#nativeAudioFileInput')?.addEventListener('change', async e => {
    const file = e.target.files[0];
    const cId = state.historyCustomerId;
    const actorId = state.profile?.id;
    const generation = state.generation;
    if (!file || !cId || !actorId) return;

    try {
      toast('Đang tải file ghi âm lên Supabase...', 'info');
      const storagePath = `${cId}/${actorId}/${crypto.randomUUID()}_${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const {error: upErr} = await client.storage.from('telesales-audio').upload(storagePath, file);
      if (upErr) throw upErr;
      if (generation !== state.generation || state.profile?.id !== actorId) return;

      const {error: actErr} = await client.rpc('ts_log_activity', {
        p_id: crypto.randomUUID(),
        p_customer_id: cId,
        p_event_type: 'note',
        p_result: null,
        p_note: `Đã đính kèm file ghi âm: ${file.name}`,
        p_attachment_path: storagePath
      });
      if (actErr) throw actErr;

      toast('Đã lưu file ghi âm thành công!', 'success');
      await refreshLatestRecording(cId);
      await refresh();
      if ($('#historyModal')?.open && state.historyCustomerId === cId) {
        openHistoryModal(cId);
      }
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      e.target.value = '';
    }
  });

  // New Customer Form
  $('#newCustomerForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    const data = new FormData(e.target);
    const row = Object.fromEntries([...data].map(([k, v]) => [k, String(v).trim()]));

    try {
      const {error} = await client.from('ts_customers').insert(row);
      if (error) throw error;
      $('#newCustomerModal').close();
      $('#newCustomerForm').reset();
      toast('Đã thêm khách hàng mới thành công!', 'success');
      await refresh();
    } catch (err) {
      toast(errorText(err), 'error');
    }
  });

  // Create Staff Form
  $('#createStaffForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    const data = new FormData(e.target);
    const email = String(data.get('email')).trim();
    const password = String(data.get('password'));
    const full_name = String(data.get('full_name')).trim();

    try {
      const {data: resp, error} = await client.functions.invoke(config.functionsName || 'telesales-users', {
        body: {email, password, full_name}
      });
      if (error) throw error;
      if (!resp?.user_id) throw new Error(resp?.error || 'Chưa xác nhận tạo tài khoản.');
      $('#createStaffForm').reset();
      toast('Đã tạo tài khoản nhân viên!', 'success');
      await refresh();
    } catch (err) {
      toast('Nếu chưa deploy Edge Function, hãy tạo user trong Authentication > Users trên Supabase Dashboard.', 'info');
    }
  });

  // Toggle staff active
  $('#staffListContainer')?.addEventListener('click', async e => {
    const btn = e.target.closest('[data-toggle-staff]');
    if (!btn || !admin()) return;
    const pId = btn.dataset.toggleStaff;
    const profile = state.profiles.find(p => p.id === pId);
    if (!profile) return;

    btn.disabled = true;
    try {
      const {error} = await client.from('ts_profiles').update({active: !profile.active}).eq('id', pId);
      if (error) throw error;
      toast(profile.active ? 'Đã tạm khóa tài khoản.' : 'Đã kích hoạt tài khoản!', 'success');
      await refresh();
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // Import Contacts Form
  $('#importContactsForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    const file = $('#contactsFileInput').files[0];
    const pwd = $('#legacyPasswordInput').value;
    if (!file) return;

    const notice = $('#migrationNotice');
    notice.classList.remove('hidden');
    notice.textContent = 'Đang giải mã và phân tích danh bạ...';

    try {
      const rows = await parseLegacyContacts(await file.text(), pwd);
      notice.textContent = `Đang nạp ${rows.length} khách hàng lên Supabase...`;

      const existingIds = new Set(state.customers.map(c => c.legacy_id));
      const fresh = rows.filter(r => !existingIds.has(r.legacy_id));

      let inserted = 0;
      for (let i = 0; i < fresh.length; i += 100) {
        const batch = fresh.slice(i, i + 100);
        const {error} = await client.from('ts_customers').insert(batch);
        if (error) throw error;
        inserted += batch.length;
        notice.textContent = `Đã nạp ${inserted} / ${fresh.length} khách...`;
      }

      notice.textContent = `Thành công! Đã nạp ${inserted} khách hàng mới; bỏ qua ${rows.length - fresh.length} khách đã có.`;
      toast('Đã nhập danh bạ thành công!', 'success');
      await refresh();
    } catch (err) {
      notice.textContent = `Lỗi: ${errorText(err)}`;
      toast(errorText(err), 'error');
    }
  });

  // Import Logs
  $('#importLocalLogsBtn')?.addEventListener('click', async () => {
    const content = localStorage.getItem('telesales_user_logs');
    if (!content) {
      toast('Không tìm thấy ghi chú cũ trên trình duyệt này.', 'info');
      return;
    }
    await importLogsJson(content);
  });

  $('#importLogsFileForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    const file = $('#logsFileInput').files[0];
    if (!file) return;
    await importLogsJson(await file.text());
  });
}

async function importLogsJson(content) {
  const notice = $('#migrationNotice');
  notice.classList.remove('hidden');
  notice.textContent = 'Đang nhập lịch sử cuộc gọi...';

  try {
    const rows = normalizeLogs(JSON.parse(content));
    const map = new Map(state.customers.map(c => [c.legacy_id, c.id]));
    let saved = 0, skipped = 0;

    for (const row of rows) {
      if (!map.has(row.legacy_id)) continue;
      const key = await legacyLogKey(row);
      const {data: existing} = await client.from('ts_activities').select('id').eq('legacy_key', key).limit(1);
      if (existing?.length) { skipped++; continue; }

      const {error: impErr} = await client.rpc('ts_log_activity', {
        p_id: crypto.randomUUID(),
        p_customer_id: map.get(row.legacy_id),
        p_event_type: 'legacy_import',
        p_result: row.result,
        p_note: row.note || '(Ghi chú cũ)',
        p_legacy_key: key,
        p_legacy_time: row.legacy_time || null
      });
      if (impErr) throw impErr;
      saved++;
      if (saved % 25 === 0) notice.textContent = `Đã nhập ${saved} ghi chú...`;
    }

    notice.textContent = `Hoàn tất! Đã nhập ${saved} ghi chú cũ; bỏ qua ${skipped} ghi chú trùng.`;
    toast(`Đã nhập ${saved} ghi chú cũ!`, 'success');
    await refresh();
  } catch (err) {
    notice.textContent = `Lỗi: ${errorText(err)}`;
    toast(errorText(err), 'error');
  }
}

async function loadEmployeeReports() {
  const container = $('#reportTableBody');
  container.innerHTML = '<tr><td colspan="6" class="p-4 text-center text-slate-400">Đang tải báo cáo...</td></tr>';

  try {
    const bounds = reportBounds($('#reportStartDate').value, $('#reportEndDate').value);
    const {data, error} = await client.rpc('ts_employee_report', {p_start: bounds.start, p_end: bounds.end});
    if (error) throw error;

    if (!data || data.length === 0) {
      container.innerHTML = '<tr><td colspan="6" class="p-4 text-center text-slate-400">Chưa có dữ liệu trong khoảng ngày này.</td></tr>';
      return;
    }

    container.innerHTML = data.map(r => `
      <tr class="hover:bg-slate-50">
        <td class="p-2.5 font-bold text-slate-800">${escape(r.full_name || 'Nhân viên')}${r.active ? '' : ' <span class="text-rose-500 font-normal text-[10px]">(Khóa)</span>'}</td>
        <td class="p-2.5 text-center font-semibold text-slate-700">${r.assigned_count}</td>
        <td class="p-2.5 text-center font-bold text-blue-600">${r.call_count}</td>
        <td class="p-2.5 text-center font-semibold text-slate-600">${r.note_count}</td>
        <td class="p-2.5 text-center font-bold text-emerald-600">${r.potential_count}</td>
        <td class="p-2.5 text-center font-bold text-rose-600">${r.overdue_count}</td>
      </tr>
    `).join('');
  } catch (err) {
    container.innerHTML = `<tr><td colspan="6" class="p-4 text-center text-rose-500">${escape(errorText(err))}</td></tr>`;
  }
}

// Auto-refresh every 20s
setInterval(() => {
  if (!document.hidden && state.profile && !state.refreshing) {
    refresh();
  }
}, 20000);

// Initialize Client
if (!configured || !window.supabase?.createClient) {
  $('#setupNotice')?.classList.remove('hidden');
  if ($('#loginSubmitBtn')) $('#loginSubmitBtn').disabled = true;
} else {
  client = window.supabase.createClient(config.supabaseUrl, config.publishableKey, {
    auth: {
      storage: window.sessionStorage,
      storageKey: 'telesales-team-auth',
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false
    }
  });

  client.auth.onAuthStateChange((_event, session) => {
    setTimeout(() => bootstrap(session), 0);
  });
}

setupListeners();
